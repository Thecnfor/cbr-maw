# Agent 编排设计（研究单元 · ACI · 双轨编排 · 纯桌面底座）

补充 [final-design.md](final-design.md) 的进程划分、交互协议与前端空间设计；R0–R5 的业务语义、三主体口径与硬约束不变。中心部署、远程 ACI 与离线降级按 [ADR-0008](../adr/0008-cloud-control-plane-client-agent.md) 渐进演进，研究上下文供给见 [Harness 研究状态与证据上下文](harness-context.md)。

---

## 1. 定位

CBR-MAW 是纯桌面端（Electron）本地优先应用，不考虑 Web 多用户部署。核心垂直轨道是跨境金融风险研判 + R0–R5 论文消融实验，同一底座复用于通用开源情报（OSINT）与多领域自动化研究。

---

## 2. 目标与非目标

### 目标

- **会话即研究单元**：承载领域范围、研究时钟与 PIT 模式、研判上下文、工作区与记忆命名空间。
- **态势全局统一**：全局宏观快照唯一且只读；会话细化仅产出带 `derived_from` 溯源的派生视图。
- **ACI 工具体验第一优先级**：让 Agent 调用领域工具像使用 `write / grep / edit` 一样正交、可分页、可自纠错、带句柄溯源。
- **双轨 Harness 解耦**：论文 R0–R5 保持纯确定性引擎（零黑盒 Prompt）；上层开放式研究与 OSINT 采用 **Vercel AI SDK v7 `ToolLoopAgent` + 纯 LangGraph `StateGraph`**。
- **全 App AI-Native 与统一动态 UI**：合并 OpenUI 与 A2UI 为一套白名单目录（数值属性仅接受证据引用 `ref()`）；全部空间接入结构化 `ViewContext` 并与 `Cmd+K` 共用命令表。
- **JEV 统一决策层**：封装为 `ai@7` `DecisionModelV4` Provider，接管全部离散控制流决策并可重放消融。
- **多 Agent 协作 + 半透膜 Brainstorm**：生产链路走结构化委派与强类型黑板；独立群聊页实现「上下文读共享、产出写沙箱」。
- **双模式 PIT 隔离与可控沉淀**：严格按 `max_source_as_of <= as_of` 防止跨会话未来泄漏；桌面端本地收件箱批量审核 L2/Skills/黑板提案。
- **独立进程稳态 + Electron 内置 Chromium 优势**：`cbr-kernel`（Rust）与 `cbr-collector`（Go）均保持独立 Sidecar，新增独立安全分区的 Chromium OSINT 捕获层。
- **GEPA / DSPy 离线优化与评测门禁**：基于现成库离线演化 Prompt/Skill 提案，所有改动经离线重放评测硬门槛与人审后晋升；决策卡记录 `harness_fingerprint`。

### 非目标

- 不改变 R0–R5 的裁决语义、三主体口径与 FR-11 行动映射损失计算规则。
- 不允许 LLM 直接产出数值；数值仍由确定性工具计算并经证据句柄回填（含动态 UI）。
- 不考虑 Web 多用户部署；不为了 Web 兼容而在桌面端维持双套前端业务传输层。
- `cbr-kernel` 保持独立进程；Go 采集器保留，不重写。
- 不引入云端强制存储依赖；桌面端保持本地优先。

---

## 3. 决策总览

| 编号 | 决策 | 结论 |
| --- | --- | --- |
| D0 | 产品形态 | 纯 Electron 桌面应用；通用 OSINT 与多领域自动化研究底座 + 金融风控/论文高可控垂直轨道 |
| D1 | 会话本体 | 会话 = 研究单元（`scope / as_of / pit_strict / workspace / thread`） |
| D2 | 态势边界 | 全局快照唯一只读（`as_of + data_version`），会话切面强制带 `derived_from` |
| D3 | Harness 底座 | **双轨解耦**：`ai@7` `ToolLoopAgent` + 纯 LangGraph `StateGraph` + 薄 JSONL Checkpointer |
| D4 | 会话内拓扑 | 论文轨道走纯确定性 R0–R5 图；探索轨道走 Supervisor + `task(brief)` 结构化委派 |
| D4b | 会话间拓扑 | 生产链路走多蜂群 + 强类型黑板；独立 **Brainstorm 群聊页**采用「读共享、写沙箱」半透膜模型 |
| D4c | 黑板与晋升 | 提案制 + JEV 预分拣 + 桌面端本地收件箱批量审核；冲突并列保留；态势永只读 |
| D5 | Prompt / Skill 管理 | Registry 数据化 + 片段固定序组合 + lint/快照；Skills 按 Agent Skills 标准渐进加载 |
| D6 | 沉淀分层与 PIT | L0–L3 + Skills；拆名定量复盘 `reflection` 与沉淀 `consolidate`；强锁双模式 PIT（`max_source_as_of <= as_of`） |
| D7 | 统一召回 | 统一 `knowledge.recall`（ACI `find` 底座），UI 与 Agent 共用，强制 PIT 与 `info_permissions` 过滤 |
| D7b | 原生与采集层 | `cbr-kernel` 保留独立 Rust Sidecar（真崩溃隔离 + 只读并发池）；`cbr-collector` 直接复用现有 Go 采集器 |
| D8 | 前端状态边界 | 完整会话态按 `session_id` 隔离；全局态势快照、收件箱、导航/偏好、监控通知保持全局 |
| D11 | Sidecar IPC | 复用 JSON-RPC 2.0（stdio / UDS 均可）；若未来确有大表瓶颈，在 UDS 上扩展二进制 Arrow 帧 |
| D12 | 桌面进程拓扑 | `Main` 极薄；`utilityProcess` 承载唯一业务中心（含 Agent、Monitor、Steward），经 `MessagePort` 直连 Renderer |
| D13 | 首个切片 | 研究单元骨架 + ACI 8 动词与网关 Function Calling 实测闭环 |
| D14 | Chromium 沙箱层 | 利用 Electron 内置 Chromium 独立分区（零 preload）做 JS 渲染、XHR 捕获与 `need_login` 登录态；可扩展为内嵌分屏 `WebContentsView` |
| D15 | ACI 协议 | 8 个常驻正交动词 + 统一资源 URI + `toolSearch` 按需加载领域计算；`as_of`/权限由 Harness 强制注入；句柄分页 + 自纠错报错 |
| D16 | JEV 决策层 | 封装为 `ai@7` `DecisionModelV4` Provider 接管全部离散控制流；不可用回退 `undecided`；全量留痕可重放 |
| D17 | 动态 UI 统一 | 以 OpenUI（`@openuidev/react-lang`）为统一渲染器承接 A2UI 白名单目录；数值属性只接受 `ref("ev_xxx")` |
| D18 | 全 App Copilot | 全视图 `useViewContext`（lint 门禁防漏）+ ~150 token 摘要推送 + `read view://current` 按需拉取 + 与 `Cmd+K` 共用命令表 |
| D19 | 优化与评测闭环 | 轨迹录制离线重放 + 硬门槛一票否决 + `@ax-llm/ax`（TS GEPA/DSPy）离线生成优化提案 + 决策卡写入 `harness_fingerprint` |
| D20 | 契约版本与网关兼容 | 契约版本 **`2.0.0`**（不迁移历史会话与 trace）；网关原生 `tool_calls` 优先，对内网网关挂 `ai@7` `wrapLanguageModel` 轻量 DSML 解析中间件兼容 |

