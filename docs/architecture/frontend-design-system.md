# 前端设计与交互规范

- 日期：2026-12-05
- 状态：生效。改动 UI 前先读这一页；工作台外壳与通用组件维护在 `packages/design-system`，开放式浅/暗分析面板基元维护在 `apps/web/src/components/ui/` 与 `apps/web/src/features/situation/styles/situation-theme.css`。

## 1. 定位

产品是**操作与研判工作台**（Operate & Investigate），不是展示页。判断标准只有一条：熟悉跨境金融风险的分析师能否一眼定位关键信号、立刻核对证据并信任每个控件。

由此确立四条设计原则：

- **开放式浅/暗双色画布（与 AI 工作台底色一致）**：主分析工作空间（`态势`、`研判`、`研究`）采用开放式纵向阅读流，用 `1px` 细线与内嵌底槽分区，移除多层套叠卡片墙与固定高度内部滚动笼；主画布直接绑定 `--surface-sunken`（浅色 `#ffffff` 纯白 / 暗色 `#000000`，与 `AI 工作台` 完全统一）。
- **GitHub Primer × Geist 双层令牌协同**：主分析空间与 `components/ui/*` 在纯白/纯黑主画布基础上采用 GitHub Primer 交互与语义强调色（浅色：`#0969da` / `#1f883d` / `#1f2328`；暗色：`#58a6ff` / `#238636` / `#fafafa`）；应用外壳、`AI 工作台`、`资料库`、`诊断`、`设置` 使用 `@cbr-maw/design-system`。
- **单视图主操作唯一**：每个视图只保留一个高对比度主操作按钮（如「发起研判」「开始研判」「开始对照实验」）。状态色（绿/蓝/紫/橙/红）只表达风险或校验状态，不做纯装饰。
- **信息分层与诚实披露**：核心摘要与走势置顶呈现，次要说明（口径局限、历史更早记录、语义明细）放入按需 `<Popover>`、原生 `<details>` 或右侧 `<Sheet>` 抽屉；数据缺失时如实展示 `—` 或「暂无数据」，绝不填 0 或插值补齐。

## 2. 令牌体系

### 2.1 字体规范

根级字体变量定义于 `apps/web/src/features/situation/styles/situation-theme.css`（同时引入自托管字体 `apps/web/src/features/situation/styles/fonts.css`）：

```css
:root {
  /* 基础字体栈 */
  --ds-font-sans: Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif;

  /* 语义化字体变量 */
  --ds-font-body: var(--ds-font-sans);
  --ds-font-ui: var(--ds-font-sans);
  --ds-font-display: "Byte Sans", var(--ds-font-sans);
}
```

- **自托管静态字体**（位于 `apps/web/src/features/situation/styles/fonts/`）：`Roboto`（400 / 500 `.woff2`）与 `Byte Sans`（400 / 500 / 700 `.ttf`），英文与数字优先命中自托管字体，汉字自动回退到系统黑体栈。
- **等宽与全局基础字体**（位于 `packages/design-system/src/tokens.css` 与 `apps/web/src/index.css`）：`@fontsource-variable/geist`（`--font-sans`）与 `@fontsource-variable/geist-mono`（`--font-mono`，用于 `font-mono` / `font-mono-code` 的编号、时间戳、哈希、表格对齐数字 `tabular-nums`）。

### 2.2 开放式分析空间明暗双色令牌（`situation-theme.css`）

适用于 `.situation-theme` 与 `.light-web-theme`（覆盖 `态势`、`研判`、`研究` 与弹出层），随 `<html data-theme="light" | "dark">` 自动在 **GitHub Primer Light** 与 **GitHub Primer Dark** 之间切换（图表组件 `SituationCharts.tsx`、`AblationCharts.tsx` 同步订阅 `useUiStore` 主题状态更新配色）；`components/ui/*` 原语优先读取 `--ds-*` 令牌并回退到 shadcn 语义变量：

