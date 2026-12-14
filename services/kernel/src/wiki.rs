//! 嵌入式图谱 Wiki 引擎：SurrealDB (`kv-surrealkv`) + CAS Markdown 正文。
//!
//! 职责边界：
//! - **图结构**：节点 `wiki_node` 与双向关系边 `wiki_edge`（`SUPPORTS` / `CONTRADICTS` / `CAUSES` / `MENTIONS` / `RELATES_TO`）；
//! - **正文外置**：Markdown 原文经 `cas::put_zstd` 写入 `.zst` 内容寻址存储，节点仅存 `markdown_cas_sha256`；
//! - **PIT 硬门禁**：`pit_strict = true` 时强制过滤 `max_source_as_of > as_of` 的节点，防止未来泄漏。

use std::path::Path;
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use surrealdb::engine::local::Db;
use surrealdb::types::SurrealValue;
use surrealdb::Surreal;
use surrealdb_core::kvs::Datastore;

use crate::canon::sha256_bytes;
use crate::cas;
use crate::error::{KernelError, Result};

const ALLOWED_RELATIONS: [&str; 5] = [
    "SUPPORTS",
    "CONTRADICTS",
    "CAUSES",
    "MENTIONS",
    "RELATES_TO",
];

#[derive(Debug, Clone, Serialize, Deserialize, SurrealValue)]
struct WikiNodeRecord {
    node_id: String,
    kind: String,
    title: String,
    markdown_cas_sha256: String,
    max_source_as_of: String,
    tags: Vec<String>,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, SurrealValue)]
struct WikiEdgeRecord {
    from_id: String,
    relation: String,
    target_id: String,
    updated_at: String,
}

pub struct WikiGraph {
    db: Surreal<Db>,
    datastore: Arc<Datastore>,
    rt: Mutex<tokio::runtime::Runtime>,
}

impl WikiGraph {
    /// 打开（或新建）位于 `<workspace_dir>/wiki.surrealkv` 的嵌入式图数据库。
    pub fn open(workspace_dir: &Path) -> Result<Self> {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| KernelError::internal(format!("创建 Wiki tokio 运行时失败: {e}")))?;

        let db_dir = workspace_dir.join("wiki.surrealkv");
        std::fs::create_dir_all(&db_dir)
            .map_err(|e| KernelError::internal(format!("创建 Wiki 目录失败: {e}")))?;

        let (db, datastore) = rt.block_on(async {
            let datastore = Datastore::builder()
                .without_maintenance_tasks()
                .build_with_path(&format!("surrealkv://{}", db_dir.display()))
                .await
                .map_err(|e| KernelError::internal(format!("打开 SurrealDB Wiki 失败: {e}")))?;
            let opened = async {
                datastore
                    .check_version()
                    .await
                    .map_err(|e| KernelError::internal(format!("打开 SurrealDB Wiki 失败: {e}")))?;
                datastore
                    .bootstrap()
                    .await
                    .map_err(|e| KernelError::internal(format!("打开 SurrealDB Wiki 失败: {e}")))?;
                datastore.start_maintenance_tasks();

                let db = Surreal::<Db>::unstable_from_datastore(Arc::clone(&datastore), None)
                    .await
                    .map_err(|e| KernelError::internal(format!("打开 SurrealDB Wiki 失败: {e}")))?;
                db.use_ns("cbr").use_db("wiki").await.map_err(|e| {
                    KernelError::internal(format!("切换 SurrealDB 命名空间失败: {e}"))
                })?;
                db.query(
                    "DEFINE TABLE IF NOT EXISTS wiki_node SCHEMALESS;
                     DEFINE INDEX IF NOT EXISTS idx_wiki_node_id ON wiki_node FIELDS node_id UNIQUE;
                     DEFINE TABLE IF NOT EXISTS wiki_edge SCHEMALESS;",
                )
                .await
                .map_err(|e| KernelError::internal(format!("初始化 Wiki Schema 失败: {e}")))?;
                Ok::<_, KernelError>(db)
            }
            .await;

            match opened {
                Ok(db) => Ok((db, datastore)),
                Err(e) => {
                    let _ = datastore.shutdown().await;
                    Err(e)
                }
            }
        })?;

