//! CBR-MAW 内核 sidecar：NDJSON over stdio 的 JSON-RPC 2.0 服务。
//!
//! 契约：`contracts/README.md`。stdout 只出协议消息，日志一律写 stderr（JSONL）。

pub mod canon;
pub mod cas;
pub mod cfsi;
pub mod db;
pub mod doc_ingest;
pub mod embedder;
pub mod error;
pub mod eval;
pub mod features;
pub mod horizons;
pub mod ingest;
pub mod kb;
pub mod mediatone;
pub mod memory;
pub mod numeric;
pub mod ocr;
pub mod pit;
pub mod reflection;
mod rpc_core;
mod rpc_eval;
pub mod signal;
pub mod tools;
pub mod uds;
pub mod wiki;
pub mod workspace;

use error::{ErrorKind, KernelError, Result};
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use workspace::Workspace;

/// 内核版本（随 Cargo.toml）。
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
/// 支持的契约版本（`contracts/VERSION`）。
pub const CONTRACT_VERSION: &str = "2.0.0";

/// 本内核实现的方法（`initialize.result.capabilities`）。
pub const CAPABILITIES: &[&str] = &[
    "initialize",
    "shutdown",
    "ping",
    "db.query",
    "db.write",
    "pit.ingest",
    "crawl.watermarks",
    "doc.ingest",
    "doc.read",
    "doc.ocr_apply",
    "ocr.status",
    "mediatone.compute",
    "archive.compact",
    "kb.index",
    "kb.search",
    "series.suggest",
    "workspace.info",
    "workspace.migrate",
    "features.build",
    "signal.compute",
    "cfsi.compute",
    "tools.invoke",
    "kernel.hash",
    "contract.capabilities",
    "tools.describe",
    "reflection.shallow",
    "reflection.deep",
    "memory.upsert",
    "memory.search",
    "memory.stats",
    "wiki.upsert",
    "wiki.query",
    "eval.prediction",
    "eval.paired_ci",
];

/// 运行期上下文。
pub struct Kernel {
    pub(crate) workspace: Option<Workspace>,
    pub(crate) data_home: Option<String>,
    pub(crate) resource_home: Option<String>,
    pub(crate) catalog: pit::SeriesCatalog,
    pub(crate) memory: Option<memory::Memory>,
    pub(crate) reranker: Option<embedder::LocalReranker>,
    pub(crate) wiki: Option<wiki::WikiGraph>,
    pub(crate) embedding_error: Option<String>,
    pub(crate) ocr_engine: Option<std::sync::Arc<ocr::OcrEngine>>,
    pub(crate) uds_server: Option<uds::UdsServer>,
    /// 模型目录覆盖（`--model-dir`，缺省 `<workspace>/models`）。
    pub(crate) model_dir: Option<String>,
    pub(crate) initialized: bool,
    pub(crate) shutdown_requested: bool,
    pub(crate) log_level: String,
}

impl Default for Kernel {
    fn default() -> Self {
        Self {
            workspace: None,
            data_home: None,
            resource_home: None,
            catalog: pit::SeriesCatalog::builtin(),
            memory: None,
            reranker: None,
            wiki: None,
            embedding_error: None,
            ocr_engine: None,
            uds_server: None,
            model_dir: None,
            initialized: false,
            shutdown_requested: false,
            log_level: "info".to_string(),
        }
    }
}

impl Kernel {
    pub fn new() -> Self {
        Self::default()
    }

    /// 从命令行参数构造（`--workspace` / `--data-home` / `--resource-home` / `--log-level`）。
    pub fn from_args<I: Iterator<Item = String>>(args: I) -> Result<Self> {
        let mut kernel = Self::default();
        let mut pending: Option<String> = None;
        for arg in args {
            if let Some(flag) = pending.take() {
                kernel.apply_flag(&flag, &arg)?;
                continue;
            }
            if let Some(flag) = arg.strip_prefix("--") {
                match flag.split_once('=') {
                    Some((name, value)) => kernel.apply_flag(name, value)?,
                    None => pending = Some(flag.to_string()),
                }
            }
        }
        if let Some(flag) = pending {
            return Err(KernelError::invalid_params(format!(
                "参数 --{flag} 缺少取值"
            )));
        }
        Ok(kernel)
    }

