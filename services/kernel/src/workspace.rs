//! 工作区（DuckDB）生命周期、schema 与迁移。

use crate::error::{KernelError, Result};
use duckdb::Connection;
use serde_json::{json, Value};
use std::ops::Deref;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};

/// 当前 schema 版本（与 `initialize.result.schema_version` 一致）。
pub const SCHEMA_VERSION: i64 = 5;

/// 已知历史版本（供 `workspace.migrate` 报错时列出）。
pub const AVAILABLE_VERSIONS: [i64; 5] = [1, 2, 3, 4, 5];

const SCHEMA_SQL: &str = r#"
CREATE TABLE IF NOT EXISTS meta(key VARCHAR PRIMARY KEY, value VARCHAR);

CREATE TABLE IF NOT EXISTS series_obs(
  series_id VARCHAR NOT NULL,
  obs_date DATE NOT NULL,
  value DOUBLE,
  release_time TIMESTAMP NOT NULL,
  source VARCHAR,
  unit VARCHAR,
  PRIMARY KEY(series_id, obs_date)
);

CREATE TABLE IF NOT EXISTS documents(
  doc_id VARCHAR PRIMARY KEY,
  snap_id VARCHAR UNIQUE,
  source_id VARCHAR,
  category VARCHAR,
  domain VARCHAR,
  canonical_url VARCHAR,
  final_url VARCHAR,
  publish_time TIMESTAMP,
  available_at TIMESTAMP,
  updated_time TIMESTAMP,
  fetched_at TIMESTAMP,
  pit_grade VARCHAR,
  release_rule VARCHAR,
  modality_origin VARCHAR,
  ocr_confidence DOUBLE,
  content_hash VARCHAR,
  simhash64 UBIGINT,
  simhash_cluster_id VARCHAR,
  prev_doc_id VARCHAR,
  version_no INTEGER DEFAULT 1,
  cas_sha256 VARCHAR,
  retention_tier VARCHAR DEFAULT 'ephemeral_snap',
  untrusted BOOLEAN DEFAULT TRUE,
  table_count INTEGER DEFAULT 0,
  char_count INTEGER DEFAULT 0,
  markdown_body VARCHAR,
  summary_lead VARCHAR,
  source VARCHAR,
  title VARCHAR,
  body VARCHAR,
  url VARCHAR,
  hash VARCHAR
);

CREATE TABLE IF NOT EXISTS document_sources(
  doc_id VARCHAR NOT NULL,
  source_id VARCHAR NOT NULL,
  url VARCHAR NOT NULL,
  fetched_at TIMESTAMP NOT NULL,
  raw_sha256 VARCHAR NOT NULL,
  PRIMARY KEY(doc_id, url)
);

CREATE TABLE IF NOT EXISTS doc_sections(
  doc_id VARCHAR NOT NULL,
  section_id VARCHAR NOT NULL,
  level INTEGER NOT NULL,
  heading VARCHAR NOT NULL,
  start_line INTEGER NOT NULL,
  end_line INTEGER NOT NULL,
  char_count INTEGER NOT NULL,
  table_ids_json VARCHAR,
  PRIMARY KEY(doc_id, section_id)
);

CREATE TABLE IF NOT EXISTS doc_tables(
  doc_id VARCHAR NOT NULL,
  table_id VARCHAR NOT NULL,
  section_id VARCHAR,
  caption VARCHAR,
  unit_hint VARCHAR,
  modality_origin VARCHAR NOT NULL,
  ocr_confidence DOUBLE,
  headers_json VARCHAR NOT NULL,
  col_types_json VARCHAR NOT NULL,
  row_count INTEGER NOT NULL,
  col_count INTEGER NOT NULL,
  rows_json VARCHAR NOT NULL,
  footnotes_json VARCHAR,
  PRIMARY KEY(doc_id, table_id)
);