        Ok(Self {
            db,
            datastore,
            rt: Mutex::new(rt),
        })
    }

    pub fn upsert(&self, workspace_dir: &Path, params: &Value) -> Result<Value> {
        let node_id = params
            .get("node_id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| KernelError::invalid_params("wiki.upsert 缺少必填字段 node_id"))?
            .trim()
            .to_string();
        let kind = params
            .get("kind")
            .and_then(|v| v.as_str())
            .unwrap_or("concept")
            .to_string();
        let title = params
            .get("title")
            .and_then(|v| v.as_str())
            .unwrap_or(&node_id)
            .to_string();
        let markdown = params
            .get("markdown")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let max_source_as_of = params
            .get("max_source_as_of")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let tags: Vec<String> = params
            .get("tags")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(str::to_string))
                    .collect()
            })
            .unwrap_or_default();

        let cas_sha = sha256_bytes(markdown.as_bytes());
        cas::store_zst(workspace_dir, &cas_sha, "wiki", markdown.as_bytes())?;
        let now = chrono::Utc::now().to_rfc3339();

        let edges: Vec<(String, String)> = params
            .get("edges")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|e| {
                        let rel = e
                            .get("relation")
                            .and_then(|r| r.as_str())
                            .unwrap_or("RELATES_TO")
                            .to_uppercase();
                        let rel = if ALLOWED_RELATIONS.contains(&rel.as_str()) {
                            rel
                        } else {
                            "RELATES_TO".to_string()
                        };
                        let tgt = e.get("target_id").and_then(|t| t.as_str())?.trim();
                        if tgt.is_empty() {
                            return None;
                        }
                        Some((rel, tgt.to_string()))
                    })
                    .collect()
            })
            .unwrap_or_default();

        let rec = WikiNodeRecord {
            node_id: node_id.clone(),
            kind,
            title,
            markdown_cas_sha256: cas_sha.clone(),
            max_source_as_of,
            tags,
            updated_at: now.clone(),
        };

        let rt = self
            .rt
            .lock()
            .map_err(|_| KernelError::internal("Wiki 运行时锁已损坏"))?;
        rt.block_on(async {
            self.db
                .query("DELETE wiki_node WHERE node_id = $node_id; CREATE wiki_node CONTENT $rec;")
                .bind(("node_id", node_id.clone()))
                .bind(("rec", rec))
                .await
                .map_err(|e| KernelError::internal(format!("写入 wiki_node 失败: {e}")))?;

            if !edges.is_empty() {
                self.db
                    .query("DELETE wiki_edge WHERE from_id = $from_id;")
                    .bind(("from_id", node_id.clone()))
                    .await
                    .map_err(|e| KernelError::internal(format!("清理旧 wiki_edge 失败: {e}")))?;

                for (rel, tgt) in &edges {
                    let edge = WikiEdgeRecord {
                        from_id: node_id.clone(),
                        relation: rel.clone(),
                        target_id: tgt.clone(),
                        updated_at: now.clone(),
                    };
                    self.db
                        .query("CREATE wiki_edge CONTENT $edge;")
                        .bind(("edge", edge))
                        .await
                        .map_err(|e| KernelError::internal(format!("写入 wiki_edge 失败: {e}")))?;
                }
            }
            Ok::<_, KernelError>(())
        })?;

        Ok(json!({
            "ok": true,
            "node_id": node_id,
            "markdown_cas_sha256": cas_sha,
            "edges_count": edges.len(),
        }))
    }

    pub fn query(&self, workspace_dir: &Path, params: &Value) -> Result<Value> {
        let node_id = params
            .get("node_id")
            .and_then(|v| v.as_str())
            .map(str::trim);
        let search_text = params.get("query").and_then(|v| v.as_str()).map(str::trim);
        let as_of = params.get("as_of").and_then(|v| v.as_str()).unwrap_or("");
        let pit_strict = params
            .get("pit_strict")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let limit = params
            .get("limit")
            .and_then(|v| v.as_u64())
            .unwrap_or(10)
            .min(50) as usize;

        let rt = self
            .rt
            .lock()
            .map_err(|_| KernelError::internal("Wiki 运行时锁已损坏"))?;

        let (nodes, edges) = rt.block_on(async {
            let mut resp = if let Some(nid) = node_id.filter(|s| !s.is_empty()) {
                self.db
                    .query("SELECT * FROM wiki_node WHERE node_id = $nid LIMIT 1;")
                    .bind(("nid", nid.to_string()))
                    .await
            } else if let Some(q) = search_text.filter(|s| !s.is_empty()) {
                self.db
                    .query(
                        "SELECT * FROM wiki_node WHERE string::contains(string::lowercase(title), string::lowercase($q)) OR $q IN tags LIMIT $lim;",
                    )
                    .bind(("q", q.to_string()))
                    .bind(("lim", limit))
                    .await
            } else {
                self.db
                    .query("SELECT * FROM wiki_node ORDER BY updated_at DESC LIMIT $lim;")
                    .bind(("lim", limit))
                    .await
            }
            .map_err(|e| KernelError::internal(format!("查询 wiki_node 失败: {e}")))?;

            let nodes: Vec<WikiNodeRecord> = resp
                .take(0)
                .map_err(|e| KernelError::internal(format!("读取 wiki_node 结果失败: {e}")))?;

            let node_ids: Vec<String> = nodes.iter().map(|n| n.node_id.clone()).collect();
            let edges: Vec<WikiEdgeRecord> = if node_ids.is_empty() {
                Vec::new()
            } else {
                let mut er = self
                    .db
                    .query(
                        "SELECT * FROM wiki_edge WHERE from_id IN $ids OR target_id IN $ids LIMIT 100;",
                    )
                    .bind(("ids", node_ids))
                    .await
                    .map_err(|e| KernelError::internal(format!("查询 wiki_edge 失败: {e}")))?;
                er.take(0)
                    .map_err(|e| KernelError::internal(format!("读取 wiki_edge 结果失败: {e}")))?
            };
            Ok::<_, KernelError>((nodes, edges))
        })?;

        let mut filtered = Vec::new();
        for n in nodes {
            if pit_strict && !as_of.is_empty() && !n.max_source_as_of.is_empty() {
                let node_day = &n.max_source_as_of[..n.max_source_as_of.len().min(10)];
                let asof_day = &as_of[..as_of.len().min(10)];
                if node_day > asof_day {
                    continue;
                }
            }
            let markdown = cas::load_zst(workspace_dir, &n.markdown_cas_sha256, "wiki")
                .ok()
                .and_then(|b| String::from_utf8(b).ok())
                .unwrap_or_default();
            filtered.push(json!({
                "node_id": n.node_id,
                "kind": n.kind,
                "title": n.title,
                "markdown": markdown,
                "max_source_as_of": n.max_source_as_of,
                "tags": n.tags,
                "updated_at": n.updated_at,
            }));
        }

        if let Some(nid) = node_id.filter(|s| !s.is_empty()) {
            if filtered.is_empty() {
                return Err(KernelError::data_missing(format!(
                    "图谱 Wiki 节点 {nid} 不存在或受 PIT 时点过滤不可见"
                )));
            }
        }

        Ok(json!({
            "nodes": filtered,
            "edges": edges,
        }))
    }
}

