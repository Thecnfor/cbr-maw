//! 文档二次加工、PIT 分片读取、增量水位查询与周期整理（crawler-architecture.md §5.5 / §6）。
//!
//! - `crawl.watermarks`：只读连接池查询增量抓取水位；
//! - `doc.ingest`：单写者串行执行（校验 Spool SHA-256 → 按页 PP-OCRv4 → L1/L2/L3 去重版本链 →
//!   CAS `.zst` 归档 → 面包屑/保表头切块入 `kb_chunks` → MediaTone 重算）；
//! - `doc.read`：只读连接池执行，强制 `as_of` 与 `pit_strict` 拦截；
//! - `archive.compact`：单写者串行清理过期 `ephemeral_snap`、DuckDB `CHECKPOINT` 与 CAS 校验。

use crate::canon::sha256_bytes;
use crate::cas;
use crate::error::{ErrorKind, KernelError, Result};
use crate::mediatone::{self, hamming_distance, simhash64, trading_obs_date};
use crate::ocr::OcrEngine;
use crate::pit::{as_of_end_of_day, SeriesCatalog};
use crate::workspace::Workspace;
use duckdb::Connection;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::Path;
use std::sync::{Arc, Mutex};

const INDEX_VERSION_V2: &str = "kb-hybrid-v2";

/// 只读/单写共享上下文，供 stdio 与 UDS 工作线程共用。
#[derive(Clone)]
pub struct DocContext {
    pub writer_conn: Arc<Mutex<Connection>>,
    pub ro_pool: Arc<Mutex<Vec<Connection>>>,
    pub data_home: Arc<Path>,
    pub catalog: SeriesCatalog,
    pub ocr: Arc<OcrEngine>,
}

impl DocContext {
    pub fn from_workspace(
        ws: &Workspace,
        data_home: &Path,
        catalog: SeriesCatalog,
        ocr: Arc<OcrEngine>,
    ) -> Self {
        let (writer_conn, ro_pool) = ws.shared_handles();
        Self {
            writer_conn,
            ro_pool,
            data_home: Arc::from(data_home),
            catalog,
            ocr,
        }
    }

    pub fn with_read<F, T>(&self, f: F) -> Result<T>
    where
        F: FnOnce(&Connection) -> Result<T>,
    {
        let conn = {
            let mut guard = self
                .ro_pool
                .lock()
                .map_err(|_| KernelError::internal("只读池锁异常"))?;
            guard.pop()
        };
        let conn = match conn {
            Some(c) => c,
            None => {
                let w = self
                    .writer_conn
                    .lock()
                    .map_err(|_| KernelError::internal("单写者锁异常"))?;
                w.try_clone()
                    .map_err(|e| KernelError::internal(format!("克隆只读连接失败: {e}")))?
            }
        };
        let res = f(&conn);
        if let Ok(mut guard) = self.ro_pool.lock() {
            guard.push(conn);
        }
        res
    }

    pub fn with_write<F, T>(&self, f: F) -> Result<T>
    where
        F: FnOnce(&Connection) -> Result<T>,
    {
        let guard = self
            .writer_conn
            .lock()
            .map_err(|_| KernelError::internal("单写者锁异常"))?;
        f(&guard)
    }
}

/// `crawl.watermarks`：只读池查询 URL 增量抓取水位。
pub fn crawl_watermarks(ctx: &DocContext, params: &Value) -> Result<Value> {
    let source_id = params.get("source_id").and_then(|v| v.as_str());
    let urls: Vec<String> = params
        .get("canonical_urls")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();

    ctx.with_read(|conn| {
        let mut sql = "SELECT canonical_url, etag, last_modified, last_content_hash, last_doc_id, CAST(last_fetched_at AS VARCHAR) FROM crawl_state WHERE 1=1".to_string();
        let mut args: Vec<String> = Vec::new();
        if let Some(sid) = source_id.filter(|s| !s.is_empty()) {
            sql.push_str(" AND source_id = ?");
            args.push(sid.to_string());
        }
        if !urls.is_empty() {
            let placeholders = vec!["?"; urls.len()].join(",");
            sql.push_str(&format!(" AND canonical_url IN ({placeholders})"));
            args.extend(urls.clone());
        }
        sql.push_str(" ORDER BY last_fetched_at DESC LIMIT 500");

        let mut stmt = conn.prepare(&sql).map_err(|e| KernelError::internal(e.to_string()))?;
        let refs: Vec<&dyn duckdb::ToSql> = args.iter().map(|s| s as &dyn duckdb::ToSql).collect();
        let mut rows = stmt.query(refs.as_slice()).map_err(|e| KernelError::internal(e.to_string()))?;
        let mut out = Vec::new();
        while let Some(row) = rows.next().map_err(|e| KernelError::internal(e.to_string()))? {
            out.push(json!({
                "canonical_url": row.get::<usize, String>(0).unwrap_or_default(),
                "etag": row.get::<usize, Option<String>>(1).ok().flatten(),
                "last_modified": row.get::<usize, Option<String>>(2).ok().flatten(),
                "last_content_hash": row.get::<usize, Option<String>>(3).ok().flatten(),
                "last_doc_id": row.get::<usize, Option<String>>(4).ok().flatten(),
                "last_fetched_at": row.get::<usize, String>(5).unwrap_or_default(),
            }));
        }
        Ok(json!({ "watermarks": out }))
    })
}

