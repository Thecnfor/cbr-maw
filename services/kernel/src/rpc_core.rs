//! Kernel RPC 分发与核心工作区/数据/信号/知识库处理方法。

use crate::error::{KernelError, Result};
use crate::rpc_eval::kernel_hash;
use crate::workspace::Workspace;
use crate::{
    db, doc_ingest, embedder, eval, ingest, kb, mediatone, memory, ocr, pit, tools, uds, wiki,
    workspace, Kernel, CAPABILITIES, CONTRACT_VERSION, VERSION,
};
use serde_json::{json, Value};

impl Kernel {
    pub(crate) fn dispatch(&mut self, method: &str, params: &Value) -> Result<Value> {
        match method {
            "initialize" => self.initialize(params),
            "shutdown" => {
                if let Some(uds_srv) = self.uds_server.take() {
                    uds_srv.stop();
                }
                self.shutdown_requested = true;
                Ok(json!({"stopped": true}))
            }
            "ping" => Ok(json!({
                "pong": true,
                "server_time": chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.6fZ").to_string(),
            })),
            "contract.capabilities" => Ok(json!({
                "sidecar": "kernel",
                "version": VERSION,
                "contract_version": CONTRACT_VERSION,
                "schema_version": workspace::SCHEMA_VERSION,
                "capabilities": CAPABILITIES,
            })),
            "tools.describe" => Ok(json!({
                "registry_version": "tools-v1",
                "default_deny": true,
                "tools": tools::TOOL_REGISTRY.iter().map(|meta| json!({
                    "tool": meta.name,
                    "version": meta.version,
                    "unit": meta.unit,
                    "description": meta.description,
                    "deterministic": true,
                    "default_params": tools::default_params(meta.name),
                })).collect::<Vec<_>>(),
            })),
            "db.query" => self.db_query(params),
            "db.write" => self.db_write(params),
            "pit.ingest" => self.pit_ingest(params),
            "crawl.watermarks" => doc_ingest::crawl_watermarks(&self.doc_context()?, params),
            "doc.ingest" => doc_ingest::doc_ingest(&self.doc_context()?, params),
            "doc.read" => doc_ingest::doc_read(&self.doc_context()?, params),
            "doc.ocr_apply" => doc_ingest::doc_ocr_apply(&self.doc_context()?, params),
            "ocr.status" => Ok(self
                .ocr_engine
                .as_ref()
                .map(|engine| {
                    json!({
                        "ready": engine.is_ready(),
                        "reason": engine.reason(),
                    })
                })
                .unwrap_or_else(|| json!({"ready": false, "reason": "OCR 引擎未初始化"}))),
            "mediatone.compute" => mediatone::compute(self.workspace()?, params),
            "archive.compact" => doc_ingest::archive_compact(&self.doc_context()?, params),
            "kb.index" => self.kb_index(params),
            "kb.search" => self.kb_search(params),
            "series.suggest" => self.series_suggest(params),
            "workspace.info" => {
                let info = self.workspace()?.info()?;
                Ok(info)
            }
            "workspace.migrate" => {
                let target = crate::require_i64(params, "target_version")?;
                self.workspace()?.migrate(target)
            }
            "features.build" => self.features_build(params),
            "signal.compute" => self.signal_compute(params),
            "cfsi.compute" => self.cfsi_compute(params),
            "tools.invoke" => self.tools_invoke(params),
            "reflection.shallow" => self.reflection_shallow(params),
            "reflection.deep" => self.reflection_deep(params),
            "memory.upsert" => self.memory_upsert(params),
            "memory.search" => self.memory_search(params),
            "memory.stats" => self.memory_stats(),
            "wiki.upsert" => {
                let root = workspace::memory_root(&self.workspace()?.path);
                let wg = self
                    .wiki
                    .as_ref()
                    .ok_or_else(|| KernelError::internal("图谱 Wiki 引擎尚未初始化"))?;
                wg.upsert(&root, params)
            }
            "wiki.query" => {
                let root = workspace::memory_root(&self.workspace()?.path);
                let wg = self
                    .wiki
                    .as_ref()
                    .ok_or_else(|| KernelError::internal("图谱 Wiki 引擎尚未初始化"))?;
                wg.query(&root, params)
            }
            "eval.prediction" => {
                let catalog = self.catalog.clone();
                eval::prediction(self.workspace()?, &catalog, params)
            }
            "eval.paired_ci" => eval::paired_ci(params),
            "eval.wilson_ci" => eval::wilson_ci(params),
            "eval.mean_ci" => eval::mean_ci(params),
            "kernel.hash" => kernel_hash(params),
            other => Err(KernelError::method_not_found(other)),
        }
    }