| 类别 | 令牌 | 浅色值 / 暗色值（`data-theme="dark"`） |
| --- | --- | --- |
| 画布与表面 | `--ds-color-surface` / `--ds-color-canvas` / `--ds-color-selected-bg` | 浅：`#ffffff` / `#f6f8fa` / `#eaeef2`；暗：继承 `--surface-sunken` `#000000` / `--surface-base` `#0a0a0a` / `--surface-elevated` `#1f1f1f`（与 AI 工作台一致） |
| 粘性顶栏与浮层 | `--ds-color-header-bg` / `--ds-color-tooltip-bg` | 浅：`rgb(255 255 255 / 94%)` / `#1f2328`；暗：`rgb(0 0 0 / 92%)` / `#111111` |
| 文字层级 | `--ds-color-heading` / `--ds-color-text` / `--ds-color-text-secondary` / `--ds-color-text-muted` | 浅：`#1f2328` / `#1f2328` / `#424a53` / `#59636e`；暗：`#fafafa` / `#eaeaea` / `#a1a1a1` / `#8f8f8f` |
| 边框 | `--ds-color-border-subtle` / `--ds-color-border-control` | 浅：`#d8dee4` / `#d1d9e0`；暗：`#1f1f1f` / `#2e2e2e` |
| 交互强调 | `--ds-color-cta` / `--ds-color-cta-hover` / `--ds-color-accent` / `--ds-color-accent-emphasis` / `--ds-color-accent-subtle` | 浅：`#1f883d` / `#1a7f37` / `#0969da` / `#0969da` / `#ddf4ff`；暗：`#238636` / `#2ea043` / `#58a6ff` / `#1f6feb` / `rgb(56 139 253 / 16%)` |
| 状态徽标 | `--ds-color-badge-{green,purple,orange,danger}` 与 `-bg` / `-border` | 浅：`#1a7f37` / `#8250df` / `#bc4c00` / `#cf222e`；暗：`#3fb950` / `#a371f7` / `#f0883e` / `#f85149` |
| 角色标识 | `ROLE_META`（`investigationUtils.ts`） | 通过 `var(--ds-color-*)` 绑定：监管方（强调蓝）、机构方（绿）、投资者（紫），随明暗主题自动切换并保持与状态色隔离 |
| 圆角与阴影 | `--ds-radius-small / button / panel / card`、`--ds-shadow-subtle` | `6px / 8px / 10px / 12px`；浅色/暗色轻描边阴影 |
| 焦点与无障碍 | `[data-accessibility="enhanced"]`、`--ds-focus-color` | `2px solid` 聚焦框（浅色 `#0969da`、暗色 `#58a6ff`）+ `2px` offset |

### 2.3 应用外壳与通用令牌（`packages/design-system/src/tokens.css`）

真源位于 `packages/design-system/src/tokens.css`，并在 `apps/web/src/index.css` 的 `:root[data-theme="light"]` 中将浅色主题底色统一到 GitHub 浅色基线：

| 类别 | 令牌 | 用法 |
| --- | --- | --- |
| 表面 | `--surface-sunken / base / elevated / inset / overlay` | 浅色：`#ffffff` / `#ffffff` / `#eaeef2` / `#f6f8fa` / `#ffffff`；深色：`#000000` / `#0a0a0a` / `#1f1f1f` / `#111111` / `#1f1f1f` |
| 描边 | `--border-subtle / default / strong` | 浅色：`#d8dee4` / `#d1d9e0` / `#afb8c1`；深色：`#1f1f1f` / `#2e2e2e` / `#444444` |
| 文字 | `--text-primary / secondary / tertiary` | 浅色：`#1f2328` / `#424a53` / `#59636e`；深色：`#fafafa` / `#a1a1a1` / `#8f8f8f` |
| 主操作与状态 | `--accent-primary`、`--{ok,info,warn,danger,idle}-{solid,ink,tint,border}` | `solid` 给点线图标；`ink` 给文字；`tint/border` 给底与描边 |
| 角色色 | `--role-{regulator,institution,investor}-{ink,tint}` | 与状态色隔离，避免“谁”和“多严重”撞色 |
| 阴影与动效 | `--shadow-e1 / e2 / e3`、`--ease-out`、`--dur-fast 140ms / base 180ms / slow 260ms` | 反馈 ≤ 180ms |
| 层级 | `--z-sticky 10 / overlay 40 / modal 50 / toast 60` | 禁止任意 z 值 |