CREATE TABLE IF NOT EXISTS mediatone_daily(
  obs_date DATE NOT NULL,
  domain VARCHAR NOT NULL,
  release_time TIMESTAMP NOT NULL,
  media_tone DOUBLE,
  positive_ratio DOUBLE,
  negative_ratio DOUBLE,
  dispersion DOUBLE,
  raw_doc_count INTEGER NOT NULL,
  cluster_count INTEGER NOT NULL,
  degraded BOOLEAN NOT NULL,
  lexicon_version VARCHAR NOT NULL,
  doc_ids_json VARCHAR NOT NULL,
  PRIMARY KEY(obs_date, domain)
);

CREATE TABLE IF NOT EXISTS crawl_state(
  canonical_url VARCHAR PRIMARY KEY,
  source_id VARCHAR,
  etag VARCHAR,
  last_modified VARCHAR,
  last_content_hash VARCHAR,
  last_doc_id VARCHAR,
  last_fetched_at TIMESTAMP NOT NULL,
  last_status VARCHAR NOT NULL
);

CREATE TABLE IF NOT EXISTS series_meta(
  series_id VARCHAR PRIMARY KEY,
  name VARCHAR,
  source VARCHAR,
  frequency VARCHAR,
  coverage_start DATE,
  coverage_end DATE,
  release_lag_days INTEGER,
  pit_grade VARCHAR,
  unit VARCHAR,
  notes VARCHAR
);

CREATE TABLE IF NOT EXISTS signals(
  as_of DATE PRIMARY KEY,
  signal_id VARCHAR,
  value DOUBLE,
  level VARCHAR,
  dims VARCHAR,
  missing_dims VARCHAR,
  limitations VARCHAR,
  model_version VARCHAR,
  label_version VARCHAR,
  evidence_id VARCHAR,
  horizons VARCHAR
);

CREATE TABLE IF NOT EXISTS cfsi_history(
  as_of DATE PRIMARY KEY,
  cfsi DOUBLE,
  level VARCHAR,
  tau DOUBLE,
  dims VARCHAR,
  missing_dims VARCHAR,
  limitations VARCHAR,
  index_version VARCHAR,
  label_version VARCHAR
);

CREATE TABLE IF NOT EXISTS features(
  feature_id VARCHAR PRIMARY KEY,
  series_id VARCHAR,
  as_of DATE,
  name VARCHAR,
  value DOUBLE,
  unit VARCHAR,
  domain VARCHAR
);

CREATE TABLE IF NOT EXISTS ingest_batches(
  batch_id VARCHAR PRIMARY KEY,
  source VARCHAR,
  path VARCHAR,
  created_at TIMESTAMP,
  series_json VARCHAR,
  rows INTEGER,
  coverage_gate VARCHAR
);

CREATE TABLE IF NOT EXISTS audit_events(
  event_id VARCHAR PRIMARY KEY,
  ts TIMESTAMP,
  event_type VARCHAR,
  role VARCHAR,
  tool_name VARCHAR,
  detail VARCHAR
);

CREATE TABLE IF NOT EXISTS idempotency(
  idem_key VARCHAR PRIMARY KEY,
  method VARCHAR,
  result_json VARCHAR,
  created_at TIMESTAMP
);

CREATE TABLE IF NOT EXISTS kb_chunks(
  chunk_id VARCHAR PRIMARY KEY,
  doc_id VARCHAR,
  title VARCHAR,
  source VARCHAR,
  publish_time DATE,
  url VARCHAR,
  tags VARCHAR,
  section VARCHAR,
  text VARCHAR,
  index_text VARCHAR,
  chunk_index INTEGER,
  available_at TIMESTAMP,
  pit_grade VARCHAR,
  domain VARCHAR,
  modality_origin VARCHAR,
  ocr_confidence DOUBLE,
  chunk_kind VARCHAR,
  linked_series VARCHAR
);

CREATE TABLE IF NOT EXISTS kb_meta(key VARCHAR PRIMARY KEY, value VARCHAR);
"#;