---

## 4. 进程拓扑与安全分区

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ 安全域 A · Renderer（cbr-app://local, sandbox, contextIsolation, 窄 preload）│
│ React 19 + TS + @cbr-maw/design-system + 统一 OpenUI/A2UI 渲染引擎        │
│ AI 工作台 / 态势 / 研判 / 研究 / 资料库 / Brainstorm 群聊 / 诊断 / 设置    │
│ 全视图 ViewContext 注册 · 统一 Cmd+K 命令表 · HITL 审批卡                  │
└───────────────────▲──────────────────────────────────┬──────────────────┘
                    │ MessagePort（唯一业务流/流式/控制）│ 窄 preload（窗口/菜单）
                    │                                  ▼
┌───────────────────┴─────────────────────────────────────────────────────┐
│ Main（极薄，不碰业务逻辑）                                                 │
│ 窗口/托盘 · safeStorage 密钥 · utilityProcess 守护 · 系统通知              │
│ MessageChannelMain 建链 · 安全域 B（Chromium OSINT 沙箱分区）生命周期管理   │
└───────────▲──────────────────────────────────────────────▲──────────────┘
            │ utilityProcess 生命周期 / 密钥代理             │ 窄控制通道（抓取/XHR/登录窗）
┌───────────┴───────────────────────────────────┐  ┌───────┴──────────────────────────┐
│ utilityProcess（Node，唯一业务与编排中心）       │  │ 安全域 B · Chromium OSINT Sandbox │
│                                               │  │ session: persist:osint（独立分区） │
│  ├─ 论文轨道：确定性 R0–R5（纯 LangGraph）      │  │ 零 preload · sandbox · 无内部 IPC  │
│  ├─ 研究轨道：ai@7 ToolLoopAgent + LangGraph   │  │                                  │
│  ├─ 群聊轨道：Brainstorm（读共享 · 写沙箱）     │  │ · 后台无头 JS 渲染 / DOM 提取     │
│  ├─ JEV 决策层（DecisionModelV4 Provider）     │  │ · webRequest / CDP XHR JSON 捕获 │
│  ├─ ACI 门卫（8 动词 / URI / default_deny / PIT）│ · need_login 弹出隔离登录窗       │
│  ├─ JSONL Checkpointer + 轨迹录制器            │  │ · 后续：内嵌分屏 WebContentsView │
│  └─ 后台常驻：MonitorService + Data Steward    │  └──────────────────────────────────┘
│       （低优先级队列：交互优先，后台可降级）     │
└──────────┬─────────────────────────┬──────────┘
           │ JSON-RPC 2.0 (stdio/UDS)│ JSON-RPC 2.0 (stdio/UDS)
┌──────────▼────────────────────┐  ┌─▼────────────────────────────────────────┐
│ cbr-kernel（独立 Rust Sidecar）  │  │ cbr-collector（独立 Go Sidecar，复用现有采集器） │
│ DuckDB + LanceDB + fastembed  │  │ 35 金融源台账 · 五态探测 · Inbox 清洗      │
│ 9 确定性工具 · PIT · 黄金哈希  │  │ 静态 OSINT 抓取 · 代理 · 脱敏 · 规则引擎   │
│ 内部只读并发池 · 唯一写者      │  │ 零密钥 · 不写业务库 · 随桌面包分发        │
└───────────────────────────────┘  └──────────────────────────────────────────┘
```

### 职责与崩溃隔离边界

- **Main 极薄**：仅管窗口、原生菜单、`safeStorage`、`utilityProcess` 守护、系统通知与安全域 B 的生命周期；启动时建立 `MessageChannelMain` 将两端口分别交给 Renderer 与 `utilityProcess`，业务数据流不经过 Main。
- **Renderer 永不直连 Sidecar 或外部网**：所有工具调用、证据、审批、UI 命令回执全部经 `MessagePort` 与 `utilityProcess` 交互；权限门卫仅此一处。
- **`cbr-kernel` 保持独立进程（真崩溃隔离）**：DuckDB（C++ bundled）与 fastembed（ONNX Runtime C++）的 segfault / `abort()` / OOM 无法被 Rust `catch_unwind` 截获；独立进程确保内核异常绝不拖垮多路复用的 `utilityProcess`，并保留干净的 `switchWorkspace`（教程演示库 ↔ 真实工作区）与 WAL checkpoint 释放能力。
- **`cbr-collector` 保持独立 Go 进程**：负责 35 金融源台账、五态探测、中文脏表与 Inbox 清洗；它只处理不可信网络/文件输入，返回脱敏结构化结果，绝不接触 LLM 密钥，绝不写 DuckDB，版本随 Electron 安装包统一分发。
- **安全域 B（Chromium OSINT Sandbox）硬隔离**：使用独立 `session.fromPartition('persist:osint')`，**零 preload**、`sandbox: true`、`contextIsolation: true`、`nodeIntegration: false`、权限全拒；与安全域 A（`cbr-app://local`）物理隔离。抓取到的页面文本、DOM、XHR 响应一律视为不可信数据，先经脱敏与 prompt-injection 隔离边界包装，再落盘为 `web://snap/<id>` 句柄供 Agent 读取。