## 3. 开放式页面布局模式

### 3.1 统一结构骨架（`态势` / `研判` / `研究`）
- **粘性单行顶栏（Sticky Header，最小高度 `56px`）**：`bg-[var(--ds-color-header-bg)] backdrop-blur-sm` + `border-b`，承载页面标题、上下文选择器/模式切换、以及唯一主操作 CTA。
- **开放式纵向画布**：`max-w-[1440px]` 居中，区段间采用 `border-b border-[var(--ds-color-border-subtle)]` 或 `divide-x`/`divide-y` 细线分隔，不再包裹外层 `<Card>`。
- **响应式栅格**：核心摘要支持 3/4 列指标条或 `2+1+1` 响应式 Bento 栅格；主分析区按内容权重采用 `7+5`、`6+6`、`5+7`、`8+4` 十二栅格，移动端自动单列堆叠。

### 3.2 各空间信息架构
- **态势（`SituationView`）**：直接使用原版 `MagicBento`（`@react-bits/MagicBento-TS-CSS`）贯穿三区统一卡片语法——顶栏采用 `SituationGlideSelect` 选择时点与历史案例；Zone 1（`2+1+1` 核心摘要 Bento：CFSI 综合压力 `colSpan: 2` 搭配 `Counter` 滚动读数与 `CfsiHeadroomGauge` 警戒余量半圆仪表、主要压力源 `colSpan: 1`、可点击最近研判 `colSpan: 1`） → Zone 2（`7+5` 主区：ECharts 同组十字准星联动 + 可点击钉住日期截面回放的走势/热力图表 Bento、嵌入真实历史 `DimSparkline` 的六大市场变化排行 Bento 或雷达图，时间范围与展示方式通过 `SegmentedControl` 切换，口径局限收进 `<Popover>`） → Zone 3（`6+6` 传导与记录区：左侧 `2+1+1` 归因 Bento 承载可点击联动维度的有向传导拓扑 `TransmissionChainGraph`、`Top 4` 与 `@shadcn/chart` 模态归因环形图 `ModalityDonutChart`，右侧历史研判记录可点击 Bento 条目，5 条以外折叠进 `<details>`）。
- **研判（`InvestigationView`）**：顶部结论摘要 Hero（定级、`MD/JSON/JSONL/案卷` 单一导出栏、分区锚点导航、4 列无框概率条） → R0–R5 推演过程板（通过 `SegmentedControl` 切换 `协同泳道` / `阶段流水`） → 开放式追问与 A2UI 对话区 → 结构化决策档案（三方左色标观点列 → 平铺分歧对比 → 置信度与损失 + R5 质量核验清单 → 人工复核与备注），右侧按需滑出 `EvidenceDrawer`（`<Sheet>`）。
- **研究（`ExperimentsView`）**：双模式切换（`消融对比` / `历史危机回测`，顶栏、测试组 `P1/P2/P3` 与柱状图指标范围均通过 `SegmentedControl` 控制）+ 按需参考研判锚点条 → 配置条与指标口径 `<Popover>` → `8+4` 损失对比柱状图与达标率摘要 → 可排序对比主表 / 5 场历史危机 `+5/+10/+20天` 演进网格。

## 4. 组件词汇