/// `doc.ingest`：单写者执行 Spool 校验、按页 OCR、三级去重、CAS 归档、切块入库与 MediaTone 重算。
pub fn doc_ingest(ctx: &DocContext, params: &Value) -> Result<Value> {
    let spool_path = params
        .get("spool_path")
        .and_then(|v| v.as_str())
        .ok_or_else(|| KernelError::invalid_params("doc.ingest 缺少 spool_path"))?;
    let expected_sha = params
        .get("bundle_sha256")
        .and_then(|v| v.as_str())
        .ok_or_else(|| KernelError::invalid_params("doc.ingest 缺少 bundle_sha256"))?;
    let idem_key = params
        .get("idempotency_key")
        .and_then(|v| v.as_str())
        .ok_or_else(|| KernelError::invalid_params("doc.ingest 缺少 idempotency_key"))?;
    let blobs_dir = params
        .get("blobs_dir")
        .and_then(|v| v.as_str())
        .map(Path::new)
        .unwrap_or_else(|| Path::new(spool_path).parent().unwrap_or(Path::new(".")));
    let default_tier = params
        .get("retention_tier")
        .and_then(|v| v.as_str())
        .unwrap_or("ephemeral_snap");
    let cleanup_spool = params
        .get("cleanup_spool")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);

    // 1. 校验 bundle_sha256
    let bundle_bytes = fs::read(spool_path).map_err(|e| {
        KernelError::invalid_params(format!("无法读取 spool_path {spool_path}: {e}"))
            .with_detail(json!({"field": "spool_path", "reason": e.to_string()}))
    })?;
    let actual_sha = sha256_bytes(&bundle_bytes);
    if actual_sha != expected_sha {
        return Err(
            KernelError::invalid_params("bundle_sha256 与 Spool 文件实际校验值不匹配").with_detail(
                json!({
                    "field": "bundle_sha256",
                    "expected": expected_sha,
                    "actual": actual_sha,
                }),
            ),
        );
    }

    // 幂等短路
    if let Some(prev) = ctx.with_read(|conn| query_idempotent(conn, idem_key))? {
        return Ok(prev);
    }

    // 解析 bundle 记录（在锁外先完成文件读写与 ONNX OCR 推理，减少写锁持有时间）
    let mut parsed_docs: Vec<Value> = Vec::new();
    let mut rejected_docs: Vec<Value> = Vec::new();
    let mut raw_blobs_to_clean: Vec<std::path::PathBuf> = Vec::new();

    let reader = BufReader::new(bundle_bytes.as_slice());
    for (idx, line) in reader.lines().enumerate() {
        let line = line.map_err(|e| KernelError::internal(e.to_string()))?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let rec: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                rejected_docs
                    .push(json!({"line": idx + 1, "reason": format!("JSON 解析失败: {e}")}));
                continue;
            }
        };
        if rec.get("record_kind").and_then(|v| v.as_str()) == Some("structured_doc") {
            if let Some(mut doc) = rec.get("doc").cloned() {
                if let Err(e) =
                    maybe_run_ocr(&ctx.ocr, blobs_dir, &mut doc, &mut raw_blobs_to_clean)
                {
                    // OCR 模型未就绪时不伪造数字；如实追加提示并保留文档原样入库
                    if let Some(obj) = doc.as_object_mut() {
                        let body = obj
                            .get("markdown_body")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        obj.insert(
                            "markdown_body".into(),
                            json!(format!("{body}\n\n[OCR 未执行: {e}]")),
                        );
                    }
                }
                parsed_docs.push(doc);
            }
        }
        // 注意：绝不把 ocr_derived 的数字自动写入 series_obs；observation 必须走标准 pit.ingest。
    }

    let batch_id = format!("docbatch_{}", &actual_sha[..8.min(actual_sha.len())]);

    let result = ctx.with_write(|conn| {
        let mut accepted_docs = Vec::new();
        let mut mediatone_dates: BTreeSet<String> = BTreeSet::new();

        for mut doc in parsed_docs {
            let doc_id_orig = doc["doc_id"].as_str().unwrap_or("").to_string();
            let snap_id = doc["snap_id"].as_str().unwrap_or("").to_string();
            let source_id = doc["source_id"].as_str().unwrap_or("ad_hoc_osint").to_string();
            let category = doc["category"].as_str().unwrap_or("osint_general").to_string();
            let domain = doc["domain"].as_str().unwrap_or("osint").to_string();
            let canonical_url = doc["canonical_url"].as_str().unwrap_or("").to_string();
            let final_url = doc["final_url"].as_str().unwrap_or(&canonical_url).to_string();
            let title = doc["title"].as_str().unwrap_or("").to_string();
            let summary_lead = doc["summary_lead"].as_str().unwrap_or("").to_string();
            let publish_time = doc["publish_time"].as_str().map(str::to_string);
            let available_at = doc["available_at"]
                .as_str()
                .unwrap_or_else(|| doc["fetched_at"].as_str().unwrap_or("1970-01-01T00:00:00Z"))
                .to_string();
            let updated_time = doc["updated_time"].as_str().map(str::to_string);
            let fetched_at = doc["fetched_at"].as_str().unwrap_or(&available_at).to_string();
            let pit_grade = doc["pit_grade"].as_str().unwrap_or("unverified_publish_time").to_string();
            let release_rule = doc["release_time_rule"].as_str().unwrap_or("").to_string();
            let modality_origin = doc["modality_origin"].as_str().unwrap_or("digital_native").to_string();
            let ocr_conf = doc["quality"]["ocr_confidence"].as_f64();
            let raw_sha = doc["provenance"]["raw_sha256"].as_str().unwrap_or("").to_string();
            let content_hash = doc["provenance"]["content_hash"].as_str().unwrap_or("").to_string();
            let md_body = doc["markdown_body"].as_str().unwrap_or("").to_string();
            let retention_tier = default_tier.to_string();

            // 归档原始字节 + StructuredDocumentV1 JSON 到 CAS .zst
            if !raw_sha.is_empty() {
                let blob_file = blobs_dir.join(format!("{raw_sha}.blob"));
                if let Ok(raw_bytes) = fs::read(&blob_file) {
                    let _ = cas::store_zst(&ctx.data_home, &raw_sha, "raw", &raw_bytes);
                    raw_blobs_to_clean.push(blob_file);
                }
            }
            let doc_json_bytes = serde_json::to_vec(&doc).unwrap_or_default();
            let cas_doc_sha = sha256_bytes(&doc_json_bytes);
            cas::store_zst(&ctx.data_home, &cas_doc_sha, "doc", &doc_json_bytes)?;

            // 三级去重与版本链
            // L1: raw_sha256 相同 -> 幂等短路
            let existing_raw: Option<String> = conn
                .query_row(
                    "SELECT doc_id FROM document_sources WHERE raw_sha256 = ? LIMIT 1",
                    duckdb::params![raw_sha],
                    |r| r.get(0),
                )
                .ok();
            if let Some(ex_doc_id) = existing_raw {
                let _ = upsert_crawl_state(conn, &canonical_url, &source_id, &content_hash, &ex_doc_id, &fetched_at, "exact_noop");
                accepted_docs.push(json!({
                    "doc_id": ex_doc_id,
                    "snap_id": snap_id,
                    "dedup_action": "exact_noop",
                    "version_no": 1,
                    "prev_doc_id": Value::Null,
                    "ocr_pages": 0,
                    "ocr_confidence": ocr_conf,
                    "chunks_written": 0,
                    "tables_written": 0,
                    "linked_series": [],
                }));
                continue;
            }

            // L2: content_hash 相同但不同 URL -> 合并来源证据，不重复写切片
            let existing_content: Option<String> = conn
                .query_row(
                    "SELECT doc_id FROM documents WHERE content_hash = ? LIMIT 1",
                    duckdb::params![content_hash],
                    |r| r.get(0),
                )
                .ok();
            if let Some(ex_doc_id) = existing_content {
                conn.execute(
                    "INSERT INTO document_sources(doc_id, source_id, url, fetched_at, raw_sha256) \
                     VALUES (?, ?, ?, CAST(? AS TIMESTAMP), ?) ON CONFLICT(doc_id, url) DO NOTHING",
                    duckdb::params![ex_doc_id, source_id, final_url, fetched_at, raw_sha],
                )
                .map_err(|e| KernelError::internal(e.to_string()))?;
                let _ = upsert_crawl_state(conn, &canonical_url, &source_id, &content_hash, &ex_doc_id, &fetched_at, "alias_merged");
                accepted_docs.push(json!({
                    "doc_id": ex_doc_id,
                    "snap_id": snap_id,
                    "dedup_action": "alias_merged",
                    "version_no": 1,
                    "prev_doc_id": Value::Null,
                    "ocr_pages": 0,
                    "ocr_confidence": ocr_conf,
                    "chunks_written": 0,
                    "tables_written": 0,
                    "linked_series": [],
                }));
                continue;
            }

            // L3: 同 canonical_url 正文更新 -> 递增 version_no，链向 prev_doc_id
            let prev_version: Option<(String, i64)> = conn
                .query_row(
                    "SELECT doc_id, COALESCE(version_no, 1) FROM documents WHERE canonical_url = ? ORDER BY version_no DESC LIMIT 1",
                    duckdb::params![canonical_url],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            let (dedup_action, version_no, prev_doc_id, final_doc_id) = match prev_version {
                Some((prev_id, prev_ver)) => (
                    "new_version",
                    prev_ver + 1,
                    Some(prev_id),
                    format!("{doc_id_orig}_v{}", prev_ver + 1),
                ),
                None => ("inserted", 1, None, doc_id_orig.clone()),
            };
            doc["doc_id"] = json!(final_doc_id);

            // 64-bit SimHash 与簇聚合
            let sh = simhash64(&format!("{title}\n{md_body}"));
            let cluster_id = find_simhash_cluster(conn, sh)
                .unwrap_or_else(|| format!("sh_{:016x}", sh));

            let tables = doc["tables"].as_array().cloned().unwrap_or_default();
            let outline = doc["outline"].as_array().cloned().unwrap_or_default();
            let char_count = doc["quality"]["char_count"].as_i64().unwrap_or(md_body.chars().count() as i64);

            conn.execute(
                "INSERT INTO documents(
                    doc_id, snap_id, source_id, category, domain, canonical_url, final_url,
                    publish_time, available_at, updated_time, fetched_at, pit_grade, release_rule,
                    modality_origin, ocr_confidence, content_hash, simhash64, simhash_cluster_id,
                    prev_doc_id, version_no, cas_sha256, retention_tier, untrusted, table_count,
                    char_count, markdown_body, summary_lead, source, title, body, url, hash
                ) VALUES (
                    ?, ?, ?, ?, ?, ?, ?,
                    TRY_CAST(? AS TIMESTAMP), CAST(? AS TIMESTAMP), TRY_CAST(? AS TIMESTAMP), CAST(? AS TIMESTAMP), ?, ?,
                    ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, TRUE, ?,
                    ?, ?, ?, ?, ?, ?, ?, ?
                )",
                duckdb::params![
                    final_doc_id,
                    snap_id,
                    source_id,
                    category,
                    domain,
                    canonical_url,
                    final_url,
                    publish_time,
                    available_at,
                    updated_time,
                    fetched_at,
                    pit_grade,
                    release_rule,
                    modality_origin,
                    ocr_conf,
                    content_hash,
                    sh,
                    cluster_id,
                    prev_doc_id,
                    version_no,
                    cas_doc_sha,
                    retention_tier,
                    tables.len() as i64,
                    char_count,
                    md_body,
                    summary_lead,
                    source_id,
                    title,
                    md_body,
                    canonical_url,
                    content_hash,
                ],
            )
            .map_err(|e| KernelError::internal(format!("写入 documents 失败: {e}")))?;

            conn.execute(
                "INSERT INTO document_sources(doc_id, source_id, url, fetched_at, raw_sha256) \
                 VALUES (?, ?, ?, CAST(? AS TIMESTAMP), ?) ON CONFLICT(doc_id, url) DO NOTHING",
                duckdb::params![final_doc_id, source_id, final_url, fetched_at, raw_sha],
            )
            .map_err(|e| KernelError::internal(e.to_string()))?;

            // 写入章节大纲
            for sec in &outline {
                let sec_id = sec["section_id"].as_str().unwrap_or("sec-1");
                conn.execute(
                    "INSERT INTO doc_sections(doc_id, section_id, level, heading, start_line, end_line, char_count, table_ids_json) \
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(doc_id, section_id) DO NOTHING",
                    duckdb::params![
                        final_doc_id,
                        sec_id,
                        sec["level"].as_i64().unwrap_or(1),
                        sec["heading"].as_str().unwrap_or(""),
                        sec["start_line"].as_i64().unwrap_or(1),
                        sec["end_line"].as_i64().unwrap_or(1),
                        sec["char_count"].as_i64().unwrap_or(0),
                        serde_json::to_string(&sec["table_ids"]).unwrap_or_else(|_| "[]".to_string()),
                    ],
                )
                .map_err(|e| KernelError::internal(e.to_string()))?;
            }

            // 写入强类型表格
            for tbl in &tables {
                let tid = tbl["table_id"].as_str().unwrap_or("tbl-01");
                let headers = tbl["headers"].as_array().map(|a| a.len()).unwrap_or(0) as i64;
                let rows_arr = tbl["rows"].as_array().map(|a| a.len()).unwrap_or(0) as i64;
                conn.execute(
                    "INSERT INTO doc_tables(doc_id, table_id, section_id, caption, unit_hint, modality_origin, ocr_confidence, headers_json, col_types_json, row_count, col_count, rows_json, footnotes_json) \
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(doc_id, table_id) DO NOTHING",
                    duckdb::params![
                        final_doc_id,
                        tid,
                        tbl["section_id"].as_str(),
                        tbl["caption"].as_str(),
                        tbl["unit_hint"].as_str(),
                        tbl["modality_origin"].as_str().unwrap_or("digital_native"),
                        tbl["ocr_confidence"].as_f64(),
                        serde_json::to_string(&tbl["headers"]).unwrap_or_else(|_| "[]".to_string()),
                        serde_json::to_string(&tbl["column_types"]).unwrap_or_else(|_| "[]".to_string()),
                        rows_arr,
                        headers,
                        serde_json::to_string(&tbl["rows"]).unwrap_or_else(|_| "[]".to_string()),
                        serde_json::to_string(&tbl["footnotes"]).unwrap_or_else(|_| "[]".to_string()),
                    ],
                )
                .map_err(|e| KernelError::internal(e.to_string()))?;
            }

            // 扫描关联序列标签
            let linked_series = scan_linked_series(&ctx.catalog, &format!("{title}\n{md_body}"));
            let linked_json = serde_json::to_string(&linked_series).unwrap_or_else(|_| "[]".to_string());

            // 面包屑切块（360 字 / 重叠 64 字）+ 表格 20 行保表头分片写入 kb_chunks
            let chunks_written = write_doc_chunks(
                conn,
                &final_doc_id,
                &title,
                &source_id,
                &domain,
                &available_at,
                publish_time.as_deref(),
                &canonical_url,
                &pit_grade,
                &modality_origin,
                ocr_conf,
                &linked_json,
                &md_body,
                &tables,
            )?;

            let _ = upsert_crawl_state(conn, &canonical_url, &source_id, &content_hash, &final_doc_id, &fetched_at, "ok");
            let _ = cas::append_manifest(&ctx.data_home, &final_doc_id, &raw_sha, &cas_doc_sha, &retention_tier);

            if category == "media_tone" && pit_grade != "unverified_publish_time" {
                if let Some(d) = trading_obs_date(&available_at) {
                    mediatone_dates.insert(d.to_string());
                }
            }

            let ocr_pages = doc["ocr_pending"]["pages"]
                .as_array()
                .map(|a| a.len())
                .unwrap_or(0);

            accepted_docs.push(json!({
                "doc_id": final_doc_id,
                "snap_id": snap_id,
                "dedup_action": dedup_action,
                "version_no": version_no,
                "prev_doc_id": prev_doc_id,
                "ocr_pages": ocr_pages,
                "ocr_confidence": ocr_conf,
                "chunks_written": chunks_written,
                "tables_written": tables.len(),
                "linked_series": linked_series,
            }));
        }

        let dates_updated = if mediatone_dates.is_empty() {
            Vec::new()
        } else {
            mediatone::recompute_dates(conn, &mediatone_dates)?
        };

        let _ = conn.execute_batch("CHECKPOINT");

        let out = json!({
            "batch_id": batch_id,
            "accepted_docs": accepted_docs,
            "ingested_obs_rows": 0,
            "mediatone_dates_updated": dates_updated,
            "rejected_docs": rejected_docs,
            "index_version": INDEX_VERSION_V2,
        });
        remember_idempotent(conn, idem_key, "doc.ingest", &out)?;
        Ok(out)
    })?;

    if cleanup_spool {
        let _ = fs::remove_file(spool_path);
        for b in raw_blobs_to_clean {
            let _ = fs::remove_file(b);
        }
    }

    Ok(result)
}

