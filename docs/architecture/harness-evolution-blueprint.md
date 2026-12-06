# Harness 演进蓝图：可观测 · 虚拟工作空间 · Go 融合 · RSI/GEPA · 图谱 Wiki

本文档沉淀 CBR-MAW Agent Harness 的完整演进架构，覆盖五大核心模块的边界、协议与分期落地路径。

---

## 1. 全链路轨迹可观测（OTel + `CBR_AGENT_TRACE`）

基于 `@opentelemetry/api` 与 `@opentelemetry/sdk-trace-base` 接入 Vercel AI SDK `experimental_telemetry`，取代空白开关：

- **环境变量分级**：`CBR_AGENT_TRACE=off|summary|full`（兼容 `0`/`1`），支持 `CBR_AGENT_TRACE_DIR` 覆盖默认路径 `<dataHome>/traces/`。
- **物理分片落盘**：`<traceDir>/<YYYY-MM-DD>/<session_id>/<run_id>.trace.jsonl`，每行一条标准 OTel Span（含 `traceId`、`spanId`、`parentSpanId`、`name`、`status`、`attributes`）。
- **脱敏与大载荷外置**：
  - 写入前自动扫描并脱敏 `SECRET_ENV_KEYS`；
  - 超过 16KB 的字符串属性外置到 `<traceDir>/blobs/<sha256>.txt`，Span 内替换为 `blob://<sha256>` 指针；
  - `summary` 模式裁剪冗长 Prompt/Output 原文，保留耗时、Token 用量、工具名、句柄与错误码；`full` 模式完整保留（配合 blob 外置），直接作为离线 GEPA / DSPy 语料。

---

## 2. 虚拟多 Agent / 蜂群 / 黑板工作空间（`ws://` · `bb://` · `wiki://`）

CBR-MAW 的工作空间不是代码编辑器目录，而是**虚拟研究与多 Agent 协同空间**，按隔离与晋升语义分层：

| 命名空间 | 物理路径 / 存储 | 读写与隔离规则 |
| --- | --- | --- |
| `ws://roles/<role_id>/...` | `<workspaceDir>/roles/<role_id>/` | 角色私有草稿区，L0 自由写入（不触发 HITL），R0 阶段彼此不可见 |
| `ws://shared/...` | `<workspaceDir>/shared/` | 会话共享交接区（R1–R5 共享证据与中间结论），带 `author_role` 与 `max_source_as_of` |
| `ws://artifacts/...` | `<workspaceDir>/artifacts/` | 交付产物区（图表、表格、研判报告） |
| `ws://sandbox/<thread_id>/...` | `<workspaceDir>/sandbox/<thread_id>/` | Brainstorm 半透膜写沙箱（读共享、写隔离） |
| `bb://...` | 强类型黑板（`ProposalInbox`） | 不允许直接写；经 `propose` → JEV 预分拣 → 人工审核晋升 |
| `wiki://...` | 持久图谱 Wiki（CAS Markdown + SurrealDB） | 跨会话实体/事件/政策/经验页，受 `pit_strict` 时点门禁约束 |

- **配额与清单注入**：单文件上限 256KB、单会话工作区总上限 10MB；`_manifest.json` 维护轻量索引，每轮 `prepareStep` 将当前角色可见文件清单注入上下文，避免 Agent 重复写入或遗忘已有草稿。

---

## 3. ACI 协议修复与 Go「眼睛与耳朵」融合

1. **领域工具真实 Schema 透传**：`createDomainTools` 直接读取 `contracts/tools/*.params.schema.json`，剥离由 Harness 注入的 `as_of` 后通过 `ai` 的 `jsonSchema()` 暴露给模型，消除盲猜参数。
2. **双层采集融合（后台保鲜 + 实时主动发现）**：
   - **后台保鲜**：`MonitorService` 定期触发 Go `crawl.batch` 与 `collect.run` 刷新台账数据源；
   - **实时主动发现**：`SearchProvider` 按优先级 `tavily` → `brave` → `exa` → `searxng` → `ledger_only`（`configs/sources.json` 台账与 RSS/Sitemap）发现候选 URL，统一交 Go `cbr-net` 结构化编译（动态页升级安全域 B Chromium 沙箱）→ 原子 Spool → UDS `doc.ingest` 入库；
   - **PIT 硬锁**：`pit_strict=true` 时物理拒绝一切外网搜索与实时抓取，仅允许检索本地时点前语料。

---

## 4. 双速分层 RSI + GEPA / DSPy（`@ax-llm/ax`）闭环

- **在线慢记忆（低风险自动沉淀）**：每次研判结束后的 LLR/HLR 反思与失败教训沉淀至角色经验与 `wiki://` 记忆条目，强制携带 `max_source_as_of` 与置信度。
- **离线硬演化（走审批）**：从 `<dataHome>/traces/` 抽取低分或失败轨迹 → 喂给 `@ax-llm/ax` `AxGEPA` 优化 Prompt 片段与 DSPy Signature / Few-shot → 经 `acceptGepaProposals` 确定性硬门禁（零 PIT 泄漏、零 LLM 自造数值、100% 证据绑定）→ 进入 `ProposalInbox` 由人工审核合入。

---

## 5. Rust 内核存储与中文检索演进

- **三引擎分工**：
  - **DuckDB**：PIT 时序观测与确定性统计计算；
  - **LanceDB**：向量 + `jieba` BM25 混合召回，本地嵌入模型由 `BGE-small-zh-v1.5` 升级为 **`Qwen3-Embedding-0.6B`（ONNX INT8）+ `BGE-Reranker-v2-m3`** 双阶段精排；
  - **SurrealDB 嵌入式（`kv-surrealkv`）**：承接大规模图谱 Wiki 的实体/事件/政策节点、双向 `RELATE` 图边与高频状态，Wiki 正文以 Markdown 落盘 CAS。

---

## 6. 分期落地路线

1. **第一期（当前落地）**：`CbrEnvSchema` 扩展 + OTel `JsonlTraceSpanExporter` 接入 `ToolLoopAgent` + `VirtualWorkspace` 分区与 `verbNote` L0 修复 + 领域工具 `jsonSchema()` 修复 + `SearchProvider` 与 Go `fetch` 融合。
2. **第二期**：`gepa_optimize.mjs` 接入 OTel Trace 语料抽取与 `AxGEPA` 真实优化循环 + 在线 LLR/HLR 记忆沉淀。
3. **第三期**：Rust `cbr-kernel` 引入 `surrealdb`（`kv-surrealkv`）图谱 Wiki 引擎与 `Qwen3-Embedding-0.6B` + `BGE-Reranker-v2-m3` 离线检索包。
