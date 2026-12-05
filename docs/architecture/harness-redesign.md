# Agent Harness 重构设计 v2（研究单元 · ACI · 双轨编排 · 纯桌面底座）

- 日期：2026-12-05
- 版本：v2.0（经架构评审修订；取代 v1 草案中的 Deep Agents、`napi-rs` 同进程与全量砍 Go 方案）
- 状态：已冻结（Phase 0 起按本文实施）；**实施进度见 §18**
- 取代关系：本文补充 [final-design.md](final-design.md) 的进程划分、交互协议与前端空间设计，不改变 R0–R5 的业务语义、三主体口径与核心硬约束。

---

## 1. 背景与定位

### 1.1 产品演进定位

CBR-MAW 是**纯桌面端（Electron）本地优先应用**，不考虑 Web 端多用户部署。系统从「跨境金融风险研判与学术实验工作台」演进为**通用开源情报（OSINT）与多领域自动化研究底座**，同时将「跨境金融风险研判 + R0–R5 论文消融实验」保留为最高可控性、可审计、可复现的核心垂直轨道。

### 1.2 当前实现的结构性缺口

1. **会话只是聊天线程**。`AgentSession` 仅有基础元数据；[case.ts](../../apps/web/src/store/case.ts)（`asOf`、`analysisMode`、`currentCard`、`inspectedEvidence`）、[run.ts](../../apps/web/src/store/run.ts)（`runEvents`、`chatTurns`）与 [pageContext.ts](../../apps/web/src/store/pageContext.ts) 都是全局单例，切换会话不隔离研究状态。
2. **态势缺少「统一 + 细化」的表达**。态势页只按全局 `as_of` 查询，缺少会话级研究切面与派生指标溯源。
3. **Harness 两张皮且工具对 Agent 不友好**。研判走固定流水线，对话走单 Pi Agent（且因网关不解析原生 tool-calling 导致 `<｜｜DSML｜｜...>` 泄漏，被关闭全部原生工具与 skills）；底层 [tools/mod.rs](../../services/kernel/src/tools/mod.rs) 与 [lib.rs](../../services/kernel/src/lib.rs) 存在缺省 `as_of`（默认当前时间或 `9999-12-31`）的 PIT 隐患、缺少序列发现手段、报错不可自纠错、原始大结果直接回传。
4. **AI 上下文、动态 UI 与决策层割裂**。7 个空间仅 3 个登记了纯文本摘要，无对象 URI 与双向操控能力；A2UI（[a2ui-catalog](../../packages/a2ui-catalog/src/index.ts)）与 OpenUI（[openui.tsx](../../apps/web/src/features/ai/openui.tsx)）两套并存，且 OpenUI 允许 LLM 直接输出字面数字，违反「LLM 不产数值」硬约束；JEV 仅用于 R2 核验且不可用时默认判 `confirmed`。
5. **Prompt、沉淀与评测缺少闭环**。Prompt 散落在 `configs/prompts/`、`pi-harness.ts`、`chat.ts`、`app.ts` 四处；`/api/agent/dream` 实际运行定量复盘 `reflection.deep`，跨会话沉淀与评测门禁尚未建立。

本文的目标是把系统升级为：**纯桌面端双安全域、会话即研究单元、ACI 工具体验第一优先级、论文/探索双轨解耦、全 App AI-Native Copilot、JEV 统一决策层、半透膜多 Agent 协作与 GEPA 评测优化闭环**。

---

## 2. 目标与非目标

### 目标

- **会话即研究单元**：承载领域范围、研究时钟与 PIT 模式、研判上下文、工作区与记忆命名空间。
- **态势全局统一**：全局宏观快照唯一且只读；会话细化仅产出带 `derived_from` 溯源的派生视图。
- **ACI 工具体验第一优先级**：让 Agent 调用领域工具像使用 `write / grep / edit` 一样正交、可分页、可自纠错、带句柄溯源。
- **双轨 Harness 解耦**：论文 R0–R5 保持纯确定性引擎（零黑盒 Prompt）；上层开放式研究与 OSINT 采用仓库已有的 **Vercel AI SDK v7 `ToolLoopAgent` + 纯 LangGraph `StateGraph`**，放弃 `deepagents` 黑盒与 Pi。
- **全 App AI-Native 与统一动态 UI**：合并 OpenUI 与 A2UI 为一套白名单目录（数值属性仅接受证据引用 `ref()`）；全部空间接入结构化 `ViewContext` 并与 `Cmd+K` 共用命令表。
- **JEV 统一决策层**：封装为 `ai@7` `DecisionModelV4` Provider，接管全部离散控制流决策并可重放消融。
- **多 Agent 协作 + 半透膜 Brainstorm**：生产链路走结构化委派与强类型黑板；独立群聊页实现「上下文读共享、产出写沙箱」。
- **双模式 PIT 隔离与可控沉淀**：严格按 `max_source_as_of <= as_of` 防止跨会话未来泄漏；桌面端本地收件箱批量审核 L2/Skills/黑板提案。
- **独立进程稳态 + Electron 内置 Chromium 优势**：`cbr-core`（Rust）与 `cbr-net`（Go）均保持独立 Sidecar，新增独立安全分区的 Chromium OSINT 捕获层。
- **GEPA / DSPy 离线优化与评测门禁**：基于现成库离线演化 Prompt/Skill 提案，所有改动经离线重放评测硬门槛与人审后晋升；决策卡记录 `harness_fingerprint`。

### 非目标

- 不改变 R0–R5 的裁决语义、三主体口径与 FR-11 行动映射损失计算规则。
- 不允许 LLM 直接产出数值；数值仍由确定性工具计算并经证据句柄回填（含动态 UI）。
- 不考虑 Web 多用户部署；不为了 Web 兼容而在桌面端维持双套前端业务传输层。
- 不把 `cbr-core` 用 `napi-rs` 塞入 Node 同进程，也不重写现有 7,013 行稳定 Go 采集器。
- 不引入云端强制存储依赖；桌面端保持本地优先。

---

## 3. 决策总览

