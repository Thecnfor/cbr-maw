# CBR-MAW 终稿架构与产品设计文档（`X-AlertAgent`）

- 日期：2026-12-05
- 状态：已定稿（Web + Electron 双端同步实现并持续演进）
- 配套前端规范：[前端设计与交互规范](frontend-design-system.md)

## 1. 核心架构
- **本地三进程**：复用 `CBR` 演进出的 Rust `kernel`（DuckDB + 嵌入式 LanceDB + fastembed + 确定性工具 + 黄金哈希）与 Go `collector`（35 源台账 + 五态探测 + 限流抓取 + Inbox 清洗规则），通过 `stdio NDJSON`（JSON-RPC 2.0）通信；由 TypeScript 编排与契约核心（`packages/core`、`packages/contracts`）统一驱动。
- **双传输层无缝演进**：Web 端由 `apps/server`（Hono HTTP + SSE）承载；桌面端由 `apps/desktop`（Electron Main 内嵌 Hono + `cbr-app://local` + `safeStorage`）承载，`apps/web` 前端 100% 复用。

## 2. 产品范围与研究机制
- **PRD v3.5 核心能力落地（`FR-01`–`FR-14`）**：涵盖 PIT 时点防未来查询、缺失数据显式报错不插值（`E_DATA_MISSING`）、确定性置信度封顶（`FR-05`）、三方协同推演（R0–R5）、以及消融对照与 5 场历史危机回测。
- **三方协同统一口径**：`regulator`（监管方：`In / Watch / Out`）、`institution`（机构方，兼容别名 `financing`：`Discount / Hedge / Equilibrium`）、`investor`（投资者：`Buy / Hold / Sell`）+ `crossValidator`（交叉核对）。
- **FR-11 行动映射损失**：R4 事实/方向核定触发受影响方重新评估离散行动，保留各自立场偏好；分方核算行动损失 `L_action`、未决分歧惩罚与协同成本（`μ·C`），并在消融主表保留传统 CBR 信号级损失对照列。

## 3. 前端设计与交互（GitHub Light 开放式面板 × Geist 外壳）
- **技术栈**：React 19 + TypeScript + Vite + Tailwind CSS v4 + `@cbr-maw/design-system` & `apps/web/src/components/ui`（shadcn/ui + Radix）+ `@react-bits/RubberSegment-TS-CSS`（全站 `SegmentedControl` 分段控制）+ `@react-bits/MagicBento-TS-CSS`（`态势` 全区 Bento）+ Apache ECharts + TanStack Router / Query / Table / Virtual + Zustand + `cmdk` + GSAP / `motion`。
- **视觉与排版基线**：主分析空间（`态势`、`研判`、`研究`）采用开放式无卡片墙布局，主画布底色统一使用 `--surface-sunken` 与 `AI 工作台` 对齐（浅色 `#ffffff` 纯白 / 暗色 `#000000`），并辅以 GitHub Primer 交互与状态色令牌；应用外壳采用 `@cbr-maw/design-system`；字体统一遵循 `:root` `--ds-font-sans`（`Roboto` + 中文系统字体栈）、`--ds-font-display`（`Byte Sans`）及等宽 `Geist Mono Variable`。详见 [frontend-design-system.md](frontend-design-system.md)。
- **严格 A2UI + 确定性工作台**：共用白名单组件目录 `packages/a2ui-catalog`；`packages/a2ui-react` 严格校验 `createSurface / updateComponents / updateDataModel` 与 `userAction` 门卫路由，越权或未登记组件不渲染。
- **七个工作空间 + 全局 AI 侧舱**：
  - 顶部固定入口：`AI 工作台`（会话、记忆沉淀与页面感知建议）。
  - 分析组：`态势`（CFSI 压力走势、六大市场变化排行与雷达、风险传导与历史记录）、`研判`（开放式纵向工作流：顶部结论摘要 Hero → R0–R5 协同泳道/流水板 → 追问与 A2UI 对话 → 三方观点与证据气泡 → 分歧处理 → 置信度与 R5 质量检查 → 人工复核与备注，点击证据标签右侧滑出 `EvidenceDrawer`）、`研究`（三方案消融对比与 5 场历史危机 `+5/+10/+20天` 回测）。
  - 知识组：`资料库`（35 源台账健康探测、上传入库与知识检索）。
  - 系统组：`诊断`（运行时与连通性检查）、`设置`（密钥、模型路由与采集配置）。
  - 辅助能力：可收合右侧 `AiDock` 侧舱与 `Ctrl/⌘ K` 全局命令面板。
- **开局与引导**：极简密钥配置 → 5 大真实历史危机档案（2024 日元套息逆转、2022 美联储加息、2020 疫情冲击、2019 汇率破 7、2018 贸易摩擦）→ 6 步交互式聚光灯新手引导（`TutorialSpotlight`）。