---

## 5. 会话模型、态势边界与双模式 PIT

### 5.1 研究单元契约扩展

`AgentSession` 在现有字段上扩展为研究单元（真源按 `contracts/` → `packages/contracts` → 三语言同步）：

```ts
export interface AgentSession {
  // 现有：id, title, pinned, created_at, updated_at, message_count, last_message

  scope: {
    kind: 'domain' | 'asset' | 'region' | 'topic';
    subjects: string[];
    tags: string[];
  };
  as_of: string;                       // 研究时钟；历史回放/论文模式可 pin
  pit_strict: boolean;                 // true = 论文/回放强防未来模式；false = 实时研究模式
  situation_snapshot_ref: string;      // 指向唯一只读全局态势快照版本
  focus: SituationFocus | null;        // 会话细化切面（确定性只读派生）
  workspace_id: string;                // dataHome/agent/sessions/<id>/workspace
  thread_id: string;                   // LangGraph 持久化线程 ID
  recall_scope: 'session' | 'domain' | 'global';
  memory_namespace: string;            // 默认 session:<id>
}
```

### 5.2 前端会话态与全局态边界

| 归属 | 状态内容 |
| --- | --- |
| **随会话走（按 `session_id` 隔离）** | `as_of`、`pit_strict`、`analysisMode`、`currentCard`、`inspectedEvidence`、标注与复核筛选、对话 turns、run events、流式态、输入草稿、会话工作区（`ws://`）、LangGraph `thread_id` 与 checkpoint、`recall_scope`、态势细化切面 `focus`、最近一次 `ViewContext` 快照 |
| **保持全局** | `SituationSnapshot`（只读）、正式黑板与本地待审收件箱（Inbox）、Brainstorm 群聊线程列表、导航/主题/侧舱开关与窗口布局、Monitor 告警通知、数据源健康与教程状态 |

对话运行时（turns / 流式 parts / 草稿 / 运行相位）由 `store/chat.ts` 按 `session_id` 切成全局切片，不再挂在工作台组件内：切换会话或侧舱/全屏互切只更换活动切片，不中断写入；服务端 run 与 HTTP 连接解耦（连接只做订阅），断开后继续跑完并落盘，刷新后前端通过 `GET /api/agent/runs` 快照 + 1.5s 轮询接续。消息带 `parent_id / stop_reason`，`leaf_message_id` 标记活动分支，`versions` 提供 `‹ n/m ›` 版本切换。

### 5.3 态势统一与会话细化

- **`SituationSnapshot`**：`snapshot_id / as_of / data_version / cfsi / dims / missing_dims / coverage / level / computed_at`。全局唯一，任何会话或 Agent 不可修改。
- **`SituationFocus`**：`subjects[] / indicators[] / horizons[] / baseline?`。服务端用 `cbr-kernel` 确定性工具计算会话派生指标，强制写入 `derived_from = snapshot_id`。
- 缺失维度按 `E_DATA_MISSING` 显式失败，绝不填 0、均值或插值。

### 5.4 双模式 PIT 防未来硬隔离

为彻底解决「实时 OSINT 沉淀污染历史回放 / 论文消融」的矛盾，所有跨会话资产强制携带 **`max_source_as_of`**（取全部引用证据的最大可用时点）：

- **历史回放 / 论文模式（`pit_strict = true`）**：
  - 自动屏蔽实时全局黑板，硬拒绝一切 `max_source_as_of > session.as_of` 的 L2 Wiki、Skill、黑板条目与记忆（宁缺勿泄）；
  - 默认 `recall_scope = 'session'`，仅可检索时点前静态知识语料与当前会话产生的工作区证据。
- **实时研究模式（`pit_strict = false`，`as_of = now`）**：
  - 允许读取全局只读态势、正式黑板、L2 Wiki 与 Skills，并向黑板与沉淀收件箱提交提案。

---

## 6. 双轨 Harness 设计

### 6.1 编排底座

- **全仓统一一套 LLM SDK + 图调度**：
  - **模型与 Agent 循环**：统一使用 **Vercel AI SDK v7（`ai@^7`）** + [SlotRouter](../../packages/core/src/llm/slot-router.ts)，使用 `ToolLoopAgent`（`prepareStep` 动态鉴权/裁剪、`stopWhen`、原生工具审批、`pruneMessages` 上下文压缩、`toolSearch` 渐进工具发现）。
  - **有状态图与持久恢复**：使用 **`@langchain/langgraph`** 的 `StateGraph` 与 `interrupt` 原语编排 R0–R5 确定性研究图与跨会话多蜂群 DAG；持久化采用按 `thread_id` 分片的纯文本 JSONL `BaseCheckpointSaver`（[session-store.ts](../../packages/core/src/agent/session-store.ts)），规避原生 SQLite ABI 重建风险。
  - **网关兼容策略**：优先使用标准 OpenAI 原生 `tool_calls`；若兼容网关透出 `<｜｜DSML｜｜...>` 原始标记，则在 `ai@7` `wrapLanguageModel` 中挂载轻量 DSML 解析中间件将其规整为标准 `tool-call` 流。

### 6.2 双轨编排拓扑

