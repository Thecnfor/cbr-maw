//! 冷热分层 CAS 归档仓（crawler-architecture.md §6.2）。
//!
//! 路径规则：`<data_home>/archive/cas/ab/cd/<sha256>.{raw,doc}.zst`
//! 月度清单：`<data_home>/archive/cas/manifests/YYYY-MM.jsonl`

use crate::canon::sha256_bytes;
use crate::error::{KernelError, Result};
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

pub fn cas_root(data_home: &Path) -> PathBuf {
    data_home.join("archive").join("cas")
}

pub fn blob_path(data_home: &Path, sha256: &str, kind: &str) -> PathBuf {
    let clean: String = sha256
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .collect::<String>()
        .to_lowercase();
    let ab = clean.get(0..2).unwrap_or("00");
    let cd = clean.get(2..4).unwrap_or("00");
    cas_root(data_home)
        .join(ab)
        .join(cd)
        .join(format!("{clean}.{kind}.zst"))
}

/// 原子压缩写入 CAS 对象（`.tmp` → rename），幂等跳过已存在对象。
pub fn store_zst(data_home: &Path, sha256: &str, kind: &str, raw: &[u8]) -> Result<PathBuf> {
    let dest = blob_path(data_home, sha256, kind);
    if dest.exists() {
        return Ok(dest);
    }
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| KernelError::internal(e.to_string()))?;
    }
    let compressed = zstd::stream::encode_all(raw, 3)
        .map_err(|e| KernelError::internal(format!("zstd 压缩失败: {e}")))?;
    let tmp = dest.with_extension("zst.tmp");
    fs::write(&tmp, &compressed).map_err(|e| KernelError::internal(e.to_string()))?;
    fs::rename(&tmp, &dest).map_err(|e| KernelError::internal(e.to_string()))?;
    Ok(dest)
}

/// 读取并解压 CAS 对象。
pub fn load_zst(data_home: &Path, sha256: &str, kind: &str) -> Result<Vec<u8>> {
    let path = blob_path(data_home, sha256, kind);
    let compressed = fs::read(&path)
        .map_err(|e| KernelError::data_missing(format!("读取 CAS 归档失败 {}: {e}", path.display())))?;
    zstd::stream::decode_all(compressed.as_slice())
        .map_err(|e| KernelError::internal(format!("zstd 解压失败: {e}")))
}

/// 追加写入月度清单 `manifests/YYYY-MM.jsonl`。
pub fn append_manifest(
    data_home: &Path,
    doc_id: &str,
    raw_sha256: &str,
    doc_sha256: &str,
    retention_tier: &str,
) -> Result<()> {
    let month = chrono::Utc::now().format("%Y-%m").to_string();
    let dir = cas_root(data_home).join("manifests");
    fs::create_dir_all(&dir).map_err(|e| KernelError::internal(e.to_string()))?;
    let path = dir.join(format!("{month}.jsonl"));
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| KernelError::internal(e.to_string()))?;
    let line = json!({
        "ts": chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string(),
        "doc_id": doc_id,
        "raw_sha256": raw_sha256,
        "doc_sha256": doc_sha256,
        "retention_tier": retention_tier,
    });
    writeln!(file, "{line}").map_err(|e| KernelError::internal(e.to_string()))?;
    Ok(())
}

/// 抽检/全量校验 CAS 归档完整性：解压 `.raw.zst` 并比对文件名 SHA-256。
pub fn verify_all(data_home: &Path) -> Result<(usize, Vec<String>)> {
    let root = cas_root(data_home);
    if !root.exists() {
        return Ok((0, Vec::new()));
    }
    let mut verified = 0usize;
    let mut corrupted = Vec::new();
    let mut stack = vec![root];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                if p.file_name().and_then(|s| s.to_str()) != Some("manifests") {
                    stack.push(p);
                }
                continue;
            }
            let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
                continue;
            };
            if !name.ends_with(".raw.zst") {
                continue;
            }
            let expected_hash = name.trim_end_matches(".raw.zst");
            let ok = fs::read(&p)
                .ok()
                .and_then(|b| zstd::stream::decode_all(b.as_slice()).ok())
                .map(|raw| sha256_bytes(&raw) == expected_hash)
                .unwrap_or(false);
            if ok {
                verified += 1;
            } else {
                corrupted.push(p.display().to_string());
            }
        }
    }
    Ok((verified, corrupted))
}

pub fn cas_stats_json(data_home: &Path) -> Value {
    let (verified, corrupted) = verify_all(data_home).unwrap_or((0, Vec::new()));
    json!({
        "cas_root": cas_root(data_home).display().to_string(),
        "verified_raw_blobs": verified,
        "corrupted_blobs": corrupted,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cas_roundtrip_and_verify() {
        let tmp = tempfile::tempdir().unwrap();
        let raw = b"hello cbr-maw cas zstd archive";
        let sum = sha256_bytes(raw);
        let p = store_zst(tmp.path(), &sum, "raw", raw).unwrap();
        assert!(p.exists());
        let decoded = load_zst(tmp.path(), &sum, "raw").unwrap();
        assert_eq!(decoded, raw);
        let (ok, bad) = verify_all(tmp.path()).unwrap();
        assert_eq!(ok, 1);
        assert!(bad.is_empty());
    }
}