    fn apply_flag(&mut self, flag: &str, value: &str) -> Result<()> {
        match flag {
            "workspace" => {
                self.workspace = Some(Workspace::open(std::path::Path::new(value))?);
            }
            "data-home" => self.data_home = Some(value.to_string()),
            "resource-home" => {
                self.resource_home = Some(value.to_string());
                self.catalog = pit::SeriesCatalog::load(value);
            }
            "model-dir" => self.model_dir = Some(value.to_string()),
            "log-level" => self.log_level = value.to_string(),
            other => {
                return Err(KernelError::invalid_params(format!(
                    "未知启动参数 --{other}"
                )));
            }
        }
        Ok(())
    }

    pub(crate) fn log(&self, level: &str, msg: &str, extra: Value) {
        let mut payload = json!({
            "ts": chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.6fZ").to_string(),
            "level": level,
            "sidecar": "kernel",
            "msg": msg,
        });
        if let (Value::Object(map), Value::Object(extra)) = (&mut payload, extra) {
            for (k, v) in extra {
                map.insert(k, v);
            }
        }
        eprintln!("{payload}");
    }

    pub fn workspace(&mut self) -> Result<&Workspace> {
        self.workspace.as_ref().ok_or_else(|| {
            KernelError::not_initialized("工作区未打开：请先调用 initialize 或带 --workspace 启动")
        })
    }

    /// 处理一行输入，返回待输出的响应（`None` 表示通知，无响应）。
    pub fn handle_line(&mut self, line: &str) -> Option<Value> {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return None;
        }
        let request: Value = match serde_json::from_str(trimmed) {
            Ok(value) => value,
            Err(err) => {
                return Some(error_response(
                    Value::Null,
                    &KernelError::new(ErrorKind::Parse, format!("行不是合法 JSON: {err}")),
                ))
            }
        };
        let id = request.get("id").cloned();
        let method = request
            .get("method")
            .and_then(|m| m.as_str())
            .map(str::to_string);
        let is_notification = id.is_none();

        let Some(method) = method else {
            return Some(error_response(
                id.unwrap_or(Value::Null),
                &KernelError::new(ErrorKind::InvalidRequest, "请求缺少 method"),
            ));
        };

        if !self.initialized
            && !matches!(
                method.as_str(),
                "initialize" | "ping" | "shutdown" | "contract.capabilities"
            )
        {
            let err = KernelError::not_initialized(format!("{method} 需在 initialize 之后调用"));
            return if is_notification {
                None
            } else {
                Some(error_response(id.unwrap_or(Value::Null), &err))
            };
        }

        let params = request.get("params").cloned().unwrap_or(Value::Null);
        let outcome = self.dispatch(&method, &params);
        if is_notification {
            return None;
        }
        let id = id.unwrap_or(Value::Null);
        Some(match outcome {
            Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
            Err(err) => error_response(id, &err),
        })
    }
}

fn error_response(id: Value, err: &KernelError) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "error": err.to_error_object()})
}

/// 归一化：小写、去空白与常见分隔符，让 `csi 300` 与 `csi300` 可比。
pub(crate) fn normalize_for_match(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric())
        .flat_map(|c| c.to_lowercase())
        .collect()
}