/// 只读池连接借用守卫；Drop 时归还连接到池。
pub struct ReadConnGuard {
    conn: Option<Connection>,
    pool: Arc<Mutex<Vec<Connection>>>,
}

impl Deref for ReadConnGuard {
    type Target = Connection;
    fn deref(&self) -> &Self::Target {
        self.conn.as_ref().expect("ReadConnGuard 内部连接有效")
    }
}

impl Drop for ReadConnGuard {
    fn drop(&mut self) {
        if let Some(conn) = self.conn.take() {
            if let Ok(mut guard) = self.pool.lock() {
                guard.push(conn);
            }
        }
    }
}

pub struct Workspace {
    pub conn: Connection,
    pub path: PathBuf,
    writer_conn: Arc<Mutex<Connection>>,
    ro_pool: Arc<Mutex<Vec<Connection>>>,
}

/// 与工作区一一对应的记忆目录（`<workspace>.memory`）。
///
/// 不用父目录：同一目录下多个工作区会共用一份记忆库（bench 分片互相污染）。
pub fn memory_root(workspace: &Path) -> PathBuf {
    PathBuf::from(format!("{}.memory", workspace.display()))
}

/// DuckDB 持久化文件损坏的特征。命中后不再重试同一个文件，而是隔离重建。
const CORRUPTION_MARKERS: [&str; 8] = [
    "corrupted dict_fsst",
    "corrupted",
    "database has been invalidated",
    "database is invalidated",
    "previous fatal error",
    "attempted to read past the end of the segment",
    "not a valid duckdb database",
    "invalid database file",
];

fn looks_like_corruption(err: &KernelError) -> bool {
    let message = err.message.to_lowercase();
    CORRUPTION_MARKERS
        .iter()
        .any(|marker| message.contains(marker))
}

impl Workspace {
    /// 打开工作区；若持久化文件已损坏，先隔离坏文件再重建，避免整条数据链路失效。
    pub fn open(path: &Path) -> Result<Self> {
        match Self::open_checked(path) {
            Ok(ws) => Ok(ws),
            Err(err) if looks_like_corruption(&err) => {
                quarantine_workspace(path, &err)?;
                Self::open_checked(path)
            }
            Err(err) => Err(err),
        }
    }

