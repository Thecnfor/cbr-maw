# CBR-MAW 产品与业务架构（终稿）

- 状态：定稿；中心数据与算力部署按 [ADR-0008](../adr/0008-cloud-control-plane-client-agent.md) 渐进演进
- 交付形态：**Electron 桌面研究控制面 + 中心数据与算力服务**
- 运行拓扑：本地进程见 [Agent 编排设计](harness-redesign.md)，中心与远程边界见 [中心控制面设计](cloud-control-plane.md)

> **边界声明**：用户界面只通过 Electron 桌面应用交付，不面向 Web 用户，也不监听本地业务 HTTP 端口。
> 渲染层通过 oRPC `MessagePort` 直连 `utilityProcess`；无桥时显式失败 `E_BRIDGE_NOT_READY`。
> 中心服务通过公网域名提供认证后的数据、计算与作业能力，不改变上述桌面内部边界。

## 1. 产品定位

CBR-MAW 是**本地优先的跨境金融风险研判与学术实验工作台**，同时把可复用的
OSINT 研究能力沉淀为通用底座。核心价值是**可审计、可复现、可控**：

- 所有数值由确定性工具计算并经证据句柄回填，LLM 不产数值；
- 历史回放与论文消融严格锁定 `as_of` / `pit_strict`，宁缺勿泄；
- 高风险写操作与外部动作一律走人工审批，权限默认拒绝；
- 每条结论可沿 `run://` / `ev://` / `web://` 句柄回溯到原始观测。

## 2. 产品范围与业务语义

### 2.1 PRD 范围

- **FR-01–FR-14 全量**：覆盖核心研判闭环、完整八空间工作台、四专家 MoE、
  8 维语义化、双路径 VaR/ES、MediaTone、音视频分析与复盘权重校准，预留夜光 / ABM / 计量插件槽。
- **开局仪式**：极简单密钥配置 → 5 大真实历史危机档案（2024 日元套息逆转、
  2022 美联储加息、2020 疫情冲击、2019 汇率破 7、2018 贸易摩擦）→ 新手引导。

### 2.2 三主体统一口径

| 主体 | 角色 ID | 行动空间 |
| --- | --- | --- |
| 监管 | `regulator` | `In / Watch / Out` |
| 机构 | `institution`（兼容 `financing`） | `Discount / Hedge / Equilibrium` |
| 投资者 | `investor` | `Buy / Hold / Sell` |

跨主体另设 `crossValidator`。**FR-11 行动映射损失**：R4 的事实 / 方向裁决触发
受影响主体重新评估离散行动，保留偏好分歧；分主体核算 `L_action`，并分项报告
治理与协同成本（`μ·C`），同时保留信号级损失对照列。

### 2.3 R0–R5 论文与风控轨道

- **R0**：三主体并行取证，各自严格权限隔离；
- **R1**：显式证据共享，形成进入交叉验证的证据包快照；
- **R2**：规则 + JEV 双轨交叉验证；
- **R3**：冲突分类（`fact / directional / preference`）；
- **R4**：固定回合仲裁与行动重估；
- **R5**：决策卡 + `harness_fingerprint`，条件触发 HITL。

R0–R5 是**纯确定性 `StateGraph`**（零黑盒 Prompt），支持按 `thread_id` 的
JSONL 检查点断点续跑。论文消融实验直调该轨道，锁定模型槽、证据强度与 JEV
开关，保证审稿级可复现。

### 2.4 硬约束

- **不伪造数据**：缺失显式 `E_DATA_MISSING`，不补 0、均值或插值；
- **LLM 不产数值**：数值只来自确定性工具，动态 UI 数值字段只接受 `ref("ev_xxx")`；
- **PIT 零泄漏**：`as_of` / `pit_strict` 由 Harness 注入，严格模式强制
  `max_source_as_of <= as_of`；
- **权限默认拒绝**：新增工具、主体或 UI 命令同步更新 `configs/roles.json`；
- **不可信输入隔离**：网页 / XHR / 文件抓取一律标 `untrusted: true` 并脱敏。

## 3. 交互与前端

- **八个工作空间**：`AI 工作台`、`市场态势`、`研判工作台`、`研究实验`、
  `资料库`、`Brainstorm 群聊`、`诊断`、`设置`。Hash 路由是唯一真源。
- **统一设计系统**：React 19 + Tailwind CSS v4（OKLCH 明暗双套，WCAG 2.2 AA），
  业务页只消费 `@cbr-maw/design-system`，不直接引用 Radix 或任意值。
- **严格动态 UI**：`packages/design-system/src/a2ui` 是唯一白名单目录，
  `packages/design-system/src/a2ui` 校验 surface / components / dataModel 与动作门卫；
  越权组件不渲染，字面数字降级为「未核验」。
- **全 App Copilot**：每个空间登记结构化 `ViewContext`（资源 URI、选区、
  可见区间、可用命令），与 `Cmd+K` 共用同一张带风险等级的命令表；
  `L0` 只读动作可直接执行，`L1/L2` 写操作与外部动作必须走审批卡。
- **会话即研究单元**：`as_of / pit_strict / scope / workspace / thread_id`
  随会话隔离；态势快照全局唯一只读，会话细化必须带 `derived_from`。
- **Brainstorm 半透膜**：读共享、写沙箱；发言恒为 `hypothesis`，绑定证据后
  提为提案，经 JEV 预分拣与本地收件箱人审后才可能晋升。

## 4. 运行拓扑

桌面端进程划分、安全域 A/B、`utilityProcess` 与 `MessagePort` 握手、侧车
JSON-RPC 通道、崩溃隔离与权限边界，统一以
[Agent 编排设计](harness-redesign.md) 为准。这里只保留三条产品级结论：

1. **Main 极薄**：只做窗口、菜单、`safeStorage`、utilityProcess 守护、
   系统通知与安全域 B 生命周期；业务数据流不经过 Main。
2. **utilityProcess 是唯一业务与编排中心**：渲染层每次握手由 Main 新建
   `MessageChannelMain`，reload 与崩溃重启都重新握手；崩溃后指数退避重启，
   并自动对当前窗口补发新端口。
3. **Monitor / Steward 暂不拆第二个 utilityProcess**：它们与交互会话共享
   受控并发调度器（交互优先、后台可降级），真正的崩溃源（DuckDB / ONNX）
   已由独立 Rust 侧车隔离；再拆一个 Node 进程只会增加 IPC、密钥通道与
   生命周期复杂度，收益不足。若未来后台任务出现独立 CPU 争抢，再按
   `MonitorService` 边界评估拆分。

## 5. 文档索引

| 文档 | 内容 |
| --- | --- |
| [harness-redesign.md](harness-redesign.md) | 编排、ACI、JEV 与运行拓扑的完整设计 |
| [frontend-design-system.md](frontend-design-system.md) | 设计令牌、组件边界与交互规范 |
| [../guides/development.md](../guides/development.md) | 安装、编译、启动与校验 |
| [../guides/release.md](../guides/release.md) | 版本与发布流程 |
| [../../contracts/README.md](../../contracts/README.md) | 协议真源与三语言同步规则 |