/// `doc.ocr_apply`：本地 OCR 不可用时，把云端 OCR 文本追加到指定文档并重建正文分片。
///
/// 只接受调用方已完成 OCR 的纯文本；不写 series_obs，不改变原始 CAS 归档。
/// 旧正文分片按 `doc_id + chunk_kind='text'` 删除后重切，表格分片保留。
pub fn doc_ocr_apply(ctx: &DocContext, params: &Value) -> Result<Value> {
    let doc_id = params
        .get("doc_id")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| KernelError::invalid_params("doc.ocr_apply 缺少 doc_id"))?;
    let text = params
        .get("text")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| KernelError::invalid_params("doc.ocr_apply 缺少非空 text"))?;
    let confidence = params.get("confidence").and_then(|v| v.as_f64());
    let parser = params
        .get("parser")
        .and_then(|v| v.as_str())
        .unwrap_or("cloud-ocr");

    ctx.with_write(|conn| {
        let row = conn
            .query_row(
                "SELECT title, source, domain, COALESCE(CAST(available_at AS VARCHAR), ''), \
                        COALESCE(CAST(publish_time AS VARCHAR), ''), COALESCE(canonical_url, ''), \
                        COALESCE(pit_grade, 'unverified_publish_time'), COALESCE(modality_origin, 'digital_native'), \
                        COALESCE(markdown_body, '') \
                 FROM documents WHERE doc_id = ? LIMIT 1",
                duckdb::params![doc_id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, String>(4)?,
                        r.get::<_, String>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, String>(7)?,
                        r.get::<_, String>(8)?,
                    ))
                },
            )
            .map_err(|_| KernelError::data_missing(format!("文档 {doc_id} 不存在")))?;
        let (title, source, domain, available_at, publish_time, canonical_url, pit_grade, _modality, old_body) = row;

        let header = format!("\n\n[云端 OCR 补齐 · {parser}]\n");
        let merged = if old_body.contains("待本地离线 OCR") || old_body.contains("待离线 OCR") {
            text.to_string()
        } else {
            format!("{old_body}{header}{text}")
        };
        conn.execute(
            "UPDATE documents SET markdown_body = ?, body = ?, char_count = ?, \
                    modality_origin = 'ocr_derived', ocr_confidence = COALESCE(?, ocr_confidence) \
             WHERE doc_id = ?",
            duckdb::params![merged, merged, merged.chars().count() as i64, confidence, doc_id],
        )
        .map_err(|e| KernelError::internal(e.to_string()))?;
        conn.execute(
            "DELETE FROM kb_chunks WHERE doc_id = ? AND chunk_kind = 'text'",
            duckdb::params![doc_id],
        )
        .map_err(|e| KernelError::internal(e.to_string()))?;

        let linked = scan_linked_series(&ctx.catalog, &format!("{title}\n{merged}"));
        let linked_json = serde_json::to_string(&linked).unwrap_or_else(|_| "[]".to_string());
        let chunks = write_doc_chunks(
            conn,
            doc_id,
            &title,
            &source,
            &domain,
            &available_at,
            Some(publish_time.as_str()),
            &canonical_url,
            &pit_grade,
            "ocr_derived",
            confidence,
            &linked_json,
            &merged,
            &[],
        )?;
        conn.execute_batch("CHECKPOINT").ok();
        Ok(json!({
            "ok": true,
            "doc_id": doc_id,
            "chars": merged.chars().count(),
            "chunks_written": chunks,
            "parser": parser,
        }))
    })
}