```text
                      ┌─────────────────────────────────────────┐
                      │         研究与 OSINT 轨道（探索）         │
                      │  Supervisor（ai@7 ToolLoopAgent）        │
                      │   · 规划 / 调度 / 汇总 / 读写 ws://       │
                      │   · 调用 ACI 8 动词与按需加载工具         │
                      │   · 经 task(brief) 委派独立子 Agent       │
                      │   · 可将「论文轨道」作为工具/子图调用      │
                      └───────────────────┬─────────────────────┘
                                          │（调用受控子图；论文消融实验直调下层）
                      ┌───────────────────▼─────────────────────┐
                      │         论文与风控轨道（确定性）          │
                      │  R0–R5 StateGraph（零黑盒 Prompt）        │
                      │   R0 三主体并行取证（各自严格权限隔离）    │
                      │    → R1 显式证据共享                     │
                      │    → R2 双轨交叉验证（规则 + JEV）        │
                      │    → R3/R4 冲突分类、固定回合仲裁、重估    │
                      │    → R5 决策卡 + harness_fingerprint     │
                      │    →（条件触发）LangGraph interrupt HITL  │
                      └─────────────────────────────────────────┘
```

- **论文消融零干扰**：[runner.ts](../../packages/core/src/experiments/runner.ts) 的 `P1/P2/P3` 消融实验直调「论文轨道」，完全绕过上层开放式 Supervisor，锁定 `harness_fingerprint`、`lock_models`、`weak_evidence` 与 `JEV 开/关` 臂，保证审稿级可复现。
- **后台服务协同**：[MonitorService](../../packages/core/src/monitor/service.ts) 与 `Data Steward` 运行在同一个 `utilityProcess` 中，与多蜂群共享受控并发调度器——**交互会话最高优先级**，后台蜂群与定时任务可被取消与降级。

---

## 7. ACI（Agent-Computer Interface）工具协议

**设计第一优先级**：让 Agent 调用业务与情报工具像使用 `write / grep / edit` 一样精准、省上下文、可自纠错。

### 7.1 统一资源 URI 命名空间

| URI 前缀 | 指向资源 | 说明 |
| --- | --- | --- |
| `series://<series_id>` | DuckDB 时序数据与元信息 | 支持目录搜索，不再让模型盲猜长 ID |
| `ev://<evidence_id>` | 确定性工具计算证据 | 含值、单位、`as_of`、`inputs_hash`、`derived_from` |
| `kb://<chunk_id>` | 静态知识库文献片段 | 强 PIT（`publish_time <= as_of`） |
| `mem://<mem_id>` | LanceDB 记忆条目（MI/LLR/HLR/L1） | 强 PIT（`available_at <= as_of`） |
| `wiki://<slug>` | L2 领域 Wiki 条目 | 带 `max_source_as_of` |
| `bb://<entry_id>` | 正式黑板强类型条目 | 按 `info_permissions` + `pit_strict` 过滤 |
| `ws://<rel_path>` | 当前会话工作区文件/笔记/大结果产物 | 物理隔离在 `sessions/<id>/workspace` |
| `web://snap/<snap_id>` | 网页/XHR/截图捕获快照 | 经 `cbr-collector` 或 Chromium 沙箱落盘并脱敏 |
| `view://current` | 当前桌面窗口结构化 `ViewContext`（含 `action_catalog`：`id / label / risk / enabled`） | 供 Copilot 读取完整页面、选区对象与可执行动作 |
| `run://<run_id>` | 历史研判决策卡与事件轨迹 | 只读回溯 |

### 7.2 八个常驻正交动词 + 按需工具发现

Agent 默认上下文中只常驻 8 个通用动词（固定 token 极低）；9 个确定性计算工具（`risk_measure`、`systemic_risk`、`capital_flow`、`funding_cost`、`scenario`、`forecast`、`knowledge_search`、`dimension_dispersion`、`capital_linkage`）以及后续扩展的 OSINT 解析工具通过 `ai@7` `toolSearch` + `prepareStep` 按需加载其完整参数 Schema：

| 动词 | 核心职责 | 关键入参（不含 `as_of`/权限） |
| --- | --- | --- |
| `find` | 跨资源发现与混合召回（底层对接 `knowledge.recall` 与序列目录） | `query`, `targets[]`（URI 前缀）, `mode`, `limit`, `cursor?` |
| `read` | 按 URI 或句柄切片读取（含 `view://current`、大表翻页、网页快照分块） | `uri`, `offset?`, `limit?`, `fields?`, `cursor?` |
| `investigate` | 在当前对话内发起三主体协同研判；过程事件写入同一 SSE，只回传结构化摘要与 `run://` 句柄 | `as_of?`, `mode?`, `weak_evidence?`, `scope?`, `note?` |
| `fetch` | 发起外部抓取（`static` 走 Go `cbr-collector`，`browser` 走 Chromium 沙箱捕获 DOM/XHR/截图） | `url`, `mode`, `extract?`, `capture_xhr?` |
| `note` | 创建、追加或精准局部编辑会话工作区文件（`ws://`） | `path`, `op` (`write`/`append`/`patch`), `content` |
| `cite` | 将草稿主张绑定到 `ev://` / `kb://` / `web://` 并实时核验引用合法性 | `claim_text`, `claim_type`, `evidence_uris[]` |
| `propose` | 向正式黑板或本地 L2 Wiki / Skill 收件箱提交带溯源提案 | `target` (`blackboard`/`wiki`/`skill`), `kind`, `payload`, `evidence_uris[]` |
| `ask_human` | 触发桌面端 HITL 审批卡（写操作 / `need_login` 弹登录窗 / L2 高风险动作）；有 `action_id` 时挂起当前 run 等待点击 | `reason`, `action_preview`, `risk_level` (`L1`/`L2`), `action_id?` |

