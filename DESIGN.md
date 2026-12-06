# DESIGN.md

UI 硬规则。违反任意一条，评审直接拒绝。完整令牌与组件清单见 [前端设计规范](docs/architecture/frontend-design-system.md)，文案见 [界面文案规范](docs/architecture/copy-style.md)。

## 唯一实现源

- 组件一律从 `@cbr-maw/design-system` 导入。业务页禁止引用 `radix-ui`、`ui/*`，禁止另建按钮、标签页、下拉、开关、弹层。
- 新组件先进 `packages/design-system`；只有跨空间复用价值明确时才提升，不为单页新建抽象。
- 承载数值的结构化卡片进 `packages/design-system/src/a2ui/`（基于 `@openuidev/react-lang`），数值字段只接受 `ref("ev_xxx")`。

## 视觉常量

- 颜色只用 `var(--…)`。禁止 hex、rgb、Tailwind 调色板。
- 字号只用六档：`text-meta` / `text-dense` / `text-body` / `text-subtitle` / `text-title` / `text-display`。禁止 `text-[13px]` 等任意值。
- 间距、圆角、阴影、层级只用已声明令牌。禁止任意 z-index。
- 一个视图只保留一个高对比主操作。状态色只表达状态，不做装饰。

## 响应式与容器布局

- **窗口边界**：默认 `1600×1000`，最小 `960×640`，窗口坐标/尺寸/最大化状态持久化并按显示器工作区钳制。
- **壳层三级保护**：窗口 `< 1280px` 时流内侧栏自动收起为 `56px` 图标条（可悬浮展开）；`< 1100px` 时 AI 侧舱切为右侧悬浮层；分栏模式保底 `<main> ≥ 540px`、`AiDock ≥ 280px`。
- **容器查询优先**：`features/*` 业务空间与 `design-system/a2ui` 卡片一律用 `@container`（`@md`–`@5xl`）响应所在容器实宽，禁止使用视口断点（`sm:`/`md:`/`lg:`/`xl:`/`2xl:`）。视口断点只用于顶层 `AppShell` 与全局弹层。
- **零横向挤压与矮窗保护**：布局只用 `h-dvh` / `h-full` + `min-h-0` / `min-w-0`，禁止 `h-screen`；高密度工作台（过程画布、设置、模型工作台）在窄容器下栈式降级，弹层与引导页适配 `640px` 窗高。

## 交互

- 焦点必须可见；禁止 `outline-none` 裸奔。
- 键盘行为用 Radix：Esc、方向键、焦点陷阱。禁止手写 `tabindex`。
- 一切交互与状态切换必须有过渡动画：弹层/抽屉复用 `@cbr-maw/design-system` 的 `Dialog` / `Popover`（自带淡入缩放过渡），折叠区复用 `Collapse`，可交互卡片/按钮使用 `transition-colors duration-[var(--dur-fast)]`，动态新增节点使用 `motion`。按下只改底色/描边，不做缩放位移；尊重 `prefers-reduced-motion`。
- 空状态 = 一句现状 + 一个下一步。错误就地显示，并给出下一步动作。

## 文案

- 按 [界面文案规范](docs/architecture/copy-style.md) 执行：先删再写、业务词保留、工程词清退、一句话说清一件事。
- 主界面不出现协议名、进程名、内部实现名。术语全仓只有一个叫法。

## 改动流程

1. 先确认能否复用现有组件与令牌。
2. 需要新令牌或新基元时，先改 `packages/design-system`，再改业务页。
3. 跑 `pnpm typecheck && pnpm check`。
4. UI 改动附明暗两版截图。

## 不可协商

- 不新增第二套渲染器、第二套证据组件、第二套命令系统。
- 不在业务页手写面板拖拽（用 `react-resizable-panels`）、表格（用 `<DataTable>`）、Markdown（用 `streamdown`）、`localStorage`（用 Zustand `persist`）或 `element.animate`（用 `motion` / `gsap`）。
- 不在前端补全或伪造核心数值；缺数据显式失败。
- 不放宽 `biome.json`、`tsconfig` 或设计令牌来通过检查。