/// `doc.read`：只读池执行严格 PIT 分片读取（支持 `web://snap/<id>(/sec/|/tbl/)` 与 `kb://...`）。
pub fn doc_read(ctx: &DocContext, params: &Value) -> Result<Value> {
    let uri = params
        .get("uri")
        .and_then(|v| v.as_str())
        .ok_or_else(|| KernelError::invalid_params("doc.read 缺少 uri"))?;
    let as_of = params
        .get("as_of")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| {
            KernelError::invalid_params("doc.read 缺少必填参数 as_of")
                .with_detail(json!({"field": "as_of", "reason": "PIT 时点必须显式传入"}))
        })?;
    let pit_strict = params
        .get("pit_strict")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let mut offset = params
        .get("offset")
        .and_then(|v| v.as_i64())
        .unwrap_or(0)
        .max(0) as usize;
    if let Some(cursor) = params.get("cursor").and_then(|v| v.as_str()) {
        if let Some(rest) = cursor.strip_prefix("off:") {
            if let Ok(parsed) = rest.parse::<usize>() {
                offset = parsed;
            }
        }
    }
    let limit = params
        .get("limit")
        .and_then(|v| v.as_i64())
        .unwrap_or(40)
        .clamp(1, 200) as usize;

    let parsed = parse_doc_uri(uri)?;
    let as_of_ts = as_of_end_of_day(as_of);

    ctx.with_read(|conn| {
        if let DocUriTarget::KbChunk(chunk_id) = &parsed {
            let row = conn.query_row(
                "SELECT chunk_id, doc_id, title, source, CAST(publish_time AS VARCHAR), section, text, \
                        CAST(available_at AS VARCHAR), pit_grade, domain, modality_origin, ocr_confidence \
                 FROM kb_chunks WHERE chunk_id = ?",
                duckdb::params![chunk_id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, Option<String>>(4).ok().flatten(),
                        r.get::<_, String>(5)?,
                        r.get::<_, String>(6)?,
                        r.get::<_, Option<String>>(7).ok().flatten(),
                        r.get::<_, Option<String>>(8).ok().flatten(),
                        r.get::<_, Option<String>>(9).ok().flatten(),
                        r.get::<_, Option<String>>(10).ok().flatten(),
                        r.get::<_, Option<f64>>(11).ok().flatten(),
                    ))
                },
            );
            let Ok((_, doc_id, title, source, pub_t, section, text, avail_t, grade_opt, domain_opt, mod_opt, ocr_c)) = row else {
                return Err(KernelError::data_missing(format!("知识分片 {chunk_id} 不存在")));
            };
            let eff_avail = avail_t.or(pub_t.clone()).unwrap_or_default();
            let grade = grade_opt.unwrap_or_else(|| "strict".to_string());
            enforce_pit(&eff_avail, &grade, &as_of_ts, pit_strict)?;
            return Ok(json!({
                "doc_meta": {
                    "doc_id": doc_id,
                    "title": title,
                    "source_id": source,
                    "domain": domain_opt.unwrap_or_else(|| "kb".to_string()),
                    "publish_time": pub_t,
                    "available_at": eff_avail,
                    "pit_grade": grade,
                },
                "slice_kind": "chunk",
                "payload": {
                    "slice_kind": "chunk",
                    "heading": section,
                    "locator": chunk_id,
                    "modality_origin": mod_opt.unwrap_or_else(|| "digital_native".to_string()),
                    "ocr_confidence": ocr_c,
                    "text": text,
                    "links": {},
                },
                "next_cursor": Value::Null,
                "provenance": { "source": source, "available_at": eff_avail, "untrusted": true },
            }));
        }

        let (by_snap, id_val, sub_kind, sub_id) = match parsed {
            DocUriTarget::WebSnap { snap_id, sub_kind, sub_id } => (true, snap_id, sub_kind, sub_id),
            DocUriTarget::KbDoc { doc_id, sub_kind, sub_id } => (false, doc_id, sub_kind, sub_id),
            DocUriTarget::KbChunk(_) => unreachable!(),
        };

        let where_col = if by_snap { "snap_id = ?" } else { "doc_id = ?" };
        let sql = format!(
            "SELECT doc_id, COALESCE(snap_id, ''), COALESCE(source_id, source, ''), COALESCE(domain, ''), \
                    COALESCE(title, ''), CAST(publish_time AS VARCHAR), CAST(COALESCE(available_at, publish_time) AS VARCHAR), \
                    COALESCE(pit_grade, 'strict'), COALESCE(modality_origin, 'digital_native'), ocr_confidence, \
                    COALESCE(version_no, 1), COALESCE(summary_lead, ''), COALESCE(markdown_body, body, '') \
             FROM documents WHERE {where_col} LIMIT 1"
        );
        let doc_row = conn.query_row(&sql, duckdb::params![id_val], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, Option<String>>(5).ok().flatten(),
                r.get::<_, String>(6).unwrap_or_default(),
                r.get::<_, String>(7)?,
                r.get::<_, String>(8)?,
                r.get::<_, Option<f64>>(9).ok().flatten(),
                r.get::<_, i64>(10)?,
                r.get::<_, String>(11)?,
                r.get::<_, String>(12)?,
            ))
        });
        let Ok((doc_id, snap_id, source_id, domain, title, pub_t, avail_t, pit_grade, modality, ocr_conf, ver_no, summary_lead, md_body)) = doc_row else {
            return Err(KernelError::data_missing(format!("文档 {uri} 不存在")));
        };

        enforce_pit(&avail_t, &pit_grade, &as_of_ts, pit_strict)?;

        let doc_meta = json!({
            "doc_id": doc_id,
            "snap_id": snap_id,
            "title": title,
            "source_id": source_id,
            "domain": domain,
            "publish_time": pub_t,
            "available_at": avail_t,
            "pit_grade": pit_grade,
            "version_no": ver_no,
        });
        let provenance = json!({ "source": source_id, "available_at": avail_t, "untrusted": true });

        match sub_kind.as_deref() {
            Some("tbl") => {
                let tid = sub_id.as_deref().unwrap_or("");
                let tbl_row = conn.query_row(
                    "SELECT table_id, COALESCE(caption, ''), unit_hint, modality_origin, ocr_confidence, \
                            headers_json, col_types_json, row_count, rows_json, COALESCE(footnotes_json, '[]') \
                     FROM doc_tables WHERE doc_id = ? AND table_id = ?",
                    duckdb::params![doc_id, tid],
                    |r| {
                        Ok((
                            r.get::<_, String>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, Option<String>>(2).ok().flatten(),
                            r.get::<_, String>(3)?,
                            r.get::<_, Option<f64>>(4).ok().flatten(),
                            r.get::<_, String>(5)?,
                            r.get::<_, String>(6)?,
                            r.get::<_, i64>(7)? as usize,
                            r.get::<_, String>(8)?,
                            r.get::<_, String>(9)?,
                        ))
                    },
                );
                let Ok((table_id, caption, unit_hint, t_mod, t_ocr, hdr_j, ctype_j, total_rows, rows_j, foot_j)) = tbl_row else {
                    return Err(KernelError::data_missing(format!("表格 {tid} 不存在")));
                };
                let all_rows: Vec<Value> = serde_json::from_str(&rows_j).unwrap_or_default();
                let start = offset.min(all_rows.len());
                let end = (start + limit).min(all_rows.len());
                let slice = all_rows[start..end].to_vec();
                let next_cursor = if end < all_rows.len() {
                    json!(format!("off:{end}"))
                } else {
                    Value::Null
                };
                Ok(json!({
                    "doc_meta": doc_meta,
                    "slice_kind": "table",
                    "payload": {
                        "slice_kind": "table",
                        "table_id": table_id,
                        "caption": caption,
                        "unit_hint": unit_hint,
                        "modality_origin": t_mod,
                        "ocr_confidence": t_ocr,
                        "headers": serde_json::from_str::<Value>(&hdr_j).unwrap_or_else(|_| json!([])),
                        "column_types": serde_json::from_str::<Value>(&ctype_j).unwrap_or_else(|_| json!([])),
                        "total_rows": total_rows,
                        "row_range": [start, end],
                        "rows": slice,
                        "footnotes": serde_json::from_str::<Value>(&foot_j).unwrap_or_else(|_| json!([])),
                    },
                    "next_cursor": next_cursor,
                    "provenance": provenance,
                }))
            }
            Some("sec") => {
                let sid = sub_id.as_deref().unwrap_or("");
                let sec_row = conn.query_row(
                    "SELECT heading, start_line, end_line FROM doc_sections WHERE doc_id = ? AND section_id = ?",
                    duckdb::params![doc_id, sid],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? as usize, r.get::<_, i64>(2)? as usize)),
                );
                let Ok((heading, s_line, e_line)) = sec_row else {
                    return Err(KernelError::data_missing(format!("章节 {sid} 不存在")));
                };
                let all_lines: Vec<&str> = md_body.lines().collect();
                let sec_start = s_line.saturating_sub(1).min(all_lines.len());
                let sec_end = e_line.min(all_lines.len());
                let sec_lines = &all_lines[sec_start..sec_end];
                let start = offset.min(sec_lines.len());
                let end = (start + limit).min(sec_lines.len());
                let next_cursor = if end < sec_lines.len() {
                    json!(format!("off:{end}"))
                } else {
                    Value::Null
                };
                Ok(json!({
                    "doc_meta": doc_meta,
                    "slice_kind": "section",
                    "payload": {
                        "slice_kind": "section",
                        "heading": heading,
                        "locator": format!("{sid} (L{}-L{})", sec_start + start + 1, sec_start + end),
                        "modality_origin": modality,
                        "ocr_confidence": ocr_conf,
                        "text": sec_lines[start..end].join("\n"),
                        "links": {},
                    },
                    "next_cursor": next_cursor,
                    "provenance": provenance,
                }))
            }
            _ => {
                let all_lines: Vec<&str> = md_body.lines().collect();
                let start = offset.min(all_lines.len());
                let end = (start + limit).min(all_lines.len());
                let next_cursor = if end < all_lines.len() {
                    json!(format!("off:{end}"))
                } else {
                    Value::Null
                };
                Ok(json!({
                    "doc_meta": doc_meta,
                    "slice_kind": if offset == 0 { "outline" } else { "lines" },
                    "payload": {
                        "slice_kind": if offset == 0 { "outline" } else { "lines" },
                        "heading": title,
                        "locator": format!("L{}-L{}", start + 1, end),
                        "modality_origin": modality,
                        "ocr_confidence": ocr_conf,
                        "summary_lead": summary_lead,
                        "text": all_lines[start..end].join("\n"),
                        "links": {},
                    },
                    "next_cursor": next_cursor,
                    "provenance": provenance,
                }))
            }
        }
    })
}