/// 归一化 Levenshtein 相似度：1 - 距离 / 最长长度，落在 [0, 1]。
pub(crate) fn similarity(a: &str, b: &str) -> f64 {
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    // 双向子串命中直接给高分，避免长名称稀释短查询。
    if b.contains(a) {
        return 1.0;
    }
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=bc.len()).collect();
    let mut cur = vec![0usize; bc.len() + 1];
    for (i, ca) in ac.iter().enumerate() {
        cur[0] = i + 1;
        for (j, cb) in bc.iter().enumerate() {
            let cost = if ca == cb { 0 } else { 1 };
            cur[j + 1] = (prev[j] + cost).min(prev[j + 1] + 1).min(cur[j] + 1);
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    let dist = prev[bc.len()] as f64;
    let max_len = ac.len().max(bc.len()) as f64;
    (1.0 - dist / max_len).max(0.0)
}

pub(crate) fn require_str<'a>(params: &'a Value, key: &str) -> Result<&'a str> {
    params.get(key).and_then(|v| v.as_str()).ok_or_else(|| {
        KernelError::invalid_params(format!("缺少必填参数 {key}")).with_detail(json!({
            "reason": format!("缺少必填参数 {key}"),
            "field": key,
        }))
    })
}

pub(crate) fn require_i64(params: &Value, key: &str) -> Result<i64> {
    params.get(key).and_then(|v| v.as_i64()).ok_or_else(|| {
        KernelError::invalid_params(format!("缺少必填参数 {key}")).with_detail(json!({
            "reason": format!("缺少必填参数 {key}"),
            "field": key,
        }))
    })
}

pub(crate) fn same_workspace_path(a: &std::path::Path, b: &std::path::Path) -> bool {
    if a == b {
        return true;
    }
    match (a.canonicalize(), b.canonicalize()) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => {
            #[cfg(windows)]
            {
                a.to_string_lossy()
                    .replace('/', "\\")
                    .eq_ignore_ascii_case(&b.to_string_lossy().replace('/', "\\"))
            }
            #[cfg(not(windows))]
            {
                false
            }
        }
    }
}

