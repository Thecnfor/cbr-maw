//! 本地 AF_UNIX UDS 服务端与首帧 `internal.auth` 鉴权（crawler-architecture.md §5.5.1）。
//!
//! 跨平台兼容：使用 `socket2` 的 `Domain::UNIX` + `SockAddr::unix`，同时支持
//! Linux/macOS 与 Windows 10/11 原生 `AF_UNIX`。

use crate::canon::sha256_text;
use crate::doc_ingest::{self, DocContext};
use crate::error::{ErrorKind, KernelError, Result};
use crate::workspace::SCHEMA_VERSION;
use serde_json::{json, Value};
use socket2::{Domain, SockAddr, Socket, Type};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;

/// 根据工作区路径计算 UDS 套接字路径：`<data_home>/run/kernel-<hash8>.sock`。
pub fn default_uds_path(data_home: &Path, workspace_path: &Path) -> PathBuf {
    let hash = sha256_text(&workspace_path.to_string_lossy());
    let short = &hash[..8.min(hash.len())];
    data_home.join("run").join(format!("kernel-{short}.sock"))
}

pub struct UdsServer {
    sock_path: PathBuf,
    stop: Arc<AtomicBool>,
}

impl UdsServer {
    pub fn start(
        sock_path: PathBuf,
        auth_token: String,
        contract_version: &'static str,
        doc_ctx: DocContext,
    ) -> Result<Self> {
        if let Some(parent) = sock_path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| KernelError::internal(e.to_string()))?;
        }
        if sock_path.exists() {
            let _ = std::fs::remove_file(&sock_path);
        }

        let listener = Socket::new(Domain::UNIX, Type::STREAM, None)
            .map_err(|e| KernelError::internal(format!("创建 UDS socket 失败: {e}")))?;
        let addr = SockAddr::unix(&sock_path)
            .map_err(|e| KernelError::internal(format!("构造 UDS 地址失败: {e}")))?;
        listener
            .bind(&addr)
            .map_err(|e| KernelError::internal(format!("绑定 UDS {} 失败: {e}", sock_path.display())))?;
        listener
            .listen(64)
            .map_err(|e| KernelError::internal(format!("监听 UDS 失败: {e}")))?;

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&sock_path, std::fs::Permissions::from_mode(0o600));
        }

        let stop = Arc::new(AtomicBool::new(false));
        let stop_flag = Arc::clone(&stop);
        let token = Arc::new(auth_token);

        thread::Builder::new()
            .name("cbr-core-uds-accept".to_string())
            .spawn(move || {
                while !stop_flag.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((stream, _)) => {
                            let ctx = doc_ctx.clone();
                            let tok = Arc::clone(&token);
                            let sf = Arc::clone(&stop_flag);
                            thread::spawn(move || handle_client(stream, &tok, contract_version, &ctx, &sf));
                        }
                        Err(_) => {
                            if stop_flag.load(Ordering::Relaxed) {
                                break;
                            }
                            thread::sleep(std::time::Duration::from_millis(50));
                        }
                    }
                }
            })
            .map_err(|e| KernelError::internal(format!("启动 UDS 监听线程失败: {e}")))?;

        Ok(Self { sock_path, stop })
    }

    pub fn path(&self) -> &Path {
        &self.sock_path
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Relaxed);
        // 发一个唤醒连接退出 accept 阻塞
        if let Ok(sock) = Socket::new(Domain::UNIX, Type::STREAM, None) {
            if let Ok(addr) = SockAddr::unix(&self.sock_path) {
                let _ = sock.connect(&addr);
            }
        }
        let _ = std::fs::remove_file(&self.sock_path);
    }
}

impl Drop for UdsServer {
    fn drop(&mut self) {
        self.stop();
    }
}