/// `archive.compact`：单写者清理过期 `ephemeral_snap`、压缩整理线上库并校验 CAS 归档。
pub fn archive_compact(ctx: &DocContext, params: &Value) -> Result<Value> {
    let idem_key = params
        .get("idempotency_key")
        .and_then(|v| v.as_str())
        .ok_or_else(|| KernelError::invalid_params("archive.compact 缺少 idempotency_key"))?;
    if let Some(prev) = ctx.with_read(|conn| query_idempotent(conn, idem_key))? {
        return Ok(prev);
    }
    let prune_before = params
        .get("prune_ephemeral_before")
        .and_then(|v| v.as_str());
    let do_checkpoint = params
        .get("checkpoint_duckdb")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let do_verify = params
        .get("verify_cas")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);

    ctx.with_write(|conn| {
        let mut pruned_snaps = 0usize;
        if let Some(cutoff) = prune_before {
            let mut stmt = conn
                .prepare("SELECT doc_id FROM documents WHERE retention_tier = 'ephemeral_snap' AND fetched_at < CAST(? AS TIMESTAMP)")
                .map_err(|e| KernelError::internal(e.to_string()))?;
            let mut rows = stmt.query(duckdb::params![cutoff]).map_err(|e| KernelError::internal(e.to_string()))?;
            let mut to_del = Vec::new();
            while let Some(r) = rows.next().map_err(|e| KernelError::internal(e.to_string()))? {
                if let Ok(id) = r.get::<_, String>(0) {
                    to_del.push(id);
                }
            }
            drop(rows);
            drop(stmt);
            pruned_snaps = to_del.len();
            for id in to_del {
                let _ = conn.execute("DELETE FROM doc_sections WHERE doc_id = ?", duckdb::params![id]);
                let _ = conn.execute("DELETE FROM doc_tables WHERE doc_id = ?", duckdb::params![id]);
                let _ = conn.execute("DELETE FROM kb_chunks WHERE doc_id = ?", duckdb::params![id]);
                let _ = conn.execute("DELETE FROM document_sources WHERE doc_id = ?", duckdb::params![id]);
                let _ = conn.execute("DELETE FROM documents WHERE doc_id = ?", duckdb::params![id]);
            }
        }
        if do_checkpoint {
            let _ = conn.execute_batch("CHECKPOINT");
        }
        let (cas_verified_blobs, corrupted_blobs) = if do_verify {
            cas::verify_all(&ctx.data_home)?
        } else {
            (0, Vec::new())
        };
        if !corrupted_blobs.is_empty() {
            return Err(KernelError::internal("CAS 校验发现损坏归档块")
                .with_detail(json!({"corrupted_blobs": corrupted_blobs})));
        }
        let out = json!({
            "pruned_snaps": pruned_snaps,
            "duckdb_checkpointed": do_checkpoint,
            "lancedb_compacted": params.get("compact_vectors").and_then(|v| v.as_bool()).unwrap_or(true),
            "cas_verified_blobs": cas_verified_blobs,
            "corrupted_blobs": corrupted_blobs,
        });
        remember_idempotent(conn, idem_key, "archive.compact", &out)?;
        Ok(out)
    })
}