impl Drop for WikiGraph {
    fn drop(&mut self) {
        if let Ok(rt) = self.rt.get_mut() {
            let _ = rt.block_on(self.datastore.shutdown());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persists_nodes_edges_and_pit_filter_across_reopen() {
        let temp = tempfile::tempdir().expect("create wiki tempdir");
        let graph = WikiGraph::open(temp.path()).expect("open wiki");
        graph
            .upsert(
                temp.path(),
                &json!({
                    "node_id": "n1",
                    "title": "Evidence",
                    "markdown": "source text",
                    "max_source_as_of": "2026-01-02T00:00:00Z",
                    "tags": ["risk"],
                    "edges": [{"relation": "supports", "target_id": "n2"}],
                }),
            )
            .expect("upsert n1");

        let visible = graph
            .query(
                temp.path(),
                &json!({"node_id": "n1", "as_of": "2026-01-03"}),
            )
            .expect("query visible n1");
        assert_eq!(visible["nodes"][0]["node_id"], "n1");
        assert_eq!(visible["nodes"][0]["markdown"], "source text");
        assert_eq!(visible["edges"][0]["relation"], "SUPPORTS");

        let hidden = graph
            .query(
                temp.path(),
                &json!({"node_id": "n1", "as_of": "2026-01-01"}),
            )
            .expect_err("future node must be hidden");
        assert!(hidden.to_string().contains("不存在或受 PIT 时点过滤不可见"));

        drop(graph);
        let reopened = WikiGraph::open(temp.path()).expect("reopen wiki");
        let persisted = reopened
            .query(
                temp.path(),
                &json!({"query": "evidence", "as_of": "2026-01-03"}),
            )
            .expect("query reopened n1");
        assert_eq!(persisted["nodes"][0]["node_id"], "n1");
        assert_eq!(persisted["edges"][0]["from_id"], "n1");
        assert_eq!(persisted["edges"][0]["target_id"], "n2");
        assert_eq!(persisted["edges"][0]["relation"], "SUPPORTS");
    }
}