- **通用工作台基元**（`@cbr-maw/design-system`）：`Button`、`IconButton`、`Badge`、`StatusDot`、`Alert`、`RiskBadge`、`Dialog`、`HoverCard`、`Kbd`、`Toaster`、`Tooltip`、`EmptyState`、`Skeleton` 及 A2UI 渲染层（`@cbr-maw/a2ui-catalog`、`@cbr-maw/a2ui-react`）。
- **分析空间 UI 基元**（`apps/web/src/components/ui/*`，基于 `radix-ui` 封装并绑定 `--ds-*`；`apps/web/components.json` 登记 shadcn 注册表路径）：`Alert`、`Badge`、`Button`、`Card`（仅用于独立内部容器或小卡，不作外墙）、`Chart`（基于 `@shadcn/chart` + Recharts，使用主题感知内联令牌映射，无 `dangerouslySetInnerHTML`）、`Checkbox`、`Input`、`Label`、`Popover`、`Progress`、`ScrollArea`、`Select`、`Separator`、`Sheet`、`Skeleton`、`Table`、`Tabs`、`Textarea`、`Tooltip`。
- **态势顶栏平滑选择器**（`apps/web/src/components/GlideSelect.tsx` + `GlideSelect.css` + `SituationGlideSelect.tsx`，来源 `@react-bits/GlideSelect-TS-CSS`）：替换「态势」顶栏的时间点与历史案例 `<Select>`，保留角点弹出缩放、菜单行间滑动高亮与键盘/拖拽擦拭交互，图标统一对齐 `lucide-react` 并按 `useUiStore` 同步 Primer Light（`#f6f8fa` 面 / `#eaeef2` 高亮 / `#d1d9e0` 边）与 Dark（`#111111` 面 / `#1f1f1f` 高亮 / `#2e2e2e` 边）令牌，样式置于 `@layer components` 并保留 `:focus-visible` 焦点环与 `prefers-reduced-motion` 降级。
- **态势滚动数字读数**（`apps/web/src/components/Counter.tsx` + `Counter.css`，来源 `@react-bits/Counter-TS-CSS`）：用于「态势」Zone 1 的 CFSI 指数、主导市场压力值与最近一次研判置信度，关闭首屏入场抖动（`intro={false}`），仅在切换时间点、案例或刷新变化时滚转数值，缺失数据时回退 `—`（样式置于 `@layer components`，自动尊重 `prefers-reduced-motion: reduce`）。
- **全站统一橡皮筋分段选择器**（`apps/web/src/components/RubberSegment.tsx` + `RubberSegment.css` + `SegmentedControl.tsx`，来源 `@react-bits/RubberSegment-TS-CSS`）：
  - **覆盖范围**：作为全系统唯一分段切换原语，统一替换了 7 处分段控制器——「态势」时间范围（`近7天/近30天/近90天/全部`）与展示方式（`变化排行/雷达图`）、「研判」过程视图（`协同泳道/阶段流水`）、「研究」主模式（`消融对比/历史危机回测`，`size="md"`、`equalSlots={false}`）、测试组（`P1/P2/P3`）与指标范围（`全部指标/核心对比`）、以及「设置 → 数据与采集」通知最低等级（`中/高/极高`）。「资料库」顶部的全宽下划线二级页签（`数据源台账/上传解析/案例记忆`）仍保留 `TabsList` / `TabsTrigger` / `TabsPanel` 以区分页面级导航与工具内分段切换。
  - **视觉与尺寸规范**：保留 React Bits `RubberSegment` 原版几何比例与交互（`size="sm"` `28px` / `size="md"` `36px`，`radius={10}`、`inset={3}`、滑块圆角 `7px`，无额外外框描边）；深色使用原版默认配色（`#27272a` 轨 / `#fafafa` 滑块 / `#18181b` 选中文字 / `#fafafa` 未选中文字），浅色将未选中轨道底色对齐系统组件灰色（`#eaeef2` 轨 / `#ffffff` 滑块 / `#1f2328` 选中文字 / `#424a53` 未选中文字）。
  - **几何与动画实现约束**：基于 `motion/react` 驱动 `clip-path: inset(...)` 实现点击拉伸形变、落位回弹（squash & relax）以及指针滑块拖拽（`setPointerCapture` + velocity projection）；保持原版无边框盒模型以免 `getBoundingClientRect()` 测量坐标偏移；`prefers-reduced-motion: reduce` 下自动退化为瞬时切换。