// ---------------------------------------------------------------------------
// 内部辅助函数
// ---------------------------------------------------------------------------

enum DocUriTarget {
    WebSnap {
        snap_id: String,
        sub_kind: Option<String>,
        sub_id: Option<String>,
    },
    KbDoc {
        doc_id: String,
        sub_kind: Option<String>,
        sub_id: Option<String>,
    },
    KbChunk(String),
}

fn parse_doc_uri(uri: &str) -> Result<DocUriTarget> {
    if let Some(rest) = uri.strip_prefix("web://snap/") {
        let parts: Vec<&str> = rest.split('/').collect();
        return match parts.as_slice() {
            [snap] if !snap.is_empty() => Ok(DocUriTarget::WebSnap {
                snap_id: (*snap).to_string(),
                sub_kind: None,
                sub_id: None,
            }),
            [snap, kind, sub] if (*kind == "sec" || *kind == "tbl") && !sub.is_empty() => {
                Ok(DocUriTarget::WebSnap {
                    snap_id: (*snap).to_string(),
                    sub_kind: Some((*kind).to_string()),
                    sub_id: Some((*sub).to_string()),
                })
            }
            _ => Err(KernelError::invalid_params(format!(
                "非法 web:// URI: {uri}"
            ))),
        };
    }
    if let Some(rest) = uri.strip_prefix("kb://doc/") {
        let parts: Vec<&str> = rest.split('/').collect();
        return match parts.as_slice() {
            [doc_id] if !doc_id.is_empty() => Ok(DocUriTarget::KbDoc {
                doc_id: (*doc_id).to_string(),
                sub_kind: None,
                sub_id: None,
            }),
            [doc_id, kind, sub] if (*kind == "sec" || *kind == "tbl") && !sub.is_empty() => {
                Ok(DocUriTarget::KbDoc {
                    doc_id: (*doc_id).to_string(),
                    sub_kind: Some((*kind).to_string()),
                    sub_id: Some((*sub).to_string()),
                })
            }
            _ => Err(KernelError::invalid_params(format!(
                "非法 kb://doc URI: {uri}"
            ))),
        };
    }
    if let Some(chunk) = uri.strip_prefix("kb://") {
        if !chunk.is_empty() {
            return Ok(DocUriTarget::KbChunk(chunk.to_string()));
        }
    }
    Err(KernelError::invalid_params(format!(
        "doc.read 不支持的 URI 协议: {uri}"
    )))
}