| 编号 | 决策 | 结论 |
| --- | --- | --- |
| D0 | 产品形态 | 纯 Electron 桌面应用；通用 OSINT 与多领域自动化研究底座 + 金融风控/论文高可控垂直轨道 |
| D1 | 会话本体 | 会话 = 研究单元（`scope / as_of / pit_strict / workspace / thread`） |
| D2 | 态势边界 | 全局快照唯一只读（`as_of + data_version`），会话切面强制带 `derived_from` |
| D3 | Harness 底座 | **双轨解耦**：`ai@7` `ToolLoopAgent` + 纯 LangGraph `StateGraph` + 薄 JSONL Checkpointer；弃 `deepagents` 与 Pi |
| D4 | 会话内拓扑 | 论文轨道走纯确定性 R0–R5 图；探索轨道走 Supervisor + `task(brief)` 结构化委派 |
| D4b | 会话间拓扑 | 生产链路走多蜂群 + 强类型黑板；独立 **Brainstorm 群聊页**采用「读共享、写沙箱」半透膜模型 |
| D4c | 黑板与晋升 | 提案制 + JEV 预分拣 + 桌面端本地收件箱批量审核；冲突并列保留；态势永只读 |
| D5 | Prompt / Skill 管理 | Registry 数据化 + 片段固定序组合 + lint/快照；Skills 按 Agent Skills 标准渐进加载 |
| D6 | 沉淀分层与 PIT | L0–L3 + Skills；拆名定量复盘 `reflection` 与沉淀 `consolidate`；强锁双模式 PIT（`max_source_as_of <= as_of`） |
| D7 | 统一召回 | 统一 `knowledge.recall`（ACI `find` 底座），UI 与 Agent 共用，强制 PIT 与 `info_permissions` 过滤 |
| D7b | 原生与采集层 | `cbr-core` 保留独立 Rust Sidecar（真崩溃隔离 + 只读并发池）；`cbr-net` 保留并演进现有 Go 进程，**不做 `napi-rs`，不砍 Go** |
| D8 | 前端状态边界 | 完整会话态按 `session_id` 隔离；全局态势快照、收件箱、导航/偏好、监控通知保持全局 |
| D11 | Sidecar IPC | 复用 JSON-RPC 2.0（stdio / UDS 均可）；若未来确有大表瓶颈，在 UDS 上扩展二进制 Arrow 帧 |
| D12 | 桌面进程拓扑 | `Main` 极薄；`utilityProcess` 承载唯一业务中心（含 Agent、Monitor、Steward），经 `MessagePort` 直连 Renderer |
| D13 | 首个切片 | 研究单元骨架 + ACI 8 动词与网关 Function Calling 实测闭环 |
| D14 | Chromium 沙箱层 | 利用 Electron 内置 Chromium 独立分区（零 preload）做 JS 渲染、XHR 捕获与 `need_login` 登录态；渐进演进为内嵌分屏 `WebContentsView` |
| D15 | ACI 协议 | 8 个常驻正交动词 + 统一资源 URI + `toolSearch` 按需加载领域计算；`as_of`/权限由 Harness 强制注入；句柄分页 + 自纠错报错 |
| D16 | JEV 决策层 | 封装为 `ai@7` `DecisionModelV4` Provider 接管全部离散控制流；不可用回退 `undecided`；全量留痕可重放 |
| D17 | 动态 UI 统一 | 以 OpenUI（`@openuidev/react-lang`）为统一渲染器承接 A2UI 白名单目录；数值属性只接受 `ref("ev_xxx")` |
| D18 | 全 App Copilot | 全视图 `useViewContext`（lint 门禁防漏）+ ~150 token 摘要推送 + `read view://current` 按需拉取 + 与 `Cmd+K` 共用命令表 |
| D19 | 优化与评测闭环 | 轨迹录制离线重放 + 硬门槛一票否决 + `@ax-llm/ax`（TS GEPA/DSPy）离线生成优化提案 + 决策卡写入 `harness_fingerprint` |
| D20 | 契约版本与网关兼容 | 契约直升 **`2.0.0`**（破坏性清理旧接口，不做旧会话/历史 trace 自动迁移）；网关原生 `tool_calls` 优先，对内网网关挂 `ai@7` `wrapLanguageModel` 轻量 DSML 解析中间件兼容 |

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
│  ├─ JSONL Checkpointer + 轨迹录制器            │  │ · 后续演进：内嵌分屏 WebContentsView│
│  └─ 后台常驻：MonitorService + Data Steward    │  └──────────────────────────────────┘
│       （低优先级队列：交互优先，后台可降级）     │
└──────────┬─────────────────────────┬──────────┘
           │ JSON-RPC 2.0 (stdio/UDS)│ JSON-RPC 2.0 (stdio/UDS)
