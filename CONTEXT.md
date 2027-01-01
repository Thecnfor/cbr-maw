# CONTEXT.md — CBR-MAW 领域词典

全仓统一使用下列术语，代码、契约、界面与文档保持同一叫法。

| 术语 | 含义 |
| --- | --- |
| **研究单元（Research Unit）** | 以会话为载体的完整研究上下文：`scope / as_of / pit_strict / workspace / thread_id / recall_scope / memory_namespace`。 |
| **态势快照（Situation Snapshot）** | 全局唯一只读的宏观风险快照（`snapshot_id / as_of / data_version / cfsi / dims / missing_dims / coverage`）。任何会话或 Agent 不可修改。 |
| **态势切面（Situation Focus）** | 会话级确定性派生视图，强制携带 `derived_from = snapshot_id`。 |
| **决策卡（Decision Card）** | R0–R5 推演产出的可签字交付物，含三主体卡、核验清单、冲突矩阵、FR-11 行动损失、`harness_fingerprint` 与人工复核状态。 |
| **R0–R5 轨道（Paper / Risk Track）** | 纯确定性 LangGraph `StateGraph`（`mi → memory → r0 → r1 → r2 → r3 → r4 → r5`），支持 JSONL 检查点断点续跑。 |
| **探索轨道（Exploration Track）** | 基于 Vercel AI SDK `ToolLoopAgent` 的开放式研究与 OSINT 循环，接入 JEV 控制点与 `toolSearch`。 |
| **ACI（Agent-Computer Interface）** | 8 个常驻正交动词（`find / read / fetch / note / cite / propose / ask_human / investigate`）+ 10 类资源 URI + `tool_search` 按需加载 9 个确定性工具。 |
| **证据引用（`ref("ev_xxx")`）** | 动态 UI 数值字段唯一合法输入形式；由前端从确定性工具证据池解析真实数值，字面数字一律降级为「未核验」。 |
| **JEV 决策层（DecisionPort）** | 实现 `ai` `Experimental_DecisionModelV4` 的离散控制流裁决器；不可用或低置信度时统一回退 `undecided`。 |
| **待审收件箱（Proposal Inbox）** | 跨会话沉淀（L2 Wiki / Skill / 黑板 / GEPA 补丁）的本地人工审批闸门。 |
| **Brainstorm 半透膜沙箱** | 读侧共享研究单元上下文（受 `info_permissions` 与 `pit_strict` 过滤），写侧隔离为 `hypothesis`，绑定证据后提为提案进收件箱人审。 |
| **安全域 A / B** | 安全域 A（`cbr-app://local`）承载桌面渲染界面；安全域 B（`persist:osint`）承载零 preload 的 Chromium OSINT 抓取与隔离登录窗。 |
| **`cbr-kernel`** | Rust 确定性数据面（DuckDB/DataFusion + LanceDB 等存储引擎），负责 PIT 查询、CFSI、特征工程、证据、检索与统计评测；桌面 Sidecar 与中心服务是两种部署形态，中心形态见 ADR-0008。 |
| **`cbr-collector`** | Go 采集器，负责 35 源台账、五态健康探测、限流抓取与 Inbox 清洗；客户端与中心分别承载实时采集和定时采集。 |
| **CBR 项目（Project）** | rak 个人/团队空间之内的研究资源与授权单元，包含会话、证据、作业、工作区产物和实验；团队成员身份是项目访问前提，项目 ACL 只能收窄或细化。 |
| **研究状态（ResearchState）** | 每轮 Harness 可恢复的小型结构化工作记忆：目标、计划、未决问题、冲突、覆盖缺口、已引证据与预算。 |
| **证据包（EvidencePacket）** | 一次召回或子问题的证据集合，含来源、时点、覆盖、缺失、冲突、句柄与下一步扩展建议；不等于模型生成的结论。 |