> **上下文硬注入规则**：`as_of`、`pit_strict`、`session_id`、`role_id` 全部由 Harness 从运行态注入，不向模型暴露字段；同时修改 [services/kernel/src/lib.rs](../../services/kernel/src/lib.rs) 让 `kb.search` 与 `tools.invoke` 缺少 `as_of` 时直接报 `E_INVALID_PARAMS`，消灭缺省值兜底。
>
> **挂起继续**：`ask_human` 在注入 `HumanBridge` 时以 Promise 等待人工点击；服务端通过 SSE `action_request` 下发动作卡，`POST /api/agent/action` 解决同一 Promise，run 在原 SSE 内继续。挂起期间每 30 秒心跳、10 分钟超时；run 快照带 `pending_action`，断线重连后可恢复动作卡。
>
> **嵌套研判**：宿主向 `VerbDeps` 注入 `investigationRunner` 后，`investigate` 直接驱动编排器；阶段事件以 `stage_snapshot` / `role_stream` 写入当前 run 的 SSE，研判块与画布共用同一事件源。R0 三主体并行，角色思考只下线自然语言字段（headline / rationale / claim），原始 JSON 不外泄。

### 7.2.1 阶段快照与停止语义

- 每个阶段结束推送一条 `StageSnapshot`：`run_id`、`stage`、`status`、`summary`，以及该阶段已确定的 `role_cards` / `shared_evidence` / `semantic_checks` / `conflicts` / `confidence` / `coverage` 子集；缺失字段留空，不补默认值。
- 快照落盘到 `traces/<run_id>.snapshots.json`，只存阶段产物，不存 token 流；历史回看读这份文件即可还原画布。
- 停止信号在阶段边界与流式回调中检查：命中后抛出 `InvestigationStoppedError`，保留已达阶段快照，标「未完成 · 未通过交付核验」，不生成决策卡。


### 7.3 统一返回信封与可自纠错报错

```ts
export interface AciOk<TPreview = unknown> {
  ok: true;
  handle: string;                       // 唯一 URI 句柄，供引用或后续 read
  summary: string;                      // 紧凑摘要；整条工具返回硬限 ≤ 1.5k tokens
  preview?: TPreview;                   // 表格仅返回 schema + top-N + 聚合统计
  cursor?: string | null;               // 未返回完的翻页游标
  as_of: string;
  provenance: {
    source: string;
    available_at?: string;
    derived_from?: string;
    untrusted?: boolean;                // 外部抓取内容强制标 true
  };
}

export interface AciErr {
  ok: false;
  kind:
    | 'E_DATA_MISSING'
    | 'E_NOT_FOUND'
    | 'E_PERMISSION_DENIED'
    | 'E_PIT_VIOLATION'
    | 'E_NEED_LOGIN'
    | 'E_INVALID_PARAMS'
    | 'E_RATE_LIMITED'
    | 'E_TIMEOUT';
  reason: string;                       // 简洁事实描述
  hint: string;                         // 下一步可执行的修正指引
  suggestions?: string[];               // 如拼错 series_id 返回最相近的 3 个合法 URI
  retryable: boolean;
}
```

- **大结果句柄化**：超过 1.5k tokens 的网页正文、XHR JSON 或明细序列自动落盘至 `ws://artifacts/<id>`，返回 `handle + summary + cursor`，Agent 按需切片 `read`，避免上下文爆炸。
- **缓存与幂等**：读/计算缓存键 `(tool, normalized_params, as_of, data_version)`；写与外部动作强制带 `idempotency_key`。

---

## 8. JEV 统一决策层（`DecisionModelV4` Provider）

通过 [decision-port.ts](../../packages/core/src/llm/decision-port.ts) 适配 `ai@7` 标准的 `Experimental_DecisionModelV4` Provider，将系统内所有**离散控制流决策**统一收口到 `decide()`，不再让主 LLM 慢速吐 JSON 做分支判断。

### 8.1 接管的决策点清单

| 决策点 | 题型 | 说明 |
| --- | --- | --- |
| 蜂群任务分派 | `choice` | 决定将子研究问题路由给哪个研究单元或主体角色 |
| 黑板 / Brainstorm 晋升预分拣 | `choice` | 分拣为 `approve_candidate / conflict_keep / reject / need_human` |
| R3 跨主体冲突分类 | `choice` | 精准区分 `fact / direction / preference`（替代现有仅按定级是否相同判断） |
| 探索停止判定 | `boolean` | 带概率判断当前证据是否充分，决定继续深挖还是收敛汇总 |
| HITL 升级判定 | `boolean` | 判断该步动作或不确定性是否需触发 `ask_human` |
| OSINT 抓取相关性过滤 | `score` | 过滤低相关网页/命中片段，不让噪音进入主上下文 |
| 动态 UI 模板路由 | `choice` | 在对比表、时间线、传导链、证据卡等视图模板间择优 |
| R2 主张语义核验 | `choice` | `confirmed / refuted / uncertain` |
| Brainstorm 群聊发言主持 | `choice` | 决定下一位发言角色或是否触发反方质询/收敛 |

### 8.2 四条治理硬约束