- **态势全区原版 Bento 容器**（`apps/web/src/components/MagicBento.tsx` + `MagicBento.css`，来源 `@react-bits/MagicBento-TS-CSS`）：在 `SituationView` 中直接调用原版 `MagicBento`（通过 `theme={isDark ? 'dark' : 'light'}` 同步明/暗模式，仅传入 `columns` / `rowHeight` / `autoRows` / `gap` / `radius` / `textAutoHide={false}` 等原生布局属性），覆盖 Zone 1–3 全部卡片与列表；图表容器仅在 ECharts 区域关闭聚光灯（`enableSpotlight={false}`、`clickEffect={false}`）以免遮挡提示框。
- **全站高光操作按钮**（`apps/web/src/components/SpecularButton.tsx` + `SpecularButton.css` + `SituationSpecularButton.tsx`，来源 `@react-bits/SpecularButton-TS-CSS`）：覆盖「态势」「研判」「研究」「AI 工作台」「资料库」「诊断」「设置」及引导/浮层的核心操作按钮（`primary` / `secondary` / `destructive` / `ghost` / `outline` 与 `sm` / `md` / `lg` / `loading`）；样式置于 `@layer components` 以兼容 Tailwind 工具类尺寸与全局 `:focus-visible` 焦点环，并通过 `useUiStore` 自动同步浅/暗配色与光标策略（含 `asChild` 下载链接、`PopoverTrigger`、图标/标签胶囊及复合卡片仍保留 `Button`）。
- **AI 对话与追问输入栏**（`apps/web/src/components/PromptBar.tsx` + `PromptBar.css` + `AgentPromptBar.tsx`，来源 `@react-bits/PromptBar-TS-CSS`）：接入 `AI 工作台`（`AgentStage`，移除上方分割线、宽 `760px`）与「研判」`追问与交互分析`（`InvestigationView`，全宽自适应），保留组件原版样式，深色沿用原版默认配色（`#27272a`），浅色采用系统中性灰底色（`#eaeef2` 底 / `#1f2328` 文字 / `#f6f8fa` 浮层菜单），支持 `@` 上下文引用与本地资料上传（CSV / Excel / PDF）、`/` 快捷指令（工作台：`/总结`、`/巡检`、`/盘中`、`/复盘`、`/索引`；研判追问：`/分歧`、`/证据`、`/应对`）、真实运行时模型回显与发送/停止形变按钮。
- **首次进入欢迎页字形故障背景**（`apps/web/src/components/LetterGlitch.tsx` + `LetterGlitch.css`，来源 `@react-bits/LetterGlitch-TS-CSS`）：作为全屏 `WelcomeOverlay` 的背景氛围层（`pointer-events-none fixed inset-0 z-0`），按 `useUiStore.theme` 自动切换明/暗色板（`lightMode`），通过 `baseOpacity={0.22}`、`cursorRadius={220}`、`glitchAmount={0.68}`、`centerFade={0.38}` 与 `edgeFade={0.08}` 强化跟随光标区域的字形显影与故障火花（保留点击撕裂效果 `clickEffect="tear"` 并柔和避让居中文案），在 `prefers-reduced-motion: reduce` 下保持静态。
- **可访问性与键盘**：所有下拉、弹出层、选项卡、抽屉均由 Radix 实现 Esc 关闭、方向键切换与焦点还原；`RubberSegment` 采用 WAI-ARIA `role="radiogroup"` / `role="radio"`，支持左右/上下方向键及 `Home` / `End` 切换与原版 `:focus-visible` 焦点环；`MagicBento` 可点击卡片支持 `Enter`/`Space` 触发与 `focus-visible` 焦点环；图表（`EChartBox`）均提供 `role="img"` 与语义化 `aria-label`。

## 5. 交互与反噪音约束

- **按下即反馈**：`:active` 缩放 `0.985`，`--dur-fast`；不做点击后延迟动画。
- **焦点可见**：全局 `:focus-visible` 统一 `2px` 蓝环 + `2px` offset（浅色 `#0969da`），不允许无替代指示的 `outline-none`。
- **动效只表达状态变化**，不做装饰，且默认无位移：
  - 路由切换只做透明度显影，**禁止平移**；从全屏工作台返回不给侧栏加滑入。
  - AI 侧舱宽度过渡走 `--dur-slow`；拖动改宽（`useResizableWidth.ts`）时关闭过渡并跟手。
  - 切会话时先定位到记忆的滚动位置（`scrollMemory.ts`）再显影，带安全兜底，不长期停留在透明态。
  - 聊天滚动条（`.scrollbar-on-hover`）默认隐藏、悬停显现且轨道占位，避免左右抖动；尊重 `prefers-reduced-motion` 等系统偏好。
