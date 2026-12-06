# 研判 Harness 架构与人机协同

本文描述研判空间（Investigation）的多智能体协同编排、论文四模块（X-AlertAgent）、三级韧性容错以及深度人机协作（HITL）交互。相关总纲见 [Agent 编排设计](harness-redesign.md) 与 [产品与业务架构](final-design.md)。

## 1. 模块化强限定与 Agent 自主性

研判编排采用「外层模块化强限定 + 内层自主工具循环」：

- **模块开关（`AblationFlags`）**：支持按消融实验维度独立开关各模块：
  - `mode`：`collaborative` / `independent` / `single`
  - `autonomy`：`autonomous`（自主工具循环）/ `guided`（人工引导优先）/ `strict_paper`（严格按五步结构执行）
  - `enable_mi_memory`：MI 差异化检索与三层记忆召回/写回
  - `enable_llr_reflection`：浅层反思（短/中/长期风险变动归因）
  - `enable_hlr_reflection`：深层反思（历史预警复盘与策略改进）
  - `enable_cross_validation`：R2 交叉核验
  - `enable_conflict_resolution`：R3/R4 分歧识别与协调裁决
  - `enable_regulatory_feedback`：情景三监管反馈回边
  - `hitl_policy`：`on_conflict_or_error` / `every_stage` / `off`
- **内层自主性**：各主体在 R0 阶段基于 `ToolLoopAgent` 与 `PermissionGate`（`default_deny=true`）自主决定调用哪些获准内核工具与知识库检索，并在反思阶段生成补充检索查询，而非执行固定脚本。所有数值仍由确定性内核工具计算产出，模型仅通过 `ev_xxx` 引用。

## 2. X-AlertAgent 四模块闭环与 R0–R5 协同

1. **① 感知（MI）**：锁定 `as_of` 时点计算 CFSI 与 5/10/20 日基础信号；开启差异化检索后，监管、机构、投资者三主体分别聚焦宏观/资本流动、汇率利率/企业财报、市场情绪/价格动量生成独立检索。
2. **② 记忆（Memory）**：强 PIT 约束（`available_at <= as_of`）下按 `MI 记忆`、`LLR 记忆`、`HLR 记忆` 三层召回，R5 交付后将本次反思总结写回记忆层。
3. **③ 反思（LLR / HLR）**：
   - 浅层反思（LLR）：结合时序风险变动与相似历史模式 TopK 给出短期/中期/长期归因。
   - 深层反思（HLR）：结合历史行动与预警效能复盘，输出改进建议与经验摘要。
4. **④ 决策与协同（R0–R5 + 监管反馈）**：三主体并行独立输出 `RoleRiskCard`，经 R1 证据池去重、R2 交叉核验、R3 分歧分类、R4 协调与工具重算，必要时触发监管反馈回边更新主体建议，最终由 R5 四项硬门槛校验交付 `DecisionCard`。

## 3. 三级韧性容错与断点续跑

- **L1 智能重试（`p-retry`）**：内核请求（`tools.invoke` / `cfsi.compute` / `memory.search`）与 LLM 节点统一走 `p-retry` 指数退避 + 抖动；若 `lock_models=false` 且当前槽位连续失败，自动降级至备选槽位，实时推送 `retrying` 拓扑状态。
- **L2 单主体 + 单阶段检查点**：每次研判分配持久化 `thread_id`，由 `JsonlCheckpointSaver` 落盘；R0 三主体作为独立节点（`r0_regulator` / `r0_institution` / `r0_investor`）分别保存成果，单主体失败不丢失其他主体已完成的结果。
- **L3 挂起态与恢复**：重试耗尽、人工停止或触发闸门时，运行记录写入 `runs/index.jsonl` 为 `suspended`。用户可选择：**从断点继续**、**仅重试该节点**、**跳过该主体降级继续**（不伪造数据，如实记入 `limitations`）或**修改参数分叉重跑**。

## 4. 动态分层拓扑与四大 HITL 交互

- **动态拓扑（`@xyflow/react` + `@dagrejs/dagre`）**：拓扑不再使用静态坐标，而是由后端流式推送的 `topology_patch` 事件实时生长节点与边。主画布呈现实体与阶段节点；点击任意主体节点局部展开其自主调用的工具与检索子链。
- **分歧/异常闸门**：高严重度分歧或节点耗尽重试时自动挂起（LangGraph `interrupt`），在拓扑节点上直接提供采纳主张、点名补查、人工裁决或降级跳过。
- **运行中实时引导（Live Steering）**：运行期间可向指定主体或全局注入关注焦点，Agent 在下一推理步直接吸收并在拓扑图生成引导边。
- **节点级时间旅行分叉（Branch & Compare）**：从任意已完成节点复制检查点创建新 `thread_id` 并修改开关/假设重跑，原案卷保留并支持并排差异对比。
- **对话式双向联动**：拓扑节点、分歧与证据可一键携带精确上下文唤起右侧协作面板追问并回写裁决或批注。