┌──────────▼────────────────────┐  ┌─▼────────────────────────────────────────┐
│ cbr-core（独立 Rust Sidecar）  │  │ cbr-net（独立 Go Sidecar，演进现有采集器） │
│ DuckDB + LanceDB + fastembed  │  │ 35 金融源台账 · 五态探测 · Inbox 清洗      │
│ 9 确定性工具 · PIT · 黄金哈希  │  │ 静态 OSINT 抓取 · 代理 · 脱敏 · 规则引擎   │
│ 内部只读并发池 · 唯一写者      │  │ --selfupdate 自更新 · 零密钥 · 不写业务库  │
└───────────────────────────────┘  └──────────────────────────────────────────┘
```

### 职责与崩溃隔离边界

- **Main 极薄**：仅管窗口、原生菜单、`safeStorage`、`utilityProcess` 守护、系统通知与安全域 B 的生命周期；启动时建立 `MessageChannelMain` 将两端口分别交给 Renderer 与 `utilityProcess`，业务数据流不经过 Main。
- **Renderer 永不直连 Sidecar 或外部网**：所有工具调用、证据、审批、UI 命令回执全部经 `MessagePort` 与 `utilityProcess` 交互；权限门卫仅此一处。
- **`cbr-core` 保持独立进程（真崩溃隔离）**：DuckDB（C++ bundled）与 fastembed（ONNX Runtime C++）的 segfault / `abort()` / OOM 无法被 Rust `catch_unwind` 截获；独立进程确保内核异常绝不拖垮多路复用的 `utilityProcess`，并保留干净的 `switchWorkspace`（教程演示库 ↔ 真实工作区）与 WAL checkpoint 释放能力。
- **`cbr-net` 保持独立 Go 进程**：保留并直接演进现有 7,013 行经过回归验证的 Go 采集器（含中文脏表清洗与 `--selfupdate`），避免无产品增量的全量重写；它只处理不可信网络/文件输入，返回脱敏结构化结果，绝不接触 LLM 密钥，绝不写 DuckDB。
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

### 5.3 态势统一与会话细化

- **`SituationSnapshot`**：`snapshot_id / as_of / data_version / cfsi / dims / missing_dims / coverage / level / computed_at`。全局唯一，任何会话或 Agent 不可修改。
- **`SituationFocus`**：`subjects[] / indicators[] / horizons[] / baseline?`。服务端用 `cbr-core` 确定性工具计算会话派生指标，强制写入 `derived_from = snapshot_id`。
- 缺失维度按 `E_DATA_MISSING` 显式失败，绝不填 0、均值或插值。

### 5.4 双模式 PIT 防未来硬隔离

为彻底解决「实时 OSINT 沉淀污染历史回放 / 论文消融」的矛盾，所有跨会话资产强制携带 **`max_source_as_of`**（取全部引用证据的最大可用时点）：

- **历史回放 / 论文模式（`pit_strict = true`）**：
  - 自动屏蔽实时全局黑板，硬拒绝一切 `max_source_as_of > session.as_of` 的 L2 Wiki、Skill、黑板条目与记忆（宁缺勿泄）；
  - 默认 `recall_scope = 'session'`，仅可检索时点前静态知识语料与当前会话产生的工作区证据。
- **实时研究模式（`pit_strict = false`，`as_of = now`）**：
  - 允许读取全局只读态势、正式黑板、演进式 L2 Wiki 与 Skills，并向黑板与沉淀收件箱提交提案。

---

## 6. 双轨 Harness 设计

### 6.1 底座选型与退场决策

- **弃用 Pi 与 `deepagents`**：`deepagents` 的内置英文系统提示词与默认文件/规划工具无法在不退回底层的前提下干净剥离，会与 D5 Prompt 数据化、`default_deny` 门卫及论文消融可控性直接冲突，且会引入第二套 LLM SDK。
- **全仓统一一套 LLM SDK + 图调度**：
  - **模型与 Agent 循环**：直接复用仓库已安装的 **Vercel AI SDK v7（`ai@^7`）** + 现有 [SlotRouter](../../packages/core/src/llm/slot-router.ts)，使用 `ToolLoopAgent`（`prepareStep` 动态鉴权/裁剪、`stopWhen`、原生工具审批、`pruneMessages` 上下文压缩、`toolSearch` 渐进工具发现）。
  - **有状态图与持久恢复**：仅引入 **`@langchain/langgraph`** 的 `StateGraph` 与 `interrupt` 原语，编排 R0–R5 确定性研究图与跨会话多蜂群 DAG；**自定义极薄 JSONL `BaseCheckpointSaver`**（沿用 [store.ts](../../apps/server/src/agent/store.ts) 纯文本原子落盘思路，规避 `better-sqlite3` 的 Electron C++ ABI 重建与 `node:sqlite` 版本风险）。
  - **网关兼容策略**：优先使用标准 OpenAI 原生 `tool_calls`；Phase 0 实测当前内网兼容网关（`DEEPSEEK_BASE_URL`），若网关仍透出 `<｜｜DSML｜｜...>` 原始标记，则在 `ai@7` `wrapLanguageModel` 中挂载一层轻量 DSML 解析中间件将其规整为标准 `tool-call` 流，既兼容现有内网网关不阻塞开发，又对标准官方接口零额外损耗。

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
| `web://snap/<snap_id>` | 网页/XHR/截图捕获快照 | 经 `cbr-net` 或 Chromium 沙箱落盘并脱敏 |
| `view://current` | 当前桌面窗口结构化 `ViewContext` | 供 Copilot 读取完整页面与选区对象 |
| `run://<run_id>` | 历史研判决策卡与事件轨迹 | 只读回溯 |

### 7.2 八个常驻正交动词 + 按需工具发现

Agent 默认上下文中只常驻 8 个通用动词（固定 token 极低）；9 个确定性计算工具（`risk_measure`、`systemic_risk`、`capital_flow`、`funding_cost`、`scenario`、`forecast`、`knowledge_search`、`dimension_dispersion`、`capital_linkage`）以及后续扩展的 OSINT 解析工具通过 `ai@7` `toolSearch` + `prepareStep` 按需加载其完整参数 Schema：

| 动词 | 核心职责 | 关键入参（不含 `as_of`/权限） |
| --- | --- | --- |
| `find` | 跨资源发现与混合召回（底层对接 `knowledge.recall` 与序列目录） | `query`, `targets[]`（URI 前缀）, `mode`, `limit`, `cursor?` |
| `read` | 按 URI 或句柄切片读取（含 `view://current`、大表翻页、网页快照分块） | `uri`, `offset?`, `limit?`, `fields?`, `cursor?` |
| `compute` | 调用已加载的确定性工具或会话态势派生计算，产出 `ev://` 句柄 | `tool`, `params`, `idempotency_key?` |
| `fetch` | 发起外部抓取（`static` 走 Go `cbr-net`，`browser` 走 Chromium 沙箱捕获 DOM/XHR/截图） | `url`, `mode`, `extract?`, `capture_xhr?` |
| `note` | 创建、追加或精准局部编辑会话工作区文件（`ws://`） | `path`, `op` (`write`/`append`/`patch`), `content` |
| `cite` | 将草稿主张绑定到 `ev://` / `kb://` / `web://` 并实时核验引用合法性 | `claim_text`, `claim_type`, `evidence_uris[]` |
| `propose` | 向正式黑板或本地 L2 Wiki / Skill 收件箱提交带溯源提案 | `target` (`blackboard`/`wiki`/`skill`), `kind`, `payload`, `evidence_uris[]` |
| `ask_human` | 触发桌面端 HITL 审批卡（写操作 / `need_login` 弹登录窗 / L2 高风险动作） | `reason`, `action_preview`, `risk_level` (`L1`/`L2`) |

> **上下文硬注入规则**：`as_of`、`pit_strict`、`session_id`、`role_id` 全部由 Harness 从运行态注入，不向模型暴露字段；同时修改 [services/kernel/src/lib.rs](../../services/kernel/src/lib.rs) 让 `kb.search` 与 `tools.invoke` 缺少 `as_of` 时直接报 `E_INVALID_PARAMS`，消灭缺省值兜底。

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

把现有 [jev.ts](../../packages/core/src/llm/jev.ts) 封装为 `ai@7` 标准的 `DecisionModelV4` Provider，将系统内所有**离散控制流决策**统一收口到 `decide()`，不再让主 LLM 慢速吐 JSON 做分支判断。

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