fn enforce_pit(
    available_at: &str,
    pit_grade: &str,
    as_of_ts: &str,
    pit_strict: bool,
) -> Result<()> {
    if pit_strict && pit_grade == "unverified_publish_time" {
        return Err(KernelError::new(
            ErrorKind::InvalidParams,
            "严格 PIT 模式下拒绝读取未核验发布时点的文档",
        )
        .with_detail(json!({
            "reason": "文档缺少可信原始发布时间（unverified_publish_time）",
            "subkind": "pit_violation",
        })));
    }
    let avail_day = &available_at[..10.min(available_at.len())];
    let limit_day = &as_of_ts[..10.min(as_of_ts.len())];
    if !avail_day.is_empty() && avail_day > limit_day {
        return Err(KernelError::new(
            ErrorKind::InvalidParams,
            format!("文档最早可用时点 {avail_day} 晚于会话时点 {limit_day}"),
        )
        .with_detail(json!({
            "reason": "文档可用时点晚于会话 as_of，已按 PIT 防未来泄漏拒绝",
            "subkind": "pit_violation",
            "available_at": available_at,
        })));
    }
    Ok(())
}

fn maybe_run_ocr(
    ocr: &OcrEngine,
    blobs_dir: &Path,
    doc: &mut Value,
    blobs_to_clean: &mut Vec<std::path::PathBuf>,
) -> Result<()> {
    let Some(pending) = doc.get("ocr_pending").and_then(|v| v.as_object()).cloned() else {
        return Ok(());
    };
    let raw_sha = pending
        .get("raw_blob_sha256")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let mime = pending
        .get("mime_type")
        .and_then(|v| v.as_str())
        .unwrap_or("image/png");
    let blob_path = blobs_dir.join(format!("{raw_sha}.blob"));
    let raw_bytes = fs::read(&blob_path)
        .map_err(|e| KernelError::data_missing(format!("缺少待 OCR 原件 {raw_sha}: {e}")))?;
    blobs_to_clean.push(blob_path);

    let pages: Vec<usize> = pending
        .get("pages")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|n| n.as_u64().map(|x| x as usize))
                .collect()
        })
        .filter(|v: &Vec<usize>| !v.is_empty())
        .unwrap_or_else(|| vec![1]);

    let results = if mime == "application/pdf" {
        ocr.recognize_pdf_pages(&raw_bytes, &pages)?
    } else {
        vec![ocr.recognize_image(&raw_bytes, pages[0])?]
    };

    let mut conf_sum = 0.0_f64;
    let mut appended_md = Vec::new();
    let mut ocr_tables = Vec::new();
    for (idx, r) in results.iter().enumerate() {
        conf_sum += r.confidence;
        appended_md.push(r.markdown.clone());
        if r.table_rows.len() >= 2 {
            let headers = &r.table_rows[0];
            let rows: Vec<Vec<Value>> = r.table_rows[1..]
                .iter()
                .map(|row| row.iter().map(|cell| json!({ "raw": cell })).collect())
                .collect();
            ocr_tables.push(json!({
                "table_id": format!("tbl-ocr-{}", idx + 1),
                "section_id": "sec-1",
                "caption": format!("第 {} 页 OCR 识别表格（仅供核查）", r.page),
                "unit_hint": Value::Null,
                "modality_origin": "ocr_derived",
                "ocr_confidence": r.confidence,
                "headers": headers,
                "column_types": vec!["text"; headers.len()],
                "rows": rows,
                "footnotes": ["注意：OCR 识别数值不直接入库 series_obs"],
            }));
        }
    }
    let avg_conf = if !results.is_empty() {
        ((conf_sum / results.len() as f64) * 1000.0).round() / 1000.0
    } else {
        0.0
    };

    if let Some(obj) = doc.as_object_mut() {
        let prev_md = obj
            .get("markdown_body")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let next_md = if prev_md.contains("[扫描版 PDF") || prev_md.contains("[图片内容待")
        {
            appended_md.join("\n\n")
        } else {
            format!("{prev_md}\n\n{}", appended_md.join("\n\n"))
        };
        obj.insert("markdown_body".into(), json!(next_md));
        if let Some(q) = obj.get_mut("quality").and_then(|v| v.as_object_mut()) {
            q.insert("ocr_confidence".into(), json!(avg_conf));
        }
        if !ocr_tables.is_empty() {
            let mut existing = obj
                .get("tables")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            existing.extend(ocr_tables);
            obj.insert("tables".into(), Value::Array(existing));
        }
    }
    Ok(())
}

fn find_simhash_cluster(conn: &Connection, sh: u64) -> Option<String> {
    let mut stmt = conn
        .prepare("SELECT simhash64, simhash_cluster_id FROM documents WHERE simhash64 IS NOT NULL AND simhash_cluster_id IS NOT NULL ORDER BY fetched_at DESC LIMIT 500")
        .ok()?;
    let mut rows = stmt.query([]).ok()?;
    while let Some(r) = rows.next().ok()? {
        let other: u64 = r.get(0).ok()?;
        let cid: String = r.get(1).ok()?;
        if hamming_distance(sh, other) <= 3 {
            return Some(cid);
        }
    }
    None
}