    fn open_checked(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).map_err(|e| {
                    KernelError::internal(format!("无法创建工作区目录 {}: {e}", parent.display()))
                })?;
            }
        }
        let conn = Connection::open(path).map_err(|e| {
            KernelError::internal(format!("无法打开工作区 {}: {e}", path.display()))
        })?;
        // DuckDB 1.2 的 FSST 字典段在 checkpoint 时可能写出损坏段，读取时报
        // `Corrupted DICT_FSST` 并把实例标记为 invalidated。关闭字符串压缩换取
        // 稳定：仅影响新写入的存储体积，不影响查询语义。
        let _ = conn.execute_batch("SET GLOBAL force_compression = 'uncompressed';");
        let writer_conn = conn
            .try_clone()
            .map_err(|e| KernelError::internal(format!("创建单写者连接失败: {e}")))?;
        let pool_size = std::thread::available_parallelism()
            .map(|n| n.get().clamp(1, 4))
            .unwrap_or(2);
        let mut ro_conns = Vec::with_capacity(pool_size);
        for _ in 0..pool_size {
            if let Ok(c) = conn.try_clone() {
                ro_conns.push(c);
            }
        }
        let ws = Self {
            conn,
            path: path.to_path_buf(),
            writer_conn: Arc::new(Mutex::new(writer_conn)),
            ro_pool: Arc::new(Mutex::new(ro_conns)),
        };
        ws.initialize_schema()?;
        ws.verify_storage()?;
        Ok(ws)
    }

    /// 强制 checkpoint：完整读取并重写所有段，把坏段在启动阶段暴露出来，
    /// 而不是等到用户写入时才把实例标记为 invalidated。
    fn verify_storage(&self) -> Result<()> {
        match self.conn.execute_batch("PRAGMA force_checkpoint;") {
            Ok(()) => Ok(()),
            Err(err) => {
                let wrapped = KernelError::internal(format!("工作区完整性校验失败: {err}"));
                if looks_like_corruption(&wrapped) {
                    return Err(wrapped);
                }
                // 非损坏类错误（例如旧版本不识别该 PRAGMA）不阻塞启动。
                eprintln!(
                    "{}",
                    json!({
                        "ts": chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.6fZ").to_string(),
                        "level": "warn",
                        "sidecar": "kernel",
                        "msg": "工作区完整性校验被跳过",
                        "error": err.to_string(),
                    })
                );
                Ok(())
            }
        }
    }

    /// 借用只读连接池中的独立连接（无锁并发查询 `db.query` / `doc.read` / `kb.search`）。
    pub fn read_conn(&self) -> Result<ReadConnGuard> {
        let mut pool = self
            .ro_pool
            .lock()
            .map_err(|_| KernelError::internal("只读连接池锁异常"))?;
        if let Some(conn) = pool.pop() {
            return Ok(ReadConnGuard {
                conn: Some(conn),
                pool: Arc::clone(&self.ro_pool),
            });
        }
        drop(pool);
        let fallback = self
            .conn
            .try_clone()
            .map_err(|e| KernelError::internal(format!("扩展只读连接失败: {e}")))?;
        Ok(ReadConnGuard {
            conn: Some(fallback),
            pool: Arc::clone(&self.ro_pool),
        })
    }

    /// 获取可跨线程共享的只读连接池与单写者句柄（供 UDS 线程安全调度）。
    pub fn shared_handles(&self) -> (Arc<Mutex<Connection>>, Arc<Mutex<Vec<Connection>>>) {
        (Arc::clone(&self.writer_conn), Arc::clone(&self.ro_pool))
    }

    /// 序列化执行写操作（1 Single Writer）。
    pub fn with_writer<F, T>(&self, f: F) -> Result<T>
    where
        F: FnOnce(&Connection) -> Result<T>,
    {
        let guard: MutexGuard<'_, Connection> = self
            .writer_conn
            .lock()
            .map_err(|_| KernelError::internal("单写者连接锁异常"))?;
        f(&guard)
    }

    fn initialize_schema(&self) -> Result<()> {
        self.conn
            .execute_batch(SCHEMA_SQL)
            .map_err(|e| KernelError::internal(format!("初始化 schema 失败: {e}")))?;
        let current = self.schema_version()?;
        if current < SCHEMA_VERSION {
            self.migrate_to(SCHEMA_VERSION)?;
        }
        Ok(())
    }

    pub fn schema_version(&self) -> Result<i64> {
        let mut stmt = self
            .conn
            .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
            .map_err(|e| KernelError::internal(e.to_string()))?;
        let mut rows = stmt
            .query([])
            .map_err(|e| KernelError::internal(e.to_string()))?;
        if let Some(row) = rows
            .next()
            .map_err(|e| KernelError::internal(e.to_string()))?
        {
            let raw: String = row
                .get(0)
                .map_err(|e| KernelError::internal(e.to_string()))?;
            return Ok(raw.parse::<i64>().unwrap_or(0));
        }
        // 新库：版本由已有表结构决定；空库视为最新版本（首启即建全表）。
        self.set_meta("schema_version", &SCHEMA_VERSION.to_string())?;
        Ok(SCHEMA_VERSION)
    }

    fn migrate_to(&self, target: i64) -> Result<()> {
        if target > SCHEMA_VERSION {
            return Err(KernelError::contract_mismatch(format!(
                "目标 schema 版本 {target} 高于本内核支持的 {SCHEMA_VERSION}"
            ))
            .with_detail(json!({"target_version": target, "available": AVAILABLE_VERSIONS})));
        }
        // v1→v2→v3→v4 均为增量表/列；建表语句本身幂等，迁移只更新版本号。
        self.conn
            .execute_batch(SCHEMA_SQL)
            .map_err(|e| KernelError::internal(format!("迁移失败: {e}")))?;
        // v4：signals 增加 horizons（分期限条件概率），老库缺少该列。
        // 允许失败：库已是 v4 时列已存在。
        let _ = self
            .conn
            .execute_batch("ALTER TABLE signals ADD COLUMN IF NOT EXISTS horizons VARCHAR");
        // v5：documents / kb_chunks 增量补齐多模态 PIT、OCR 溯源与版本链字段。
        let _ = self
            .conn
            .execute_batch("ALTER TABLE documents ALTER COLUMN publish_time DROP NOT NULL;");
        for ddl in [
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS snap_id VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS source_id VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS category VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS domain VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS canonical_url VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS final_url VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS available_at TIMESTAMP",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS updated_time TIMESTAMP",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS fetched_at TIMESTAMP",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS pit_grade VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS release_rule VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS modality_origin VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS ocr_confidence DOUBLE",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS content_hash VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS simhash64 UBIGINT",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS simhash_cluster_id VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS prev_doc_id VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS version_no INTEGER DEFAULT 1",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS cas_sha256 VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS retention_tier VARCHAR DEFAULT 'ephemeral_snap'",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS untrusted BOOLEAN DEFAULT TRUE",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS table_count INTEGER DEFAULT 0",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS char_count INTEGER DEFAULT 0",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS markdown_body VARCHAR",
            "ALTER TABLE documents ADD COLUMN IF NOT EXISTS summary_lead VARCHAR",
            "UPDATE documents SET available_at = publish_time WHERE available_at IS NULL AND publish_time IS NOT NULL",
            "UPDATE documents SET source_id = source WHERE source_id IS NULL AND source IS NOT NULL",
            "UPDATE documents SET markdown_body = body WHERE markdown_body IS NULL AND body IS NOT NULL",
            "UPDATE documents SET canonical_url = url WHERE canonical_url IS NULL AND url IS NOT NULL",
            "UPDATE documents SET content_hash = hash WHERE content_hash IS NULL AND hash IS NOT NULL",
            "ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS available_at TIMESTAMP",
            "ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS pit_grade VARCHAR",
            "ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS domain VARCHAR",
            "ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS modality_origin VARCHAR",
            "ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS ocr_confidence DOUBLE",
            "ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS chunk_kind VARCHAR",
            "ALTER TABLE kb_chunks ADD COLUMN IF NOT EXISTS linked_series VARCHAR",
        ] {
            let _ = self.conn.execute_batch(ddl);
        }
        self.set_meta("schema_version", &target.to_string())?;
        Ok(())
    }

    pub fn migrate(&self, target: i64) -> Result<Value> {
        if !AVAILABLE_VERSIONS.contains(&target) {
            return Err(
                KernelError::contract_mismatch(format!("目标版本 {target} 不存在")).with_detail(
                    json!({"target_version": target, "available": AVAILABLE_VERSIONS}),
                ),
            );
        }
        let from = self.schema_version()?;
        if target == from {
            return Ok(json!({"from": from, "to": target}));
        }
        if target < from {
            return Err(KernelError::contract_mismatch(format!(
                "不支持降级迁移 {from} → {target}"
            ))
            .with_detail(json!({"from": from, "to": target})));
        }
        self.migrate_to(target)?;
        Ok(json!({"from": from, "to": target}))
    }

    pub fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        self.conn
            .execute(
                "INSERT INTO meta(key, value) VALUES (?, ?) \
                 ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                duckdb::params![key, value],
            )
            .map_err(|e| KernelError::internal(e.to_string()))?;
        Ok(())
    }

    pub fn get_meta(&self, key: &str) -> Result<Option<String>> {
        let mut stmt = self
            .conn
            .prepare("SELECT value FROM meta WHERE key = ?")
            .map_err(|e| KernelError::internal(e.to_string()))?;
        let mut rows = stmt
            .query(duckdb::params![key])
            .map_err(|e| KernelError::internal(e.to_string()))?;
        match rows
            .next()
            .map_err(|e| KernelError::internal(e.to_string()))?
        {
            Some(row) => Ok(Some(
                row.get::<usize, String>(0)
                    .map_err(|e| KernelError::internal(e.to_string()))?,
            )),
            None => Ok(None),
        }
    }

    pub fn info(&self) -> Result<Value> {
        let series_count = self.scalar_i64("SELECT count(DISTINCT series_id) FROM series_obs")?;
        let obs_count = self.scalar_i64("SELECT count(*) FROM series_obs")?;
        let last_ingest_at = self.get_meta("last_ingest_at")?;
        let size_bytes = std::fs::metadata(&self.path)
            .map(|m| m.len() as i64)
            .unwrap_or(0);
        Ok(json!({
            "path": self.path.display().to_string(),
            "size_bytes": size_bytes,
            "schema_version": self.schema_version()?,
            "series_count": series_count,
            "obs_count": obs_count,
            "last_ingest_at": last_ingest_at,
        }))
    }

    pub fn scalar_i64(&self, sql: &str) -> Result<i64> {
        let mut stmt = self
            .conn
            .prepare(sql)
            .map_err(|e| KernelError::internal(e.to_string()))?;
        let mut rows = stmt
            .query([])
            .map_err(|e| KernelError::internal(e.to_string()))?;
        match rows
            .next()
            .map_err(|e| KernelError::internal(e.to_string()))?
        {
            Some(row) => Ok(row.get::<usize, i64>(0).unwrap_or(0)),
            None => Ok(0),
        }
    }

    /// 读取序列的时点历史（`release_time <= as_of`），按 obs_date 升序。
    pub fn history(
        &self,
        series_id: &str,
        as_of_ts: &str,
        lookback: Option<usize>,
    ) -> Result<Vec<(String, f64)>> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT obs_date, value FROM series_obs \
                 WHERE series_id = ? AND release_time <= CAST(? AS TIMESTAMP) AND value IS NOT NULL \
                 ORDER BY obs_date ASC",
            )
            .map_err(|e| KernelError::internal(e.to_string()))?;
        let mut rows = stmt
            .query(duckdb::params![series_id, as_of_ts])
            .map_err(|e| KernelError::internal(e.to_string()))?;
        let mut out = Vec::new();
        while let Some(row) = rows
            .next()
            .map_err(|e| KernelError::internal(e.to_string()))?
        {
            let day: chrono::NaiveDate = row
                .get(0)
                .map_err(|e| KernelError::internal(e.to_string()))?;
            let value: f64 = row
                .get(1)
                .map_err(|e| KernelError::internal(e.to_string()))?;
            out.push((day.format("%Y-%m-%d").to_string(), value));
        }
        if let Some(limit) = lookback {
            if limit > 0 && out.len() > limit {
                out = out.split_off(out.len() - limit);
            }
        }
        Ok(out)
    }

    /// 幂等键命中则返回已存结果。
    pub fn idempotent_result(&self, key: &str) -> Result<Option<Value>> {
        let mut stmt = self
            .conn
            .prepare("SELECT result_json FROM idempotency WHERE idem_key = ?")
            .map_err(|e| KernelError::internal(e.to_string()))?;
        let mut rows = stmt
            .query(duckdb::params![key])
            .map_err(|e| KernelError::internal(e.to_string()))?;
        match rows
            .next()
            .map_err(|e| KernelError::internal(e.to_string()))?
        {
            Some(row) => {
                let raw: String = row
                    .get(0)
                    .map_err(|e| KernelError::internal(e.to_string()))?;
                Ok(serde_json::from_str(&raw).ok())
            }
            None => Ok(None),
        }
    }

    pub fn remember_idempotent(&self, key: &str, method: &str, result: &Value) -> Result<()> {
        self.conn
            .execute(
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
}

/// 把损坏的工作区文件（含 WAL）改名留档，让下一次 `open` 建出干净实例。
fn quarantine_workspace(path: &Path, cause: &KernelError) -> Result<()> {
    let stamp = chrono::Utc::now().format("%Y%m%dT%H%M%SZ");
    let backup = PathBuf::from(format!("{}.corrupt-{stamp}", path.display()));
    for suffix in ["", ".wal"] {
        let src = PathBuf::from(format!("{}{suffix}", path.display()));
        if !src.exists() {
            continue;
        }
        let dst = PathBuf::from(format!("{}{suffix}", backup.display()));
        if let Err(rename_err) = std::fs::rename(&src, &dst) {
            // Windows 等平台在句柄未释放时不能改名，退化为复制后删除。
            std::fs::copy(&src, &dst).map_err(|copy_err| {
                KernelError::internal(format!(
                    "隔离损坏工作区失败 {}: {rename_err}; {copy_err}",
                    src.display()
                ))
            })?;
            std::fs::remove_file(&src).map_err(|remove_err| {
                KernelError::internal(format!(
                    "隔离损坏工作区失败 {}: {remove_err}",
                    src.display()
                ))
            })?;
        }
    }
    eprintln!(
        "{}",
        json!({
            "ts": chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.6fZ").to_string(),
            "level": "warn",
            "sidecar": "kernel",
            "msg": "工作区数据库损坏，已隔离并重建",
            "workspace": path.display().to_string(),
            "backup": backup.display().to_string(),
            "cause": cause.message,
        })
    );
    Ok(())
}

#[cfg(test)]
mod recovery_tests {
    use super::*;

    #[test]
    fn matches_duckdb_fatal_storage_errors() {
        for message in [
            "FATAL Error: Failed: database has been invalidated because of a previous fatal error. \
             The database must be restarted prior to being used again.",
            "Failed to create checkpoint because of error: Corrupted DICT_FSST segment: \
             attempted to read past the end of the segment",
            "IO Error: not a valid DuckDB database file",
        ] {
            assert!(
                looks_like_corruption(&KernelError::internal(message)),
                "应识别为损坏: {message}"
            );
        }
        // 锁冲突不是损坏，绝不能因此隔离用户数据。
        assert!(!looks_like_corruption(&KernelError::internal(
            "Could not set lock on file: being used by another process"
        )));
    }

    #[test]
    fn rebuilds_workspace_when_file_is_corrupted() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join("default.duckdb");
        std::fs::write(&path, b"definitely not a duckdb database").unwrap();
        let ws = Workspace::open(&path).expect("损坏工作区应被隔离并重建");
        assert_eq!(ws.scalar_i64("SELECT count(*) FROM documents").unwrap(), 0);
        let has_backup = std::fs::read_dir(dir.path())
            .unwrap()
            .filter_map(|entry| entry.ok())
            .any(|entry| entry.file_name().to_string_lossy().contains(".corrupt-"));
        assert!(has_backup, "损坏文件应被改名留档");
    }
}

#[cfg(test)]
mod memory_root_tests {
    use super::memory_root;
    use std::path::Path;

    #[test]
    fn memory_root_is_per_workspace() {
        let a = memory_root(Path::new("/tmp/a.duckdb"));
        let b = memory_root(Path::new("/tmp/b.duckdb"));
        assert_eq!(a.to_string_lossy(), "/tmp/a.duckdb.memory");
        assert_ne!(a, b, "不同工作区不得共用记忆目录");
        // 同一目录下的工作区也必须分开（历史 bug 的回归点）。
        assert_eq!(a.parent(), b.parent());
    }
}