/// 主循环：逐行读 stdin，响应写 stdout。
pub fn serve<R: BufRead, W: Write>(
    kernel: &mut Kernel,
    mut input: R,
    mut output: W,
) -> std::io::Result<()> {
    let mut line = String::new();
    loop {
        line.clear();
        let read = input.read_line(&mut line)?;
        if read == 0 {
            break;
        }
        if let Some(response) = kernel.handle_line(&line) {
            let encoded = serde_json::to_string(&response).unwrap_or_else(|_| "{}".to_string());
            writeln!(output, "{encoded}")?;
            output.flush()?;
        }
        if kernel.shutdown_requested() {
            break;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(kernel: &mut Kernel, line: &str) -> Value {
        kernel.handle_line(line).expect("request expects response")
    }

    fn init_request(id: &str) -> String {
        json!({
            "jsonrpc": "2.0", "id": id, "method": "initialize",
            "params": {
                "contract_version": "2.0.0", "client_version": "0.1.0",
                "workspace": "", "data_home": "/tmp", "resource_home": "/tmp"
            }
        })
        .to_string()
    }

    #[test]
    fn parse_error_on_garbage_line() {
        let mut kernel = Kernel::new();
        let response = run(&mut kernel, "not json");
        assert_eq!(response["error"]["data"]["kind"], "E_PARSE");
        assert_eq!(response["error"]["code"], -32700);
    }

    #[test]
    fn business_method_before_initialize_is_rejected() {
        let mut kernel = Kernel::new();
        let response = run(
            &mut kernel,
            &json!({"jsonrpc":"2.0","id":"2","method":"workspace.info","params":{}}).to_string(),
        );
        assert_eq!(response["error"]["data"]["kind"], "E_NOT_INITIALIZED");
        assert_eq!(response["error"]["code"], -32008);
    }

    #[test]
    fn initialize_reports_capabilities() {
        let mut kernel = Kernel::new();
        let response = run(&mut kernel, &init_request("1"));
        assert_eq!(response["result"]["sidecar"], "kernel");
        assert_eq!(response["result"]["contract_version"], "2.0.0");
        assert_eq!(
            response["result"]["schema_version"],
            workspace::SCHEMA_VERSION
        );
        let caps = response["result"]["capabilities"].as_array().unwrap();
        assert!(caps.iter().any(|c| c == "tools.invoke"));
        assert!(caps.iter().any(|c| c == "cfsi.compute"));
    }

    #[test]
    fn contract_version_mismatch_fails_explicitly() {
        let mut kernel = Kernel::new();
        let request = json!({
            "jsonrpc": "2.0", "id": "1", "method": "initialize",
            "params": {"contract_version": "9.9.9", "client_version": "0.1.0",
                       "workspace": "", "data_home": "/tmp", "resource_home": "/tmp"}
        });
        let response = run(&mut kernel, &request.to_string());
        assert_eq!(response["error"]["data"]["kind"], "E_CONTRACT_MISMATCH");
        assert_eq!(response["error"]["code"], -32005);
    }

    #[test]
    fn unknown_method_is_method_not_found() {
        let mut kernel = Kernel::new();
        run(&mut kernel, &init_request("1"));
        let response = run(
            &mut kernel,
            &json!({"jsonrpc":"2.0","id":"2","method":"nope","params":{}}).to_string(),
        );
        assert_eq!(response["error"]["code"], -32601);
    }

    #[test]
    fn kernel_hash_matches_golden_vector() {
        let raw = std::fs::read_to_string(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../contracts/golden-vectors/hash_vectors.json"
        ))
        .unwrap();
        let doc: Value = serde_json::from_str(&raw).unwrap();
        let vector = &doc["vectors"][0];
        let request = json!({
            "jsonrpc": "2.0", "id": "41", "method": "kernel.hash",
            "params": {
                "payload": {"tool": vector["tool"], "version": vector["version"],
                            "as_of": vector["as_of"], "params": vector["params"]},
                "kind": "inputs_hash"
            }
        });
        let mut kernel = Kernel::new();
        run(&mut kernel, &init_request("1"));
        let response = run(&mut kernel, &request.to_string());
        assert_eq!(response["result"]["hash"], vector["inputs_hash"]);
    }

    #[test]
    fn kb_search_without_as_of_fails_explicitly() {
        // PIT 红线：缺省 as_of 会让历史会话读到未来数据，必须显式失败。
        let mut kernel = Kernel::new();
        run(&mut kernel, &init_request("1"));
        let response = run(
            &mut kernel,
            &json!({"jsonrpc":"2.0","id":"2","method":"kb.search",
                    "params":{"query":"汇率"}})
            .to_string(),
        );
        assert_eq!(response["error"]["data"]["kind"], "E_INVALID_PARAMS");
        assert_eq!(response["error"]["code"], -32602);
    }

    #[test]
    fn tools_invoke_without_as_of_fails_explicitly() {
        let mut kernel = Kernel::new();
        run(&mut kernel, &init_request("1"));
        let response = run(
            &mut kernel,
            &json!({"jsonrpc":"2.0","id":"2","method":"tools.invoke",
                    "params":{"tool":"risk_measure","params":{}}})
            .to_string(),
        );
        assert_eq!(response["error"]["data"]["kind"], "E_INVALID_PARAMS");
        assert_eq!(response["error"]["code"], -32602);
    }

    #[test]
    fn similarity_ranks_substring_hits_highest() {
        assert_eq!(similarity("csi300", "marketcnequitycsi300"), 1.0);
        assert!(similarity("csi300", "csi500") > 0.4);
        assert_eq!(similarity("", "x"), 0.0);
        assert_eq!(normalize_for_match("CSI 300 / A-Share"), "csi300ashare");
    }

    #[test]
    fn shutdown_sets_flag() {
        let mut kernel = Kernel::new();
        run(&mut kernel, &init_request("1"));
        let response = run(
            &mut kernel,
            &json!({"jsonrpc":"2.0","id":"2","method":"shutdown","params":{}}).to_string(),
        );
        assert_eq!(response["result"]["stopped"], true);
        assert!(kernel.shutdown_requested());
    }
}