    fn initialize(&mut self, params: &Value) -> Result<Value> {
        let contract_version = crate::require_str(params, "contract_version")?;
        if contract_version != CONTRACT_VERSION {
            return Err(KernelError::contract_mismatch(format!(
                "契约版本不匹配：客户端 {contract_version}，内核 {CONTRACT_VERSION}"
            ))
            .with_detail(json!({
                "client_contract_version": contract_version,
                "kernel_contract_version": CONTRACT_VERSION,
            })));
        }
        if let Some(resource_home) = params.get("resource_home").and_then(|v| v.as_str()) {
            self.resource_home = Some(resource_home.to_string());
            self.catalog = pit::SeriesCatalog::load(resource_home);
        }
        if let Some(data_home) = params.get("data_home").and_then(|v| v.as_str()) {
            self.data_home = Some(data_home.to_string());
        }
        if let Some(model_dir) = params.get("model_dir").and_then(|v| v.as_str()) {
            if !model_dir.is_empty() {
                self.model_dir = Some(model_dir.to_string());
            }
        }
        if let Some(old_uds) = self.uds_server.take() {
            old_uds.stop();
        }
        if let Some(workspace) = params.get("workspace").and_then(|v| v.as_str()) {
            if !workspace.is_empty() {
                let target = std::path::Path::new(workspace);
                let already_open = self
                    .workspace
                    .as_ref()
                    .map(|ws| crate::same_workspace_path(&ws.path, target))
                    .unwrap_or(false);
                if !already_open {
                    self.workspace = None;
                    self.workspace = Some(Workspace::open(target)?);
                }
            }
        }
        if let Some(ws) = &self.workspace {
            // 记忆目录必须与工作区一一对应：曾用 `parent()`，导致同目录下所有
            // 工作区共用一份 `memory.lance`（bench 的四个分片互相污染，
            // 消融结果无效）。改为 `<workspace>.memory/`。
            let root = workspace::memory_root(&ws.path);
            // 向量化：默认启用；`CBR_EMBEDDING=off` 或无模型时如实降级到 FTS。
            let embedder: Option<std::sync::Arc<dyn memory::Embedder>> =
                if std::env::var("CBR_EMBEDDING")
                    .map(|v| v == "off")
                    .unwrap_or(false)
                {
                    self.embedding_error =
                        Some("已通过 CBR_EMBEDDING=off 关闭本地向量化".to_string());
                    None
                } else {
                    let model_dir = self
                        .model_dir
                        .clone()
                        .or_else(|| std::env::var("CBR_MODEL_DIR").ok())
                        .map(std::path::PathBuf::from)
                        .unwrap_or_else(|| root.join("models"));
                    match embedder::LocalEmbedder::new(&model_dir) {
                        Ok(local) => Some(std::sync::Arc::new(local)),
                        Err(reason) => {
                            self.embedding_error = Some(reason);
                            None
                        }
                    }
                };
            self.memory = Some(memory::Memory::open(&root, embedder)?);
            self.wiki = Some(wiki::WikiGraph::open(&root)?);
            if !std::env::var("CBR_EMBEDDING")
                .map(|v| v == "off")
                .unwrap_or(false)
            {
                let model_dir = self
                    .model_dir
                    .clone()
                    .or_else(|| std::env::var("CBR_MODEL_DIR").ok())
                    .map(std::path::PathBuf::from)
                    .unwrap_or_else(|| root.join("models"));
                if model_dir
                    .join("bge-reranker-v2-m3")
                    .join("manifest.json")
                    .exists()
                {
                    self.reranker = embedder::LocalReranker::new(&model_dir).ok();
                }
            }

            let ocr_dir = self
                .model_dir
                .clone()
                .or_else(|| std::env::var("CBR_MODEL_DIR").ok())
                .map(|p| std::path::PathBuf::from(p).join("ocr"))
                .unwrap_or_else(|| {
                    ws.path
                        .parent()
                        .unwrap_or(std::path::Path::new("."))
                        .join("models")
                        .join("ocr")
                });
            self.ocr_engine = Some(std::sync::Arc::new(ocr::OcrEngine::load(&ocr_dir)));
        }

        let mut uds_path_out: Option<String> = None;
        let auth_token = params
            .get("ipc_auth_token")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let enable_uds = params
            .get("enable_uds")
            .and_then(|v| v.as_bool())
            .unwrap_or(!auth_token.is_empty());
        if enable_uds && !auth_token.is_empty() {
            if let (Some(ws), Some(dh)) = (&self.workspace, &self.data_home) {
                let explicit_path = params
                    .get("rust_uds_path")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                    .map(std::path::PathBuf::from);
                let sock_path = explicit_path
                    .unwrap_or_else(|| uds::default_uds_path(std::path::Path::new(dh), &ws.path));
                let doc_ctx = self.doc_context()?;
                match uds::UdsServer::start(
                    sock_path,
                    auth_token.to_string(),
                    CONTRACT_VERSION,
                    doc_ctx,
                ) {
                    Ok(srv) => {
                        uds_path_out = Some(srv.path().display().to_string());
                        self.uds_server = Some(srv);
                    }
                    Err(e) => {
                        self.log(
                            "warn",
                            "UDS 启动失败，回退仅 stdio 模式",
                            json!({"error": e.message}),
                        );
                    }
                }
            }
        }

        self.initialized = true;
        self.log(
            "info",
            "initialize 完成",
            json!({"contract_version": contract_version, "uds_enabled": uds_path_out.is_some()}),
        );
        Ok(json!({
            "sidecar": "kernel",
            "version": VERSION,
            "contract_version": CONTRACT_VERSION,
            "schema_version": workspace::SCHEMA_VERSION,
            "capabilities": CAPABILITIES,
            "uds_enabled": uds_path_out.is_some(),
            "rust_uds_path": uds_path_out,
        }))
    }