1. **修正回退语义**：彻底移除 [jev.ts:81-86](../../packages/core/src/llm/jev.ts#L81-L86) 中「不可用但证据非空即判 `confirmed`」的危险回退——JEV 不可用或超时统一返回 `undecided`（交人工审核或走保守默认分支）。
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

- **统一渲染器与目录**：以仓库已引入的 `@openuidev/react-lang` 为唯一流式组件渲染引擎，将 [packages/a2ui-catalog](../../packages/a2ui-catalog/src/index.ts) 的 12 个组件（`Card`、`MetricCard`、`RiskBadge`、`EvidenceCard`、`ConflictCard`、`TransmissionChain`、`ConfirmActionCard` 等）以 `defineComponent` 统一迁移并沿用白名单 + Zod fail-closed 校验；废弃原 [openui.tsx](../../apps/web/src/features/ai/openui.tsx) 中无校验的重复定义。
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

- **Prompt 是数据，不是代码**：彻底移除 `pi-harness.ts`、`chat.ts`、`app.ts` 中的内联 system prompt；组合顺序固定为 `base → domain → role → task → output schema`；变量强类型，缺变量直接失败。
- **Skills**：遵循 Agent Skills 标准（`SKILL.md` + 可选模板），由 Harness 按任务语义渐进加载，并纳入 `harness_fingerprint`。
- **门禁**：`pnpm prompts:lint` 校验变量、引用与 owner；`pnpm prompts:test` 跑快照、硬约束断言与离线重放评测。

### 11.2 沉淀分层与本地收件箱闸门（D6）

将现有定量绩效复盘（Rust `reflection.deep`，对应旧 `/api/agent/dream`）与新的跨会话知识沉淀正式拆名为 **`reflection`** 与 **`consolidate`**：

| 层级 | 内容 | 写入与闸门 | PIT 属性 |
| --- | --- | --- | --- |
| **L0 会话流** | 对话、ACI 工具轨迹、JEV 决策事件 | 自动追加（JSONL） | 绑会话 `as_of` |
| **L1 会话记忆** | 研究目标、证据化结论、未决问题 | 会话结束自动提炼写入 LanceDB | 强带 `available_at` |
| **L2 领域 Wiki** | 主体/资产/机制/情报档案（Markdown + frontmatter） | `consolidate` 或 `propose` 提交 → JEV 预分拣 → **本地收件箱人工批量批准** | 强制记录 `max_source_as_of` |
| **L3 全局事实/态势** | 时点化序列、态势快照、清洗后语料 | 仅 `cbr-core` 确定性工具 / curator 可写 | 强 PIT（`release_time`） |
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

### 12.1 `cbr-core`（独立 Rust Sidecar）

- 维持独立进程与 [contracts/README.md](../../contracts/README.md) JSON-RPC 2.0 契约；不嵌入 `napi-rs`。
- **只读并发优化**：将 DuckDB 只读查询、LanceDB 检索与无状态数值工具改为内部只读并发连接/任务池，写操作保持单写者串行，消除多工具并行调用排队阻塞。
- **契约加固**：`kb.search` 与 `tools.invoke` 缺失 `as_of` 时显式返回 `E_INVALID_PARAMS`；新增序列目录模糊匹配（供 `AciErr.suggestions` 使用）与 `db.query` 聚合/分页参数。
- **可选扩展**：若未来真出现超大规模矩阵/行情传输瓶颈，在 UDS 通道上增加二进制 Arrow IPC 帧，无需放弃进程隔离。

### 12.2 `cbr-net`（独立 Go Sidecar，演进现有采集器）

- 保留并直接演进 [services/collector](../../services/collector/README.md) 的 7,013 行 Go 代码（35 源台账、五态探测、编码探测、多表 XLSX/ZIP Inbox 清洗、AKShare 公开端点重写、`--selfupdate` 自更新）。
- 在现有进程架构内增量扩展静态 OSINT 抓取、多源并发限流、代理转发、不可信 HTML/PDF/Feed 解析、敏感字段脱敏与规则引擎。
- 维持独立进程，零接触 LLM 密钥，不直接写业务库。

### 12.3 Electron 内置 Chromium OSINT 沙箱（渐进双态）

充分释放纯桌面端内置 Chromium 红利，补齐 Go 静态抓取无法覆盖的现代 Web 情报与登录态金融站点：

- **Phase 1–2（后台无头捕获 + 隔离登录窗）**：
  - 在 Main 管理独立 `session.fromPartition('persist:osint')` 的无头 `BrowserWindow` / `WebContents`，**零 preload**、全拒浏览器权限、与主工作台完全隔离；
  - 通过 Chromium `webRequest` 与 DevTools Protocol（`Network` / `Page` / `DOM` 域）捕获 SPA 渲染后 DOM、Readability Markdown、真实 XHR/JSON 响应与关键图表截图——覆盖大多数动态站点，大幅减少安装系统根证书做外部 MITM 代理的脆弱性；
  - 遇到 `need_login` 站点或需人工核查页面时，由 `ask_human` 弹出该隔离分区的可见子窗让用户亲自登录，Cookie 仅保留在 `persist:osint` 分区内供后续抓取复用。
- **Phase 3（内嵌分屏协同浏览）**：
  - 将隔离分区演进为工作台内嵌 `WebContentsView` 分屏，用户与 Agent 共享同一沙箱页面视图，选中网页段落即可直接转为 `web://snap/...` 证据句柄并进入研判或 Brainstorm。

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
- **LLM 不产数值**：所有数值由 `cbr-core` 回填；动态 UI 数值字段仅接受 `ref("ev_xxx")`，协议层阻断字面数字。
- **PIT 零泄漏**：`as_of` 与 `pit_strict` 仅由 Harness 注入；历史回放/论文模式强制 `max_source_as_of <= as_of`。
- **不可信输入隔离**：`cbr-net` 与 Chromium 沙箱产出全部标注 `untrusted: true`，经脱敏与提示词注入分隔符后进入上下文；不直接写业务库、不接触密钥。

---

## 15. 迁移阶段与验收标准

### Phase 0：契约 v2.0.0、网关实测、Prompt 抽取与 Rust 小加固

- **契约直升 `2.0.0`（破坏性清理）**：将 `contracts/VERSION` 升级至 `2.0.0`；在 `contracts/` 与 `packages/contracts` 新增 `AgentSession` 研究单元扩展字段、`SituationSnapshot`、`SituationFocus`、`AciOk/AciErr`、`ViewContext`、`BlackboardEntry`、`RecallRequest/Hit`、`HarnessFingerprint`、`PromptManifest`；**直接下线旧 `/api/chat/stream` 等历史兼容接口，旧会话与历史 trace 不做自动迁移**，清零历史包袱。
- **内网网关 Function Calling 实测与兼容中间件**：在当前内网网关上实测并行 `tool_calls` 与流式中断；若原生通则直走，若仍透出 `<｜｜DSML｜｜...>`，在 `ai@7` `wrapLanguageModel` 落地轻量 DSML 解析中间件，并建立自动化冒烟用例。
- **Prompt Registry 抽取**：建立 `configs/prompts/registry.yaml` 与分层片段，移除 `pi-harness.ts`、`chat.ts`、`app.ts` 内联 prompt；落地 `pnpm prompts:lint`。
- **Rust 内核小改动（`dev` profile 编译验证）**：在 `services/kernel` 封堵 `kb.search` 与 `tools.invoke` 缺省 `as_of` 兜底（缺省直接报 `E_INVALID_PARAMS`），新增序列目录模糊匹配建议（供 `AciErr.suggestions` 使用）；同步升级 `contracts` 版本握手为 `2.0.0` 并通过 `cargo test`；只读并发连接池留到 Phase 1。
- **JEV 决策适配准备**：改造 [jev.ts](../../packages/core/src/llm/jev.ts) 不可用回退为 `undecided`，起草 `ai@7` `DecisionModelV4` Provider 适配层与单测。

**验收**：`pnpm verify:contracts && pnpm typecheck && pnpm check && pnpm test` 与 `cargo test` 全绿；当前网关（含必要时的 DSML 中间件）并行工具调用冒烟 100% 通过且无原始标记泄漏。

### Phase 1：研究单元骨架、ACI 8 动词与 `utilityProcess` 迁出

- **进程迁出**：将业务编排、MonitorService、Data Steward 迁入 Electron `utilityProcess`，经 `MessagePort` 直连 Renderer，Main 瘦身为纯壳与守护。
- **ACI 与双轨上线**：实现 ACI 8 动词 + URI 路由 + `toolSearch` 按需加载 + 句柄分页/自纠错报错；`cbr-core` 保持独立 Sidecar 并启用只读并发池；探索轨道接入 `ai@7` `ToolLoopAgent` + JSONL Checkpointer，论文 R0–R5 保持确定性引擎并写入 `harness_fingerprint`。
- **动态 UI 与 Copilot 统一**：以 OpenUI 统一渲染 A2UI 12 组件并强制 `ref("ev_xxx")` 数值引用拦截；全 7 空间接入 `useViewContext`（含 lint 门禁）与统一 `Cmd+K` 命令表。
- **前端会话态隔离**：按 `session_id` 迁移全部会话态；态势页固定读全局只读 `SituationSnapshot`；统一 `knowledge.recall` 包装 `memory.search + kb.search + series_catalog`。

**验收**：
- 两个不同领域/不同 `as_of` 的研究单元并行切换，研判卡、对话、草稿、选区互不串台；
- OpenUI 中注入字面数字会被校验器拦截或降级标注，合法 `ref("ev_xxx")` 正常渲染并可点击溯源；
- 全空间 Copilot 可读懂当前页面选区并通过 `Cmd+K` 命令表执行导航/高亮，写动作触发审批卡；
- 现有全部单元测试与消融实验回归不退化。

### Phase 2：JEV 决策层、多蜂群黑板、Brainstorm 与 Chromium 沙箱

- **JEV `DecisionModelV4` 接入**：统一接管 R2/R3 分类、蜂群分派、黑板预分拣、停止判定、相关性评分、UI 模板与群聊主持；废弃 LLM 自评 `confidence`。
- **论文 R0–R5 迁纯 LangGraph `StateGraph`**：并行 R0、R3/R4 固定回合辩论线程、R5 `interrupt` HITL 与断点恢复。
- **多蜂群 + 强类型黑板 + Brainstorm 群聊页**：上线「读共享、写沙箱」群聊页（配反方角色与轮数/预算上限）及本地待审收件箱（批量采纳/驳回/回滚）。
- **双模式 PIT 沉淀与 `consolidate`**：上线 L2 Wiki/Skills 目录、拆名 `reflection` 与 `consolidate`、全链路强校验 `max_source_as_of <= as_of`；实现会话态势切面 `SituationFocus`。
- **Chromium OSINT 沙箱（阶段一）**：独立 `persist:osint` 分区无头 JS 渲染抓取 + XHR JSON 捕获 + `need_login` 隔离登录窗；Go `cbr-net` 增量补齐静态 OSINT 与脱敏规则。

**验收**：
- `pit_strict = true` 的 2020 历史回放会话无法召回任何 2024–2026 实时黑板或后验 Wiki；
- Brainstorm 群聊角色可读取所属研究单元上下文，但产出仅落沙箱，经绑定 `ev://` + JEV 预分拣 + 收件箱人审后方进入正式黑板；
- Chromium 沙箱可稳定捕获动态 SPA 页面与 XHR，且隔离分区内确认零 preload、无法访问内部 IPC 与密钥。

### Phase 3：GEPA 优化闭环、内嵌协同浏览与收口

- **轨迹录制与离线评测门禁**：补齐四类评测集、离线重放 CI 流水线与四项硬门槛一票否决机制。
- **GEPA / DSPy 离线优化**：接入 `@ax-llm/ax` GEPA 离线跑 Prompt/Skill 帕累托优化提案流，纳入评测闸门与收件箱审定。
- **Chromium 分屏演进**：将隔离分区升级为工作台内嵌分屏 `WebContentsView` 协同浏览。
- **彻底收口**：移除 Pi 运行时、旧内联模板与旧单一 HTTP/SSE 桥接代码；完成跨平台打包与性能压测。

---

## 16. 风险与应对

| 风险 | 影响 | 应对 |
| --- | --- | --- |
| 生产模型网关 tool-calling 不稳定 | `ToolLoopAgent` 与 ACI 8 动词失效 | 原生 `tool_calls` 优先，同时对内网兼容网关通过 `ai@7` `wrapLanguageModel` 挂轻量 DSML 解析中间件；入出参强校验并保留确定性错误回传 |
| Chromium 隔离分区安全配置遗漏 | 外部网页越权访问内部能力或注入恶意指令 | 独立 `persist:osint` 分区 + 零 preload + 单元测试断言 `webPreferences`；所有网页输出强制 `untrusted: true` 与注入分隔包装 |
| JEV 服务不可达或延迟抖动 | 控制流卡顿或误判 | 超时快速回退 `undecided` 交人工或保守路径；按输入哈希缓存并支持单步降级开关 |
| Brainstorm 群聊发散烧 token | 预算失控、产生低质噪音 | 硬性轮数与 token 上限 + JEV 主持收敛 + 必须绑定证据才能转提案 |
| OpenUI 数值引用约束误杀合理文字描述 | 流式回答可读性下降 | 仅对结构化数值组件字段强制 `ref()`，正文文字遵循既有 claim 证据核验体系 |
| `@ax-llm/ax` GEPA 离线优化过拟合评测集 | 泛化能力下降 | 拆分 train/val 历史危机集，硬门槛一票否决 + 仅产候选提案由人工把关 |

---

## 17. 参考

- [Anthropic: Building effective agents](https://www.anthropic.com/research/building-effective-agents)
- [Vercel AI SDK v7 (`ToolLoopAgent` / `DecisionModel`)](https://ai-sdk.dev/docs)
- [LangGraph JS Persistence & Interrupts](https://docs.langchain.com/oss/javascript/langgraph/persistence)
- [OpenUI (`@openuidev/react-lang`)](https://github.com/thesysdev/openui)
- [Ax (`@ax-llm/ax`) — TypeScript DSPy & GEPA](https://axllm.dev/)
- [Electron Process Model (`utilityProcess` / `MessagePortMain`)](https://www.electronjs.org/docs/latest/tutorial/process-model)
- [Electron Security & Session Partitions](https://www.electronjs.org/docs/latest/tutorial/security)
- [DeepSeek Function Calling](https://api-docs.deepseek.com/news/news0725/)

---

## 18. 实施进度（滚动更新）

> 口径：✅ 已落地并有测试；🟡 部分落地；⬜ 未开始。

### Phase 0（已完成）

- ✅ 契约 `2.0.0`：研究单元、`SituationSnapshot/Focus`、`AciOk/AciErr`、`ViewContext`、`BlackboardEntry`、`RecallRequest/Hit`、`HarnessFingerprint`、`PromptManifest`。
- ✅ Prompt Registry 数据化（`configs/prompts/registry.yaml` + 片段 + `prompts:lint/test`），移除内联 system prompt。
- ✅ 网关 Function Calling 冒烟与可选 DSML 中间件（`llm/dsml-middleware.ts`）。
- ✅ Rust 内核：`kb.search` / `tools.invoke` 缺 `as_of` 显式 `E_INVALID_PARAMS`；`series.suggest` 模糊匹配。
- ✅ JEV 回退修正：不可用一律 `undecided`，绝不因「证据非空」判 `confirmed`。

### Phase 1（ACI + 研究单元 + 决策/治理核心，部分完成）

- ✅ ACI 7 常驻动词 + `tool_search` 按需加载 9 领域工具；统一 URI、句柄分页、可自纠错信封（`aci/*`）。
- ✅ 研究单元骨架（`harness/session.ts`）、JSONL 线程 Checkpointer（按 thread 分片 + 半行自愈）、可复现指纹（`harness/fingerprint.ts`）。
- ✅ 探索轨道 `ai@7 ToolLoopAgent` 闭环（`harness/explore-agent.ts`）。
- ✅ **统一召回 `knowledge.recall` 的 `info_permissions` 域过滤**（本次补齐，此前声明未使用）：序列按 `series_id` 域前缀、记忆/知识按回填 `domain` 过滤；`AciGate.allowedDomains` 供 `find` 复用。
- ✅ **本地待审收件箱 `ProposalInbox`**（本次新增，`collab/inbox.ts`）：提交即做 PIT 硬校验（`max_source_as_of > as_of` 拒绝）、JEV 预分拣（`approve_candidate/conflict_keep/reject/need_human`，低置信度→`need_human` 绝不自动晋升）、批量采纳/驳回/回滚 + JSONL 审计；ACI `propose` 已接线，服务端 `/api/inbox*` 提供管理入口；`read bb://<id>` 仅对已晋升条目可见，候选态显式 `E_PERMISSION_DENIED`。
- ✅ **JEV 决策层接入 R3 冲突分类**（本次新增，`agents/conflict-classifier.ts`）：确定性规则优先，注入 `DecisionPort` 时由 JEV 精细化 `fact/directional/preference`，不可用回退确定性分类。
- ✅ **R2 语义核验统一走 DecisionPort**：`verifyClaims` 一次 `decide` 批量核验全部主张（降低串行延迟），缓存/trace/离线重放由决策层统一负责；不可用或低置信度统一 `undecided`，未配置决策层时回退 `JevJudgeClient`。
- ✅ **每张 `DecisionCard` 写入 `harness_fingerprint`**，消融报告锁定首个成功样本的指纹（本次补齐 §13.3）。
- ✅ **前端会话态隔离（Phase 1A）**：`case` / `run` 两个 store 改为「活动切片 + 按会话键快照」，切换会话换入对应切片（研判卡、时点、对话、流式事件互不串台），`agentSession` 切换时同步 `bindSession`，并按会话从后端拉取研究时钟灌回 `as_of`；切片持久化到 localStorage，刷新后按会话恢复。
- ✅ **动态 UI 数值引用拦截（Phase 1B 协议层）**：A2UI 结构化数值字段（`MetricCard.value`）只接受 `ref("ev_xxx")`；`checkNumericRef` 区分 `streaming_pending`（流式未闭合，渲染骨架态）/ `literal_violation`（字面数字或未核验文本，降级灰标）；渲染器经 `makeEvidenceResolver` 从当前决策卡证据池解析确定性工具数值，非工具证据解析为 null 并降级「未核验」。
- ✅ **统一命令表（Phase 1B）**：`lib/commands.ts` 把 Cmd+K 的导航与动作收敛为带风险等级（`L0`/`L1`/`L2`）的纯数据表，`requiresApproval` 供 Copilot 判定写操作/外部动作必须先走 `ask_human`；命令面板改为消费该表，不再硬编码。
- ✅ **结构化 `ViewContext` 登记（Phase 1B）**：`pageContext` 在原有 facts 之上新增 `resources / selection / visible_range`，`composeViewContext` 组装契约化 `ViewContext`（动作取自统一命令表）；研判页已登记 `run://` 资源与选中证据，供 Copilot 精准引用。
- ✅ **控制点接入探索轨道运行时循环（§8.1 剩余决策点）**：`harness/explore-agent.ts` 的 `stopWhen` 改为异步停止条件，每步结束后调 `shouldStopExploring` 判断证据是否充分（步数硬上限仍为确定性强制，不消耗决策层）；`fetch` 结果经 `scoreRelevance` 过滤低相关正文（低于阈值只回传「已过滤」句柄，不进主上下文）；`note`/`cite` 两个 L0 写动作接入 `shouldEscalateToHuman` 升级闸门（决策层只能升级、不能降级，未配置或低置信度放行，升级时返回 `E_NEED_LOGIN` 并指向 `ask_human`，且**写动作在闸门拒绝时不落盘**）；收尾经 `chooseUiTemplate` 选动态 UI 模板，判定与模板随线程 JSONL 留痕。服务端 `/api/agent/chat` 已注入 `decisionPort`，并在事件 `detail` 中回传 `ui_template` 与 `stop`。
- ✅ **论文 R0–R5 迁 LangGraph `StateGraph`（§6.2）**：新增 `agents/paper-graph.ts`（依赖 `@langchain/langgraph@1.7.0`），以 `Annotation.Root` 定义 `PaperRunState`（证据池、限制、覆盖度、角色卡、语义核验、冲突、决策卡等全部累加器），拓扑固定为 `mi → memory → r0 → r1 → r2 → r3 → r4 → r5`，全部通道为 LastValue（整体替换，避免累加型 reducer 重复计数）。`InvestigationOrchestrator` 改为实现 `PaperGraphHost`，原 `run()` 的六段逻辑原样拆为 `stageMi`…`stageR5` 节点（**零黑盒 Prompt、阶段语义不变**），其中 R1 从原先与 R2 合并拆为独立的「显式证据共享」节点，R2 节点对角色卡做深拷贝后再写回 claim 的 `status`/`confidence`，避免污染上游状态。`run()` 现直接驱动图执行并返回最终决策卡。
- ✅ **`utilityProcess` 迁出与 `MessagePort` 直连（§4 / D12）**：新增 `apps/desktop/src/utility/index.ts` 作为唯一业务与编排中心，在 utilityProcess 内运行 Hono app；`apps/desktop/src/main/bridge.ts` 用两条 `MessageChannelMain` 分别建立「Main ↔ utilityProcess」密钥通道与「Renderer ↔ utilityProcess」业务通道，Main 只负责端口分发、`safeStorage` 代理、系统通知转发与优雅退出。`preload` 把业务端口经 `contextBridge` 暴露为 `window.cbrBridge`（含 `send`/`stream`/`cancel`，取消用调用方令牌避开 `AbortSignal` 不可结构化克隆的限制，`FormData` 在 preload 序列化为 base64）。`apps/web/src/lib/bridge.ts` 新增传输层抽象：桌面端走 MessagePort 桥，浏览器/开发态回退同源 fetch；`lib/api.ts` 不再直接 `fetch`，SSE 流式响应经桥逐块下发。Main 的 `/api/*` 显式 404，业务数据流不再经过 Main。新增 `bridge.test.ts` 以 worker `MessageChannel` 覆盖非流式/流式/取消/密钥代理四条链路。
- ✅ **GEPA 离线优化闭环（§13.3 / D19）**：新增 `evaluation/gepa.ts`，以 `@ax-llm/ax@25.4.13`（`AxGEPA` 帕累托演化）为真实优化器，经 `GepaEngine` 播种接口惰性加载、离线可注入确定性替身。确定性层全部可重放、可单测：`gepaMetric`（拒绝字面数值、必须保留 `{{占位符}}`、奖励覆盖失败反馈）、`acceptGepaProposals`（候选硬门槛全过 + 软指标相对基线不显著退化，任一硬门槛失败整批一票否决）、`submitGepaProposals`（验收通过才投进本地收件箱 `gepa_patch`，等人工审批，绝不自动晋升）。GEPA 产物只作候选提案，不直接改 `configs/prompts/`；模块经子路径 `@cbr-maw/core/evaluation/gepa` 暴露，不进桌面/服务端运行包以免拖大体积。
- ✅ **多蜂群黑板并发调度（§9 / D4b / D4c）**：新增 `collab/swarm.ts` 的 `runSwarms(...)`，用 `p-limit` 限制在飞任务数；无论完成先后，提案都按 `task.id` 排序后合并与提交，保证同输入同输出；与既有条目冲突时标记 `conflict` 并列保留；重复内容去重；PIT 严格模式仍走 `ProposalInbox.submit` 的 `max_source_as_of <= as_of` 硬校验；单任务失败只进 `errors`，不拖垮整批。新增 `swarm.test.ts` 覆盖确定性顺序、并发上限、冲突并列、去重、失败隔离与 PIT 跳过。
- ✅ **OSINT 抓取执行（§4 / §12.3 / D14）**：Main 新增 `osint-capture.ts`（安全域 B 的 `BrowserWindow` 只能由 Main 创建）：后台 `offscreen` 渲染 + `executeJavaScript` 取 `document.body.innerText`；CDP `Network.responseReceived` + `Network.getResponseBody` 捕获 XHR JSON；撞上登录墙返回 `need_login`，并由 `openOsintLogin` 弹出同 `persist:osint` 分区的隔离登录窗。正文一律经 `osint-sanitize.ts`（纯函数、单测锁定）脱敏并夹入 `<untrusted_extract>` 边界后才可进入上下文。通过 `cbr:osint:*` IPC 与 preload `cbrDesktop` 暴露。
- ✅ **Brainstorm 前端群聊页（§9.2）**：新增独立空间 `/brainstorm`（`features/brainstorm/BrainstormView.tsx`）承载「读共享 · 写沙箱」：开启线程、按角色发言（恒为 `hypothesis`）、绑定证据后「提为提案」进收件箱人审；页面登记 `useRegisterPageContext` 与 `useRegisterViewContext`。服务端 `/post`、`/promote` 统一返回 200 由 `ok` 表达业务结果，避免把「沙箱收敛关闭」错当 HTTP 错误。
- ✅ **全空间 ViewContext 覆盖与门禁（§10.2）**：`AppShell` 对所有空间登记基线 ViewContext（`space://<space>`，页面已登记 resources 则不覆盖），`composeViewContext` 负责组装 `resources / selection / visible_range / actions`；新增 `store/pageContext.test.ts` 作为覆盖门禁——遍历 `SPACES`，任一空间缺少合法上下文或动作为空即失败。

### Phase 2 / 3（已完成）

- ✅ **评测硬门槛（Phase 3 核心）**：`evaluation/gates.ts` 对决策卡执行四项一票否决判定（PIT 泄漏 = 0、LLM 自产数值 = 0、claim 证据绑定率 = 100%、越权访问 = 0），纯函数零网络；`pnpm eval:gates` 扫描 traces 目录，任一卡不通过即退出码 1，可直接接入 CI 作为「新方法不退步」门禁；服务端 `/api/evaluation/gates` 同口径暴露。
- ✅ **轨迹录制与离线确定性重放（§13.1）**：`evaluation/trajectory.ts` 按 `kind+稳定输入哈希+调用序号` 录制 LLM/工具/JEV 外部调用为 JSONL，离线 `TrajectoryReplayer` 零网络零费用重放；未命中显式 `ReplayMissError`，绝不伪造输出；录制/重放通道可无缝切换，支撑评测与消融复现。
- ✅ **跨会话沉淀 `consolidate`**：与 `reflection` 拆名，把候选结论去重、冲突检测（并列保留）后经收件箱闸门进入待审提案，PIT 严格模式下直接跳过未来证据；`/api/consolidate` 接线，绝不直接写正式知识库。
- ✅ **JEV 控制点库（§8.1 剩余决策点）**：`llm/control-points.ts` 提供探索停止判定、HITL 升级（L1/L2 静态强制、JEV 只升不降）、OSINT 相关性评分、动态 UI 模板路由；每个都返回 `decided/confidence`，不可用或低置信度走保守确定性默认分支，纯函数可离线重放与消融。
- ✅ **Brainstorm 半透膜沙箱（§9.2）**：`collab/brainstorm.ts` 实现「读共享（按 PIT 过滤未来证据）· 写沙箱（强制 `hypothesis`，绝不自动晋升）」，硬性最大轮数/token 预算，晋升必须绑定证据并经收件箱人审；`/api/brainstorm/*` 接线。
- ✅ **Chromium OSINT 沙箱安全基线（§12.3/§14）**：`apps/desktop/src/main/osint-sandbox.ts` 以纯数据固化 `persist:osint` 分区、零 preload、`sandbox/contextIsolation`、`nodeIntegration=false`、权限全拒、导航按源精确比对（拦截 `cbr-app/file/devtools`）；main 进程用 `session.fromPartition` 挂载会话级守卫，单测断言 `webPreferences` 与导航白名单。
- ✅ 多蜂群黑板并发调度（`collab/swarm.ts`）、OSINT 抓取执行（`osint-capture.ts` webRequest/CDP 捕获与登录窗）、Brainstorm 前端群聊页（`/brainstorm`）。

### 运行稳定性收口（2026-12-05）

- ✅ **桥显式握手（§4 / D12）**：preload 加载后主动发 `cbr:bridge:request`；Main 每次新建一条 `MessageChannelMain`，渲染层端口经 `mainFrame.send` 下发，另一端经控制通道交给 utilityProcess；utility 收到 `renderer-port` 后关闭旧 server 并重建。reload / 崩溃重启不再复用失效端口，首屏请求 `await` 就绪而不是先走 HTTP。
- ✅ **utilityProcess 守护**：`main/bridge.ts` 监听 `exit`，按 250ms → 5s 指数退避重启；重启后重建密钥通道、重新 `hello`、等 utility 发 `ready` 后对当前窗口重新握手；Renderer 顶部显示「业务中心重启中」。
- ✅ **生产态禁止 HTTP 兜底**：`apps/web/src/lib/bridge.ts` 仅在 `import.meta.env.DEV` 下回退同源 `fetch`；生产态无桥显式 `E_BRIDGE_NOT_READY`，界面提示业务中心未就绪。
- ✅ **桥分块与密钥缓存**：非流式响应也统一按 64 KiB 分块下发（`maxChunk` 兜底），避免超大结构化克隆；`createSecretProxyStore` 增加写穿透内存缓存，`set` / `delete` 成功后更新，失败清空，密钥仍只在 Main 的 `safeStorage` 落盘。
- ✅ **R0–R5 JSONL Checkpointer**：`harness/jsonl-checkpointer.ts` 继承 `MemorySaver`，只把 `put` / `putWrites` 追加到按 `thread_id` 分片的 JSONL，构造时回放并对损毁尾行自愈；`runPaperGraph(..., { threadId, checkpointer })` 在存在检查点时用 `invoke(null, config)` 从失败阶段续跑（测试覆盖 `r3` 失败后只重跑 `r3 → r4 → r5`）。
- ✅ **宿主边界收口**：`apps/server/src/index.ts` 标注为 **dev/debug HTTP 宿主**，生产打包不包含；`final-design.md` 重写为「桌面唯一交付」，运行拓扑统一指向本文 §4。
- ✅ **前端兜底收敛**：`apps/web/src/lib/desktop.ts` 统一 `desktopBridge()` 判空，`AppShell` / `WindowControls` 共用；`matchMedia` 仅保留 `prefers-reduced-motion`，Hash 路由不变。
- ✅ **Monitor / Steward 暂不拆第二个 utilityProcess**：二者与交互会话共享受控并发调度器（交互优先、后台可降级），真正的崩溃源已由独立 Rust 侧车隔离；再拆 Node 进程只会增加 IPC、密钥通道与生命周期复杂度。若未来后台任务出现独立 CPU 争抢，再按 `MonitorService` 边界评估。
- ✅ **真 Electron + 真实 key 端到端 bench（`pnpm smoke:desktop`）**：Xvfb 拉起生产构建，CDP 在渲染层直接调 `window.cbrBridge`，真实激活 `jpy-carry-2024` 并跑 R0–R5，在 R0 阶段 SIGKILL utilityProcess，再同 `threadId` 续跑。最近一次 18/18 通过：握手 252ms、utility 重启恢复到重新握手 505ms、续跑 250.9s、决策卡 26,911 tokens、`quantitative_verified=true`、`harness_fingerprint` 齐全；检查点按 thread 落盘 31,245B，续跑未重跑 MI/MEMORY 且复用同一 `run_id`。该 bench 同时抓出并修复了一个单测无法覆盖的真 bug：`WebFrameMain.send` 只做结构化克隆、不能 transfer `MessagePortMain`，必须改用 `webContents.postMessage(channel, null, [port])`。
- ✅ **续跑运行期回调重注入**：检查点不序列化函数，`runPaperGraph` 在续跑时于每个节点入口重新注入 `onEvent`，保证重启后的阶段仍能推送过程事件；测试断言续跑只发 `R3/R4/R5` 事件而不重发 `MI/MEMORY`。
- ✅ **数据根与断点续跑入口**：Main 支持 `CBR_DATA_HOME` 覆盖（与 `resolveDataHome` 同语义）；`/api/investigations/run` 接受可选 `threadId`，桌面端与 dev 宿主走同一条检查点续跑路径。