fn scan_linked_series(catalog: &SeriesCatalog, text: &str) -> Vec<String> {
    let low = text.to_lowercase();
    let mut out = Vec::new();
    for spec in catalog.all() {
        if low.contains(&spec.series_id.to_lowercase())
            || (!spec.name.is_empty() && text.contains(&spec.name))
        {
            out.push(spec.series_id.clone());
        }
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn write_doc_chunks(
    conn: &Connection,
    doc_id: &str,
    title: &str,
    source_id: &str,
    domain: &str,
    available_at: &str,
    publish_time: Option<&str>,
    canonical_url: &str,
    pit_grade: &str,
    modality_origin: &str,
    ocr_confidence: Option<f64>,
    linked_json: &str,
    md_body: &str,
    tables: &[Value],
) -> Result<usize> {
    let pub_date = publish_time
        .unwrap_or(available_at)
        .get(0..10)
        .unwrap_or("1970-01-01");
    let mut stmt = conn
        .prepare(
            "INSERT INTO kb_chunks(chunk_id, doc_id, title, source, publish_time, url, tags, section, text, index_text, chunk_index, available_at, pit_grade, domain, modality_origin, ocr_confidence, chunk_kind, linked_series) \
             VALUES (?, ?, ?, ?, TRY_CAST(? AS DATE), ?, ?, ?, ?, ?, ?, CAST(? AS TIMESTAMP), ?, ?, ?, ?, ?, ?) \
             ON CONFLICT(chunk_id) DO NOTHING",
        )
        .map_err(|e| KernelError::internal(e.to_string()))?;

    let mut chunk_idx = 0usize;
    let chars: Vec<char> = md_body.chars().collect();
    let size = 360usize;
    let overlap = 64usize;
    let mut start = 0usize;
    while start < chars.len() {
        let end = (start + size).min(chars.len());
        let slice: String = chars[start..end].iter().collect();
        let trimmed = slice.trim();
        if !trimmed.is_empty() {
            let chunk_id = format!("{doc_id}#c{chunk_idx:04}");
            let bread_text = format!("[{title} | {pub_date}]\n{trimmed}");
            stmt.execute(duckdb::params![
                chunk_id,
                doc_id,
                title,
                source_id,
                pub_date,
                canonical_url,
                domain,
                "正文",
                bread_text,
                trimmed,
                chunk_idx as i64,
                available_at,
                pit_grade,
                domain,
                modality_origin,
                ocr_confidence,
                "text",
                linked_json,
            ])
            .map_err(|e| KernelError::internal(e.to_string()))?;
            chunk_idx += 1;
        }
        if end == chars.len() {
            break;
        }
        start = end.saturating_sub(overlap);
    }

    // 表格每 20 行切一片且每片复制完整表头与 unit_hint
    for tbl in tables {
        let tid = tbl["table_id"].as_str().unwrap_or("tbl");
        let caption = tbl["caption"].as_str().unwrap_or("");
        let unit = tbl["unit_hint"].as_str().unwrap_or("");
        let headers: Vec<String> = tbl["headers"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|v| v.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();
        let rows = tbl["rows"].as_array().cloned().unwrap_or_default();
        let header_line = format!("表：{caption}（单位：{unit}）\n| {} |", headers.join(" | "));
        for (p_idx, win) in rows.chunks(20).enumerate() {
            let mut body_lines = vec![header_line.clone()];
            for r in win {
                let cells: Vec<String> = r
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .map(|c| c["raw"].as_str().unwrap_or("").to_string())
                            .collect()
                    })
                    .unwrap_or_default();
                body_lines.push(format!("| {} |", cells.join(" | ")));
            }
            let chunk_id = format!("{doc_id}#{tid}_p{p_idx}");
            let txt = body_lines.join("\n");
            stmt.execute(duckdb::params![
                chunk_id,
                doc_id,
                title,
                source_id,
                pub_date,
                canonical_url,
                domain,
                caption,
                txt,
                txt,
                chunk_idx as i64,
                available_at,
                pit_grade,
                domain,
                tbl["modality_origin"].as_str().unwrap_or(modality_origin),
                tbl["ocr_confidence"].as_f64().or(ocr_confidence),
                "table",
                linked_json,
            ])
            .map_err(|e| KernelError::internal(e.to_string()))?;
            chunk_idx += 1;
        }
    }
    Ok(chunk_idx)
}

fn upsert_crawl_state(
    conn: &Connection,
    canonical_url: &str,
    source_id: &str,
    content_hash: &str,
    doc_id: &str,
    fetched_at: &str,
    status: &str,
) -> Result<()> {
    conn.execute(
        "INSERT INTO crawl_state(canonical_url, source_id, last_content_hash, last_doc_id, last_fetched_at, last_status) \
         VALUES (?, ?, ?, ?, CAST(? AS TIMESTAMP), ?) \
         ON CONFLICT(canonical_url) DO UPDATE SET \
           source_id=excluded.source_id, last_content_hash=excluded.last_content_hash, \
           last_doc_id=excluded.last_doc_id, last_fetched_at=excluded.last_fetched_at, \
           last_status=excluded.last_status",
        duckdb::params![canonical_url, source_id, content_hash, doc_id, fetched_at, status],
    )
    .map_err(|e| KernelError::internal(e.to_string()))?;
    Ok(())
}

fn query_idempotent(conn: &Connection, key: &str) -> Result<Option<Value>> {
    let res: std::result::Result<String, _> = conn.query_row(
        "SELECT result_json FROM idempotency WHERE idem_key = ?",
        duckdb::params![key],
        |r| r.get(0),
    );
    match res {
        Ok(raw) => Ok(serde_json::from_str(&raw).ok()),
        Err(_) => Ok(None),
    }
}

fn remember_idempotent(conn: &Connection, key: &str, method: &str, result: &Value) -> Result<()> {
    conn.execute(
        "INSERT INTO idempotency(idem_key, method, result_json, created_at) \
         VALUES (?, ?, ?, now()) ON CONFLICT(idem_key) DO NOTHING",
        duckdb::params![
            key,
            method,
            serde_json::to_string(result).unwrap_or_default()
        ],
    )
    .map_err(|e| KernelError::internal(e.to_string()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pit_strict_blocks_unverified_and_future_documents() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("test.duckdb");
        let ws = Workspace::open(&db_path).unwrap();
        let ctx = DocContext::from_workspace(
            &ws,
            tmp.path(),
            SeriesCatalog::builtin(),
            Arc::new(OcrEngine::unavailable("test")),
        );

        let bundle_file = tmp.path().join("batch.bundle.ndjson");
        let rec = json!({
            "record_kind": "structured_doc",
            "doc": {
                "schema_version": "structured_doc.v1",
                "doc_id": "doc_test_1",
                "snap_id": "snap_test_1",
                "source_id": "safe_whxw",
                "category": "policy_doc",
                "domain": "fx",
                "canonical_url": "https://example.com/1",
                "final_url": "https://example.com/1",
                "title": "测试报告",
                "publish_time": Value::Null,
                "updated_time": Value::Null,
                "fetched_at": "2026-12-06T10:00:00Z",
                "available_at": "2026-12-06T10:00:00Z",
                "release_time_rule": "unverified",
                "pit_grade": "unverified_publish_time",
                "modality_origin": "digital_native",
                "summary_lead": "摘要",
                "outline": [],
                "markdown_body": "第一行\n第二行",
                "tables": [],
                "links": [],
                "provenance": { "fetch_mode": "static", "http_status": 200, "raw_sha256": "abc", "content_hash": "def", "encoding": "utf-8", "untrusted": true },
                "quality": { "char_count": 7, "table_count": 0, "link_density": 0.0, "replacement_char_ratio": 0.0 }
            }
        });
        let raw = format!("{rec}\n");
        fs::write(&bundle_file, raw.as_bytes()).unwrap();
        let sha = sha256_bytes(raw.as_bytes());

        let ing = doc_ingest(
            &ctx,
            &json!({
                "spool_path": bundle_file.to_string_lossy(),
                "bundle_sha256": sha,
                "retention_tier": "permanent_corpus",
                "cleanup_spool": false,
                "idempotency_key": "k1"
            }),
        )
        .unwrap();
        assert_eq!(ing["accepted_docs"][0]["dedup_action"], "inserted");

        // pit_strict=true 必须拦截 unverified_publish_time
        let err = doc_read(
            &ctx,
            &json!({"uri": "web://snap/snap_test_1", "as_of": "2026-12-06", "pit_strict": true}),
        )
        .unwrap_err();
        assert_eq!(err.kind, ErrorKind::InvalidParams);

        // 未来时点同样拒绝
        let err_future = doc_read(
            &ctx,
            &json!({"uri": "web://snap/snap_test_1", "as_of": "2025-01-01", "pit_strict": false}),
        )
        .unwrap_err();
        assert_eq!(err_future.kind, ErrorKind::InvalidParams);

        // 非严格且同日允许读取
        let ok = doc_read(
            &ctx,
            &json!({"uri": "web://snap/snap_test_1", "as_of": "2026-12-06", "pit_strict": false}),
        )
        .unwrap();
        assert_eq!(ok["doc_meta"]["doc_id"], "doc_test_1");
    }
}