    fn doc_context(&mut self) -> Result<doc_ingest::DocContext> {
        let data_home = self.data_home.clone().unwrap_or_else(|| {
            self.workspace
                .as_ref()
                .and_then(|w| w.path.parent().map(|p| p.display().to_string()))
                .unwrap_or_else(|| ".".to_string())
        });
        let catalog = self.catalog.clone();
        let ocr = self
            .ocr_engine
            .clone()
            .unwrap_or_else(|| std::sync::Arc::new(ocr::OcrEngine::unavailable("未初始化 OCR")));
        let ws = self.workspace()?;
        Ok(doc_ingest::DocContext::from_workspace(
            ws,
            std::path::Path::new(&data_home),
            catalog,
            ocr,
        ))
    }

    fn db_query(&mut self, params: &Value) -> Result<Value> {
        let view = crate::require_str(params, "view")?;
        let as_of = crate::require_str(params, "as_of")?;
        let limit = params
            .get("limit")
            .and_then(|v| v.as_i64())
            .unwrap_or(1000)
            .max(1) as usize;
        let filters = params.get("filters");
        let descending = params
            .get("order")
            .and_then(|v| v.as_str())
            .map(|v| v == "desc")
            .unwrap_or(false);
        db::query_ordered(self.workspace()?, view, filters, as_of, limit, descending)
    }

    fn db_write(&mut self, params: &Value) -> Result<Value> {
        let table = crate::require_str(params, "table")?;
        let idempotency_key = crate::require_str(params, "idempotency_key")?;
        let rows = params
            .get("rows")
            .and_then(|v| v.as_array())
            .cloned()
            .ok_or_else(|| KernelError::invalid_params("缺少 rows"))?;
        db::write(self.workspace()?, table, &rows, idempotency_key)
    }