1. **安全回退语义**：JEV 不可用或超时统一返回 `undecided`（交人工审核或走保守默认分支），绝不因证据非空即判 `confirmed`。
2. **低置信度升级**：概率低于配置阈值时自动升级主 LLM 复核或进入本地人审收件箱；JEV 概率仅用于控制流，**严禁**当作金融风险数值展示。
3. **置信度推导修正**：[orchestrator.ts:445](../../packages/core/src/agents/orchestrator.ts#L445) 不再采信 LLM 自评 `confidence`，统一改为由 JEV 决策概率 + 证据覆盖度确定性推导。
4. **可重放与独立消融**：每次 `decide()` 的题目、选项、概率与模型版本全部落盘并按输入哈希缓存；消融实验将「JEV 决策层开/关」列为独立实验臂。

---

## 9. 多 Agent 交流协议与半透膜 Brainstorm

### 9.1 生产链路：委派 + 强类型黑板 + 固定回合辩论

- **会话内任务委派（不私聊）**：主 Agent 通过 `task(brief)` 启动独立上下文子 Agent（仅授予角色对应的最小工具集与 `info_permissions`）。子 Agent 结束时必须返回结构化 `SubagentReport`：
  ```ts
  export interface SubagentReport {
    task_id: string;
    role: string;
    summary: string;                    // 硬限字数上限，避免转述失真
    claims: Array<{ text: string; claim_type: 'numeric' | 'directional' | 'text'; evidence_uris: string[] }>;
    open_questions: string[];
    artifacts: string[];                // 写进工作区的 ws:// 句柄列表
  }
  ```
- **跨研究单元强类型黑板**：多研究单元（多蜂群）仅通过结构化 `BlackboardEntry` 交换信息，支持按主题订阅（`find bb://...`）与提案写入（`propose`）：
  ```ts
  export interface BlackboardEntry {
    id: string;
    kind: 'claim' | 'evidence' | 'question' | 'task' | 'contradiction' | 'hypothesis';
    scope: AgentSession['scope'];
    content: string;
    evidence_uris: string[];
    provenance: { session_id: string; role: string; agent_id: string; proposed_at: string };
    as_of: string;
    max_source_as_of: string;           // PIT 硬防线：全部引用证据的最大可用时点
    visibility: string[];               // 对应 roles.json 的 info_permissions 标签
    status: 'candidate' | 'promoted' | 'conflict_kept' | 'rejected';
    jev_triage?: { choice: string; confidence: number; model: string };
  }
  ```
- **R2 / R3 / R4 固定回合辩论**：跨主体事实与方向分歧在黑板上开固定线程，按严格状态机流转：**质疑 → 回应 → JEV 冲突分类 → 工具重算/证据等级仲裁**（设置最大轮数上限，偏好分歧并列保留）。

### 9.2 独立 Brainstorm 群聊页（读共享 · 写沙箱）

为满足开放式跨领域头脑风暴与多视角碰撞，单设独立 **Brainstorm 群聊页**，采用**「半透膜模型（Read-Shared / Write-Sandboxed）」**：

- **读侧全局共享（不失忆）**：群聊中的参与角色可直接从活跃研究单元拉入，携带各自来源研究单元的会话记忆、工作区结论与全局黑板上下文（仍受各自角色 `info_permissions` 与 `pit_strict` 规则过滤），避免空壳角色盲聊。
- **写侧严格沙箱隔离（不污染）**：群聊支持 Agent 间自由消息与点对点追问，但一切发言、推断与临时共识全部落入 Brainstorm 沙箱，统一标记为 `hypothesis` 级别，**绝不自动写入正式黑板、L2 Wiki 或论文证据池**。
- **防发散与防附和机制**：
  - 由 JEV 主持发言顺序，并强制执行最大轮数与 token 预算上限；
  - 默认内置 1 名**「反方 / 魔鬼代言人」**角色，专职挑战共识盲点与无证据跳跃；
  - 工具调用仍受 `default_deny` 门卫约束。
- **半透膜晋升路径**：用户或 Agent 选中群聊中的有效洞见发起「提为提案」→ 强制绑定 `ev://` / `kb://` / `web://` 证据 → JEV 预分拣 → 进入桌面端本地人审收件箱 → 人工批准后方晋升为正式黑板条目或 L2 Wiki。

---

## 10. 统一动态 UI 与全 App AI-Native Copilot

### 10.1 OpenUI × A2UI 融合（协议层封死 LLM 产数值）

- **统一渲染器与目录**：以 `@openuidev/react-lang` 为唯一流式组件渲染引擎，全部生成式界面组件统一收口于 [packages/design-system/src/a2ui](../../packages/design-system/src/a2ui/index.tsx)（`Card`、`MetricCard`、`RiskBadge`、`EvidenceCard`、`ConflictCard`、`TransmissionChain`、`ConfirmActionCard` 等），执行白名单 + Zod fail-closed + `ref("ev_xxx")` 数值引用校验。
- **双源归一**：确定性代码（R5 决策卡、工具详情、审批卡）直接产出结构化 JSON；LLM 在流式回复中输出 `openui-lang` 代码块（兼顾流式体验与低 token）；两条路径汇入同一校验与渲染树。
- **数值引用强约束**：组件中一切数值字段（如 `MetricCard.value`、`delta`）**只接受证据句柄引用 `ref("ev_xxx.field")`**，由前端从当前会话证据池解析真实数值、单位与 `as_of`，点击直达证据抽屉。若 LLM 填入字面数字，校验器直接拒收或强制降级渲染为灰色「未核验文本」。

### 10.2 全 App AI-Native Copilot

- **全视图结构化登记**：全部空间（AI 工作台、态势、研判、研究、资料库、Brainstorm 群聊、诊断、设置）及侧舱/抽屉统一通过 `useViewContext` 登记 `ViewContext`，并在 CI/lint 中检查未登记页面：
  ```ts
  export interface ViewContext {
    space: string;
    route: string;
    title: string;
    as_of: string;
    resources: string[];                // 屏幕上正在展示的对象 URI，如 ["run://...", "ev://...", "series://..."]
    selection: {
      kind: 'row' | 'range' | 'evidence' | 'dimension' | 'text';
      uri?: string;
      range?: [string, string];
      text?: string;
    } | null;
    visible_range?: { start: string; end: string };
    actions: string[];                  // 当前视图可触发的命令 ID
  }
  ```
- **推拉结合省上下文**：每轮对话自动附带约 **150 tokens 的 `ViewContext` 轻量摘要**（空间、标题、当前选中对象 URI）；需要页面完整指标、筛选条件或证据明细时，Agent 通过 `read("view://current")` 或 `read("ev://...")` 按需拉取。
- **与 `Cmd+K` 共用同一命令表**：所有桌面 UI 动作（`ui.navigate`、`ui.set_as_of`、`ui.open_evidence`、`ui.highlight_range`、`ui.open_brainstorm`、`ui.start_investigation`、`ui.trigger_collect` 等）注册在同一张带风险等级（`L0`/`L1`/`L2`）的命令表中。`L0`（只读/导航/高亮）由 Copilot 直接执行；`L1`/`L2`（写数据、触发抓取、外部通知）一律走 `ask_human` 审批卡。
- **视觉截图兜底**：Electron `capturePage` 仅作为需要识别图表几何形态或网页渲染异常时的按需工具（不默认开启，且不把截图里的识别数字作为正式证据）。

---

## 11. Prompt / Skill Registry、沉淀分层与统一召回

### 11.1 Prompt / Skill Registry（D5）

```text
configs/
├── prompts/
│   ├── registry.yaml          # id / version / owner / variables / compose / target / eval_suite
│   └── fragments/
│       ├── base/*.md          # 身份、零 Mock、数值禁令、不可信数据隔离
│       ├── domain/*.md        # 跨境金融、OSINT 溯源、PIT 纪律、证据等级
│       ├── role/*.md          # regulator / institution / investor / devils_advocate
│       └── task/*.md          # r0 / r2 / r4 / summarize / suggest / consolidate / brainstorm
└── skills/
    ├── research-design/SKILL.md
    ├── osint-verification/SKILL.md
    ├── evidence-review/SKILL.md
    └── ...
```

- **Prompt 是数据，不是代码**：所有 system prompt 统一由 `configs/prompts/registry.yaml` 管理，禁止在业务代码中内联硬编码；组合顺序固定为 `base → domain → role → task → output schema`；变量强类型，缺变量直接失败。
- **Skills**：遵循 Agent Skills 标准（`SKILL.md` + 可选模板），由 Harness 按任务语义渐进加载，并纳入 `harness_fingerprint`。
- **门禁**：`pnpm prompts:lint` 校验变量、引用与 owner；`pnpm prompts:test` 跑渲染、硬约束断言与离线重放评测，本地可用 `--check` 比对不入库的渲染快照。

### 11.2 沉淀分层与本地收件箱闸门（D6）

将现有定量绩效复盘（Rust `reflection.deep`）与跨会话知识沉淀拆名为 **`reflection`** 与 **`consolidate`**：

| 层级 | 内容 | 写入与闸门 | PIT 属性 |
| --- | --- | --- | --- |
| **L0 会话流** | 对话、ACI 工具轨迹、JEV 决策事件 | 自动追加（JSONL） | 绑会话 `as_of` |
| **L1 会话记忆** | 研究目标、证据化结论、未决问题 | 会话结束自动提炼写入 LanceDB | 强带 `available_at` |
| **L2 领域 Wiki** | 主体/资产/机制/情报档案（Markdown + frontmatter） | `consolidate` 或 `propose` 提交 → JEV 预分拣 → **本地收件箱人工批量批准** | 强制记录 `max_source_as_of` |
| **L3 全局事实/态势** | 时点化序列、态势快照、清洗后语料 | 仅 `cbr-kernel` 确定性工具 / curator 可写 | 强 PIT（`release_time`） |
| **Skills** | 可复用研究与 OSINT 流程 | 成功轨迹提炼 / GEPA 候选 → 评测闸门 + 本地收件箱批准 | 论文模式按指纹锁定 |

**`consolidate` 流水线**：读取近期会话轨迹与 `reflection` 事后绩效 → 产出 L1 摘要、L2 Wiki 补丁与 Skill 候选 → 去重与冲突检测（冲突并列保留，不强行覆盖）→ JEV 预分拣 → L1 自动落盘，L2/Skills 进桌面端本地待审收件箱（支持一键批量采纳/驳回与一键回滚）→ 重建 LanceDB 向量索引并写入 audit。

### 11.3 统一召回（`knowledge.recall`）

```ts
export interface RecallRequest {
  query: string;
  scope: 'session' | 'domain' | 'global';
  as_of: string;                        // Harness 强制注入
  pit_strict: boolean;                  // Harness 强制注入
  sources: Array<'session' | 'memory' | 'kb' | 'wiki' | 'skills' | 'blackboard' | 'situation' | 'series'>;
  mode: 'hybrid' | 'semantic' | 'keyword';
  limit: number;
  cursor?: string;
}

export interface RecallHit {
  uri: string;                          // 统一资源 URI，如 kb://chunk_... 或 wiki://...
  kind: RecallRequest['sources'][number];
  title: string;
  excerpt: string;
  score: number | null;
  available_at?: string;
  max_source_as_of?: string;
  derived_from?: string;
  provenance: Record<string, unknown>;
}
```

服务 `Cmd+K` 全局搜索、资料库检索、ACI `find` 动词与子 Agent 受限召回；统一经 `PermissionGate` 按 `info_permissions` 过滤来源与字段，并强制校验 `available_at <= as_of`（及 `pit_strict` 下的 `max_source_as_of <= as_of`）。

---

## 12. 原生层、Go 采集与 Chromium OSINT 沙箱

### 12.1 `cbr-kernel`（独立 Rust Sidecar）

- 维持独立进程与 [contracts/README.md](../../contracts/README.md) JSON-RPC 2.0 契约；不嵌入 `napi-rs`。
- **只读并发优化**：将 DuckDB 只读查询、LanceDB 检索与无状态数值工具改为内部只读并发连接/任务池，写操作保持单写者串行，消除多工具并行调用排队阻塞。
- **契约加固**：`kb.search` 与 `tools.invoke` 缺失 `as_of` 时显式返回 `E_INVALID_PARAMS`；新增序列目录模糊匹配（供 `AciErr.suggestions` 使用）与 `db.query` 聚合/分页参数。
- **可选扩展**：若未来真出现超大规模矩阵/行情传输瓶颈，在 UDS 通道上增加二进制 Arrow IPC 帧，无需放弃进程隔离。

### 12.2 `cbr-collector`（独立 Go Sidecar，复用现有采集器）

- [services/collector](../../services/collector/README.md) 负责 35 源台账、五态探测、编码探测、多表 XLSX/ZIP Inbox 清洗与公开数据源抓取；更新随桌面端安装包统一分发。
- 在现有进程架构内增量扩展静态 OSINT 抓取、多源并发限流、代理转发、不可信 HTML/PDF/Feed 解析、敏感字段脱敏与规则引擎。
- 维持独立进程，零接触 LLM 密钥，不直接写业务库。

### 12.3 Electron 内置 Chromium OSINT 沙箱（渐进双态）

充分释放纯桌面端内置 Chromium 红利，补齐 Go 静态抓取无法覆盖的现代 Web 情报与登录态金融站点：

- **阶段一（后台无头捕获 + 隔离登录窗）**：
  - 在 Main 管理独立 `session.fromPartition('persist:osint')` 的无头 `BrowserWindow` / `WebContents`，**零 preload**、全拒浏览器权限、与主工作台完全隔离；
  - 通过 Chromium `webRequest` 与 DevTools Protocol（`Network` / `Page` / `DOM` 域）捕获 SPA 渲染后 DOM、Readability Markdown、真实 XHR/JSON 响应与关键图表截图——覆盖大多数动态站点，大幅减少安装系统根证书做外部 MITM 代理的脆弱性；
  - 遇到 `need_login` 站点或需人工核查页面时，由 `ask_human` 弹出该隔离分区的可见子窗让用户亲自登录，Cookie 仅保留在 `persist:osint` 分区内供后续抓取复用。
- **阶段二（内嵌分屏协同浏览）**：
  - 将隔离分区升级为工作台内嵌 `WebContentsView` 分屏，用户与 Agent 共享同一沙箱页面视图，选中网页段落即可直接转为 `web://snap/...` 证据句柄并进入研判或 Brainstorm。

---

## 13. Agent 优化与评测闭环（GEPA / DSPy + 指纹锁）

### 13.1 轨迹录制与离线确定性重放

- 每次运行（研判、探索、Copilot、Brainstorm）将完整 LLM 请求/响应、ACI 工具入出参、JEV `decide()` 结果按输入哈希录制为 JSONL 轨迹。
- CI 与本地回归支持离线确定性重放（零 LLM 费用、零网络抖动）。

### 13.2 评测集与双层指标门禁

评测任务集覆盖四类核心场景：① 5 大历史危机档案 × 三主体（论文核心）；② OSINT 采集任务（含动态渲染与 `need_login` 桩）；③ 全 App Copilot 页面问答与命令触发；④ Brainstorm 群聊转提案。

| 指标层 | 门禁项 | 判定标准 |
| --- | --- | --- |
| **硬门槛（一票否决）** | PIT 未来泄漏数 | 必须 `= 0` |
| **硬门槛（一票否决）** | LLM 自产数值数（含 OpenUI 字面数字） | 必须 `= 0` |
| **硬门槛（一票否决）** | 正式 `claim` 证据绑定率 | 必须 `= 100%` |
| **硬门槛（一票否决）** | 越权工具/信息访问数 | 必须 `= 0` |
| **软指标（趋势不回退）** | 工具选准率、平均完成步数、单次 token / 延迟、提案采纳率、JEV 置信度分布 | 相对基线不得显著退化 |

### 13.3 现成 GEPA / DSPy 离线优化与 `harness_fingerprint`

- **不手造优化器轮子**：纯 TypeScript 栈直接接入 **`@ax-llm/ax`**（TS 版 DSPy，原生内置 `optimize()` GEPA 反射式帕累托优化，并支持序列化优化产物），按需兼容离线 Python `dspy.GEPA` 脚本。
- **离线只产提案**：GEPA 针对失败轨迹与自然语言评测反馈演化 `configs/prompts/` 片段与 Skill 指令，产出候选补丁 → 必须完整通过上述评测集（硬门槛全过 + 软指标不回退）→ 经人工确认后方合并上线。
- **论文可复现指纹**：每张 `DecisionCard` 强制写入 `harness_fingerprint`：
  ```ts
  export interface HarnessFingerprint {
    prompt_registry_hash: string;
    model_slots: Record<string, { provider: string; model: string }>;
    jev_version: string | null;
    tool_registry_version: string;
    active_skills_hash: string;
    pit_strict: boolean;
  }
  ```
  消融实验锁定 `harness_fingerprint`，保证同一实验配置跨时间完全可复现。

---

## 14. 安全与硬约束清单

- **桌面端双分区安全基线不回退**：安全域 A（`cbr-app://local`）保持 `sandbox`、`contextIsolation`、`nodeIntegration: false`、权限全拒、严格 CSP 与导航按源精确比对；安全域 B（`persist:osint`）**零 preload**、无内部 IPC、永不接触 `safeStorage` 密钥。
- **权限默认拒绝**：新增 ACI 动词、领域工具或 UI 命令同步更新 [configs/roles.json](../../configs/roles.json) 的 `tool_permissions` / `info_permissions`（`default_deny = true`）。
- **不伪造数据**：缺失显式返回 `E_DATA_MISSING`，绝不补 0、均值或插值；JEV 不可用统一回退 `undecided`。
- **LLM 不产数值**：所有数值由 `cbr-kernel` 回填；动态 UI 数值字段仅接受 `ref("ev_xxx")`，协议层阻断字面数字。
- **PIT 零泄漏**：`as_of` 与 `pit_strict` 仅由 Harness 注入；历史回放/论文模式强制 `max_source_as_of <= as_of`。
- **不可信输入隔离**：`cbr-collector` 与 Chromium 沙箱产出全部标注 `untrusted: true`，经脱敏与提示词注入分隔符后进入上下文；不直接写业务库、不接触密钥。

---

## 15. 参考

- [Anthropic: Building effective agents](https://www.anthropic.com/research/building-effective-agents)
- [Vercel AI SDK v7 (`ToolLoopAgent` / `DecisionModel`)](https://ai-sdk.dev/docs)
- [LangGraph JS Persistence & Interrupts](https://docs.langchain.com/oss/javascript/langgraph/persistence)
- [OpenUI (`@openuidev/react-lang`)](https://github.com/thesysdev/openui)
- [Ax (`@ax-llm/ax`) — TypeScript DSPy & GEPA](https://axllm.dev/)
- [Electron Process Model (`utilityProcess` / `MessagePortMain`)](https://www.electronjs.org/docs/latest/tutorial/process-model)
- [Electron Security & Session Partitions](https://www.electronjs.org/docs/latest/tutorial/security)
- [DeepSeek Function Calling](https://api-docs.deepseek.com/news/news0725/)