fn handle_client(
    mut stream: Socket,
    expected_token: &str,
    contract_version: &str,
    ctx: &DocContext,
    stop: &AtomicBool,
) {
    let Ok(read_handle) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(read_handle);
    let mut authenticated = false;
    let mut line = String::new();

    while !stop.load(Ordering::Relaxed) {
        line.clear();
        let Ok(n) = reader.read_line(&mut line) else {
            break;
        };
        if n == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let resp = err_json(
                    Value::Null,
                    &KernelError::new(ErrorKind::Parse, format!("行不是合法 JSON: {e}")),
                );
                let _ = writeln!(stream, "{resp}");
                continue;
            }
        };
        let id = req.get("id").cloned().unwrap_or(Value::Null);
        let Some(method) = req.get("method").and_then(|v| v.as_str()) else {
            let resp = err_json(id, &KernelError::new(ErrorKind::InvalidRequest, "缺少 method"));
            let _ = writeln!(stream, "{resp}");
            continue;
        };
        let params = req.get("params").cloned().unwrap_or(Value::Null);

        if !authenticated {
            if method != "internal.auth" {
                let resp = err_json(
                    id,
                    &KernelError::not_initialized("UDS 首帧必须先完成 internal.auth 鉴权"),
                );
                let _ = writeln!(stream, "{resp}");
                break;
            }
            match handle_auth(&params, expected_token, contract_version) {
                Ok(res) => {
                    authenticated = true;
                    let resp = json!({"jsonrpc": "2.0", "id": id, "result": res});
                    let _ = writeln!(stream, "{resp}");
                }
                Err(err) => {
                    let resp = err_json(id, &err);
                    let _ = writeln!(stream, "{resp}");
                    break;
                }
            }
            continue;
        }

        let outcome = match method {
            "ping" => Ok(json!({
                "pong": true,
                "server_time": chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.6fZ").to_string(),
            })),
            "crawl.watermarks" => doc_ingest::crawl_watermarks(ctx, &params),
            "doc.ingest" => doc_ingest::doc_ingest(ctx, &params),
            "doc.read" => doc_ingest::doc_read(ctx, &params),
            "archive.compact" => doc_ingest::archive_compact(ctx, &params),
            other => Err(KernelError::method_not_found(other)),
        };
        let resp = match outcome {
            Ok(result) => json!({"jsonrpc": "2.0", "id": id, "result": result}),
            Err(err) => err_json(id, &err),
        };
        if writeln!(stream, "{resp}").is_err() {
            break;
        }
    }
}

fn handle_auth(params: &Value, expected_token: &str, contract_version: &str) -> Result<Value> {
    let cv = params
        .get("contract_version")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if cv != contract_version {
        return Err(KernelError::contract_mismatch(format!(
            "UDS 契约版本不匹配：期望 {contract_version}，实际 {cv}"
        )));
    }
    let tok = params
        .get("ipc_auth_token")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if expected_token.is_empty() || tok != expected_token {
        return Err(KernelError::not_initialized("UDS internal.auth 鉴权令牌无效"));
    }
    Ok(json!({
        "authenticated": true,
        "sidecar": "kernel",
        "schema_version": SCHEMA_VERSION,
    }))
}

fn err_json(id: Value, err: &KernelError) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": err.kind.code(),
            "message": err.message,
            "data": {
                "kind": err.kind.kind(),
                "retryable": err.kind.retryable(),
                "detail": err.detail,
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ocr::OcrEngine;
    use crate::pit::SeriesCatalog;
    use crate::workspace::Workspace;

    #[test]
    fn uds_enforces_internal_auth_before_business_methods() {
        let tmp = tempfile::tempdir().unwrap();
        let db_path = tmp.path().join("uds.duckdb");
        let ws = Workspace::open(&db_path).unwrap();
        let ctx = DocContext::from_workspace(
            &ws,
            tmp.path(),
            SeriesCatalog::builtin(),
            Arc::new(OcrEngine::unavailable("off")),
        );
        let sock_path = default_uds_path(tmp.path(), &db_path);
        let server = UdsServer::start(sock_path.clone(), "tok_secret_123".into(), "2.0.0", ctx).unwrap();

        // 1. 未鉴权直接发 crawl.watermarks 必须报 -32008 E_NOT_INITIALIZED
        let mut c1 = Socket::new(Domain::UNIX, Type::STREAM, None).unwrap();
        c1.connect(&SockAddr::unix(&sock_path).unwrap()).unwrap();
        writeln!(c1, r#"{{"jsonrpc":"2.0","id":"1","method":"crawl.watermarks","params":{{}}}}"#).unwrap();
        let mut r1 = BufReader::new(c1);
        let mut line1 = String::new();
        r1.read_line(&mut line1).unwrap();
        let v1: Value = serde_json::from_str(&line1).unwrap();
        assert_eq!(v1["error"]["code"], -32008);

        // 2. 鉴权后可正常调用 crawl.watermarks
        let mut c2 = Socket::new(Domain::UNIX, Type::STREAM, None).unwrap();
        c2.connect(&SockAddr::unix(&sock_path).unwrap()).unwrap();
        writeln!(c2, r#"{{"jsonrpc":"2.0","id":"a1","method":"internal.auth","params":{{"contract_version":"2.0.0","client":"collector","ipc_auth_token":"tok_secret_123"}}}}"#).unwrap();
        let mut r2 = BufReader::new(c2.try_clone().unwrap());
        let mut line2 = String::new();
        r2.read_line(&mut line2).unwrap();
        let v2: Value = serde_json::from_str(&line2).unwrap();
        assert_eq!(v2["result"]["authenticated"], true);

        writeln!(c2, r#"{{"jsonrpc":"2.0","id":"w1","method":"crawl.watermarks","params":{{"source_id":"safe"}}}}"#).unwrap();
        line2.clear();
        r2.read_line(&mut line2).unwrap();
        let v3: Value = serde_json::from_str(&line2).unwrap();
        assert!(v3["result"]["watermarks"].is_array());

        server.stop();
    }
}