    fn pit_ingest(&mut self, params: &Value) -> Result<Value> {
        let source = crate::require_str(params, "source")?;
        let path = crate::require_str(params, "path")?;
        let idempotency_key = crate::require_str(params, "idempotency_key")?;
        let declared = params.get("declared");
        let catalog = self.catalog.clone();
        ingest::ingest(
            self.workspace()?,
            &catalog,
            source,
            path,
            declared,
            idempotency_key,
        )
    }

    fn kb_index(&mut self, params: &Value) -> Result<Value> {
        let corpus_dir = crate::require_str(params, "corpus_dir")?;
        let force = params
            .get("force")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        kb::index(self.workspace()?, corpus_dir, force)
    }

    fn kb_search(&mut self, params: &Value) -> Result<Value> {
        let query = crate::require_str(params, "query")?;
        let top_k = params
            .get("top_k")
            .and_then(|v| v.as_i64())
            .unwrap_or(5)
            .clamp(1, 50) as usize;
        let filters = params.get("filters");
        // 时点必须显式传入：允许顶层 `as_of` 或 `filters.as_of`，但绝不默认「当前/未来」。
        // 缺省会让历史回放会话静默读到未来数据（PIT 泄漏），因此直接报 E_INVALID_PARAMS。
        let as_of = params
            .get("as_of")
            .and_then(|v| v.as_str())
            .or_else(|| {
                filters
                    .and_then(|f| f.get("as_of"))
                    .and_then(|v| v.as_str())
            })
            .ok_or_else(|| {
                KernelError::invalid_params(
                    "kb.search 缺少 as_of：PIT 时点必须由调用方显式传入（顶层 as_of 或 filters.as_of）",
                )
            })?;
        let hits = kb::search(self.workspace()?, query, as_of, top_k, filters)?;
        Ok(json!({
            "hits": hits.into_iter().map(|hit| tools::kb_search::to_kb_hit(&hit)).collect::<Vec<_>>()
        }))
    }

    /// 序列目录模糊匹配：供 ACI 的 `E_NOT_FOUND.suggestions` 使用，
    /// 让模型不再盲猜长 series_id。按归一化编辑距离排序取前 N 个。
    fn series_suggest(&mut self, params: &Value) -> Result<Value> {
        let q = crate::require_str(params, "q")?.trim();
        if q.is_empty() {
            return Err(KernelError::invalid_params("series.suggest 的 q 不能为空"));
        }
        let limit = params
            .get("limit")
            .and_then(|v| v.as_i64())
            .unwrap_or(3)
            .clamp(1, 10) as usize;
        let rows = db::query_ordered(
            self.workspace()?,
            "series_catalog",
            None,
            "9999-12-31",
            100_000,
            false,
        )?;
        let columns = rows
            .get("columns")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let data = rows
            .get("rows")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        let idx = |name: &str| columns.iter().position(|c| c.as_str() == Some(name));

        let needle = crate::normalize_for_match(q);
        let mut scored: Vec<(f64, String, String)> = Vec::new();
        for row in data {
            let Some(cells) = row.as_array() else {
                continue;
            };
            let id = idx("series_id")
                .and_then(|i| cells.get(i))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if id.is_empty() {
                continue;
            }
            let name = idx("name")
                .and_then(|i| cells.get(i))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let haystack = crate::normalize_for_match(&format!("{id} {name}"));
            let score = crate::similarity(&needle, &haystack);
            if score > 0.0 {
                scored.push((score, id.to_string(), name.to_string()));
            }
        }
        scored.sort_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
        scored.truncate(limit);
        Ok(json!({
            "suggestions": scored.into_iter().map(|(score, series_id, name)| json!({
                "series_id": series_id,
                "name": name,
                "score": (score * 1000.0).round() / 1000.0,
            })).collect::<Vec<_>>()
        }))
    }
}