- **空状态轻量化与自然文案**：无运行数据时使用单行 `min-h-[44px]` 虚线提示条；避免重复按钮或说明，优先使用自然直观的中文表达（如 `三方协同`、`警戒线`、`人工复核`、`历史研判记录`）；`font-mono` 只用于数字、日期、代码与 ID。

## 6. 桌面端窗口

- macOS：`titleBarStyle: 'hiddenInset'` + `trafficLightPosition {x:14,y:14}`，保留系统红绿灯；内容区左侧留 80px。
- Windows：`titleBarOverlay` 配合自绘 `WindowControls`（只在 `window.cbrDesktop` 存在且非 darwin 时渲染）；Linux：`hidden` + 自绘按钮。
- 顶栏是唯一 `-webkit-app-region: drag` 区域，内部交互元素逐个标记 `no-drag`。
- 首帧前由 `apps/web/public/theme-init.js` 外部脚本读取 `localStorage.cbr_theme` 或 `prefers-color-scheme` 设置 `data-theme`，避免闪白（遵循 CSP `'self'` 策略，禁止内联脚本）。
- 布局使用 `h-full` / `h-dvh` 与 `min-h-0` 滚动容器；禁用外层滚动溢出。

## 7. Tailwind v4 + monorepo 约束

1. `apps/web/src/index.css` 必须用 `@source` 登记 `packages/design-system`、`packages/a2ui-react`、`packages/a2ui-catalog`（以及 `streamdown` / `@openuidev/react-lang`），否则这些包里的工具类不会生成 CSS。
2. `packages/design-system/src/tokens.css` 的基类写在 `@layer base` 与 `@layer components` 内，避免覆盖 Tailwind 工具类。

## 8. 导航与状态边界

- 路由是唯一真源：TanStack Router + hash history，路径 `#/{space}`，`space` 只接受 `apps/web/src/lib/spaces.ts` 白名单（`ai`、`situation`、`investigation`、`experiments`、`library`、`doctor`、`settings`）。
- 可深链接参数：`run`（某次研判）、`campaign`（历史档案）、`panel`（`card`/`data`/`history`）、`asof`、`mode`。
- Zustand 拆三份，禁止混放：`store/ui.ts`（主题、侧栏、AiDock、6 步新手引导）、`store/case.ts`（当前时点、决策卡、证据抽屉）、`store/run.ts`（流式事件与对话）。
- 本地持久化只存界面偏好（如 `cbr_theme`、`cbr_sidebar_collapsed`、`cbr_ai_dock_open`、面板宽度与滚动记忆 `lib/scrollMemory.ts`），不缓存服务端业务数据。
- 服务端数据一律归 React Query；API 统一走 `apps/web/src/lib/api.ts`，SSE 使用 `eventsource-parser`。

## 9. 桌面端行为与安全基线

- 视图同步加载并空闲预取；正文外默认禁止文本选择与链接拖拽，`main`、弹层、输入框与代码块仍可选中复制。
- 光标策略（混合）：主操作按钮与链接为 `pointer`，其余密集按钮/菜单/选项卡保持箭头。
- Electron 安全基线不可回退：`sandbox` 与 `contextIsolation` 常开、`nodeIntegration: false`、权限请求全拒、导航按 URL 源精确比对、`window.open` 仅放行 `https` 外链。
- 本地 API 只接受 `cbr-app://local` 与 localhost 来源，拒绝 `Sec-Fetch-Site: cross-site`。

## 10. 工程验证与验收

- 门禁：`npx.cmd biome check`、`pnpm typecheck`、`pnpm test`、`pnpm --filter @cbr-maw/web build`、`pnpm verify:contracts` 均需通过，不得放宽 `biome.json` 或 `tsconfig` 规则。
- 对比度回归：Shell/Geist 基线由 `packages/design-system/src/contrast.test.ts` 锁定（正文与语义色在四类表面均 ≥ 4.5:1）。
- 可访问性与键盘：每个视图唯一 `h1`、`main`/`nav`/`header` 地标齐全；键盘可完成空间切换、命令面板开关、标签页切换与弹层焦点还原。
