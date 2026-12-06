# 前端设计与交互规范

- 日期：2026-12-03
- 状态：生效。改动 UI 前先读这一页，新组件先加到 `packages/design-system`，不要在业务页里另起一套。

## 1. 定位

产品是**操作界面**（Operate），不是展示页。判断标准只有一条：熟悉这一行的分析师能否立刻信任每个控件。

由此推出三条取舍：

- 视觉基线：**Vercel / Geist**。纯中性冷灰（无暖调）、黑白单强调、1px 描边、控件 6px 圆角。
- 密度让位于可读性：正文 14px、密集正文 13px、元信息 12px；全站不再出现小于 12px 的文字（等宽编号也不再破例）。
- 一个视图只保留一个高对比强调（主操作按钮）。状态色只表达状态，不做装饰。
- 熟悉优先于新奇：标准侧栏、标签页、命令面板、原生下拉。动画只表达状态变化。

## 2. 令牌

真源：`packages/design-system/src/tokens.css`。业务代码只用 `var(--…)`，不写 hex，不用 Tailwind 调色板。数值是 Geist 冷中性灰；shadcn 的 `--background` / `--primary` / `--ring` 等变量全部指向同一套值，不另立第二份色板。

| 类别 | 令牌 | 用法 |
| --- | --- | --- |
| 表面 | `--surface-sunken / base / elevated / inset / overlay` | 窗口底 / 内容面 / 浮起与 hover / 凹陷输入区 / 弹层 |
| 描边 | `--border-subtle / default / strong` | 分区 / 控件 / 强调边界 |
| 文字 | `--text-primary / secondary / tertiary` | 正文 / 次要 / 元信息 |
| 主操作 | `--accent-primary / --accent-ink / --accent-hover` | 反相实心按钮，唯一强调 |
| 状态 | `--{ok,info,warn,danger,idle}-{solid,ink,tint,border}` | solid 只给点/线/图标；ink 只给文字；tint/border 只给底与描边 |
| 角色 | `--role-{regulator,institution,investor}-{ink,tint}` | 与状态色隔离，避免“谁”和“多严重”撞色 |
| 层级 | `--shadow-e1 / e2 / e3` | 浮起卡 / 弹层 / 模态 |
| 动效 | `--ease-out`、`--dur-fast 140ms / base 180ms / slow 260ms / reveal 320ms` | 反馈 ≤ 180ms；reveal 只用于切会话显影 |
| 层级 | `--z-sticky 10 / overlay 40 / modal 50 / toast 60` | 禁止任意 z 值 |

字号只用六档，通过 Tailwind 工具类消费：`text-meta` 12（元信息）、`text-dense` 13（表格与密集区）、`text-body` 14（正文）、`text-subtitle` 16（区块标题）、`text-title` 20（页面标题）、`text-display` 30（仅引导页）。禁止 `text-[13px]` 这类任意值。

字体：正文 Geist Sans，编号/时间/数值 Geist Mono。

Token 数量只有一个展示口径：`formatTokenCount`（过万用「万」、过亿用「亿」），禁止页面各自写 k / M / 原始数字。

## 3. 组件词汇

全部从 `@cbr-maw/design-system` 导入。基元是 shadcn 结构（`src/ui/*`），领域组件（`RiskBadge`、`StatusDot`、`Metric`、`EmptyState`、`SegmentedControl`）在其上组合。键盘与焦点行为一律用 Radix 实现，**不允许手写 tabindex / Esc / 焦点陷阱**。业务页禁止直接引用 `radix-ui` 或 `ui/*`。

| 场景 | 组件 |
| --- | --- |
| 操作 | `Button`（primary/secondary/ghost/text/danger/subtle，`loading`）、`IconButton`（必填 `label`）；`text` 专用于折叠触发器等纯文字操作，hover 只变色、不出现底色块 |
| 折叠 | `Collapse`（内容常驻，`grid-template-rows` 0fr ↔ 1fr 双向过渡；收起时 `inert` + `aria-hidden`）——所有内容展开一律用它，禁止 `open ? … : null` 突现 |
| 状态 | `Badge`、`StatusDot`、`Alert`、`RiskBadge`（风险等级唯一口径 `RISK_META`） |
| 容器 | `Surface`、`Card` 内容一律用 `Surface padding="sm"` |
| 表单 | `Field`、`SelectField`、`Textarea`、`Label`、`Switch`（.field 基类已统一外观与 focus） |
| 导航 | `Tabs / TabsList / TabsTrigger / TabsPanel`（Radix，方向键可用）、`SegmentedControl`（radiogroup） |
| 弹层 | `Dialog` + `DialogContent`（`variant="fullscreen"` 用于阻塞式流程）、`Sheet`（右侧证据抽屉）、`HoverCard`（悬停就地展开，`openDelay` 120ms / `closeDelay` 60ms） |
| 提示 | `Tooltip`（只补全图标与缩写，不重复可见文案） |
| 数据 | `Table / TableHeader / TableBody / TableRow / TableHead / TableCell`、`Metric` |
| 空/载 | `EmptyState`（必须给下一步）、`Skeleton`（结构化占位，不用转圈替代内容） |

业务页禁止出现第二套按钮、标签页、下拉或开关样式。

## 4. 交互规则

- **按下即反馈**：只改变底色/描边，不做缩放与位移（Vercel 克制基线）；反馈时长 `--dur-fast`。折叠触发器例外：用 `Button variant="text"`，hover 只改变文字颜色，不铺底色。
- **折叠只走一种实现**：触发器用 `Button variant="text"`，内容用 `Collapse`，双向都有过渡；不允许条件渲染直接挂载/卸载内容。`pnpm arch:check` 会拦截手写 `grid-rows-[0fr/1fr]` 以及声明了 `aria-expanded` 却没用 `Collapse` 的文件。
- **焦点可见**：全局 `:focus-visible` 统一 2px `--focus-ring` + 2px offset；输入框由 `.field` 或容器 `focus-within` 承担，不允许 `outline-none` 裸奔。
- **键盘**：`Ctrl/⌘ K` 命令面板；Radix 对话框 Esc 关闭、焦点陷阱、关闭后焦点回到触发元素；Tabs 方向键切换。
- **错误就地显示**：错误出现在触发它的控件旁；危险操作有撤销或确认。
- **空状态教用法**：一句说明 + 一个明确下一步。
- **动效只表达状态变化**，不做装饰，且默认无位移：
  - 路由切换只做 120ms 透明度显影，**禁止平移**（平移会让切换像网页“向上飘”）；从全屏工作台返回也不再给侧栏加滑入。
  - 面板开合走宽度过渡 `--dur-slow`；拖动改宽时关闭过渡并跟手。
  - 切会话：layout 阶段先隐藏新内容 → 定位到该会话记忆的滚动位置 → 320ms 显影。隐藏由 React 状态驱动并带 800ms 安全兜底，任何情况下不得长期停在透明。
  - 对话流式态属于会话级全局运行时：切换会话、切换侧舱/全屏、关闭再打开都不中断生成，回到该会话直接读回同一切片。
  - 过程时间线（正文成对）：每一句正文对应其上方的思考/工具轮次。运行中每组过程压成一行，只显示最新一轮工具或思考的快照，思考行随流式增量更新；出现结论后，前面所有「过程 + 正文」再合并为一行任务摘要（耗时 / 工具次数 / 思考段数），只保留最终结论正文，点开可逐组回看。失败步骤永不自动收起。
  - 消息级分支：编辑历史用户消息在原位置分叉，重新生成在同一父节点下追加版本，用 `‹ n/m ›` 就地切换。
  - 会话栏状态只真实派生：生成中克制旋转环、未读点、失败点；排序为 置顶 → 需关注（运行中/未读/失败）→ 时间分组；打开会话即清除未读与失败关注。
  - 动态插入（新消息、系统提示）用 GSAP 做一次轻微显影；批量载入历史不逐条播动画。
  - 聊天滚动条默认隐藏，悬停该区域才显现；轨道始终占位，避免滚动条出现/消失导致抖动。
  - 全部尊重 `prefers-reduced-motion`、`prefers-reduced-transparency`、`prefers-contrast`。

### 禁止

- 卡片套卡片；同屏三种圆角；每个块都加 hover 抬升。
- 全大写/加字距的中文小标题（eyebrow）、`A · B · C` 式装饰性拼接、按钮文案后缀 `→`。
- 渐变文字、彩色光晕、玻璃拟态、装饰性网格底（引导页的细网格是唯一例外，且不再叠加渐变光斑）。
- 等宽字体当“技术感”装饰；等宽只用于编号、时间、数值。

## 5. 桌面端窗口

- macOS：`titleBarStyle: 'hiddenInset'` + `trafficLightPosition {x:14,y:14}`，保留系统红绿灯；内容区左侧留 80px。
- Windows：`titleBarOverlay` 颜色 `#0a0a0a`、`symbolColor #fafafa`、高度 48；Linux：`hidden` + 自绘按钮。自绘按钮只在 `window.cbrDesktop` 存在且非 darwin 时渲染。
- 顶栏 48px，是唯一 `-webkit-app-region: drag` 区域，内部交互元素逐个 `no-drag`。
- 窗口 `backgroundColor` 与 `--surface-sunken` 一致，`ready-to-show` 后再显示，首帧前由 `index.html` 内联脚本定主题，避免闪白。
- 默认 `1600×1000`，最小 `960×640`，由主进程持久化窗口尺寸、位置与最大化状态并在恢复时按显示器 `workArea` 钳制。
- **壳层三级保护**：窗口 `< 1280px` 时导航侧栏自动折叠为 `56px`（流内不挤占主区，可悬浮打开抽屉）；窗口 `< 1100px` 时 `AiDock` 切换为右侧悬浮抽屉（保持同一 Zustand 会话切片，不中断流式生成）；分栏模式经 `react-resizable-panels` 保底主内容区 `≥ 540px`、`AiDock ≥ 280px`。
- **容器查询体系（`@container`）**：`<main>`、工作台面板与 `@cbr-maw/design-system/a2ui` 卡片各自声明 `@container`，多栏与紧凑显隐统一走 Tailwind v4 容器断点（`@md` 448px / `@lg` 512px / `@xl` 576px / `@2xl` 672px / `@3xl` 768px / `@4xl` 896px / `@5xl` 1024px）。`features/*` 与 `a2ui` 禁止使用基于整窗宽度的 `sm:`/`md:`/`lg:`/`xl:`/`2xl:`（由 `pnpm arch:check` 阻断）。
- **窄容器降级与矮窗保护**：`ProcessBoard` 低于 `@4xl` 转为 `R0 + R1–R5` 阶段栈式卡片（零横向滚动）；`SettingsView` 低于 `@3xl` 将左侧菜单转为顶部标签条；`ModelRegistryWorkbench` 按 `@4xl`（三栏）→ `@2xl`（两栏+底部槽位矩阵）→ 单栏降级；`DialogContent` / `CommandPalette` / `WelcomeOverlay` 约束视口剩余高度并在内部滚动，确保 `640px` 矮窗不裁切操作按钮。
- **图表防抖**：`EChartBox` 经 `ResizeObserver` + `requestAnimationFrame` 合帧响应容器缩放，避免拖栏掉帧。
- 布局用 `h-dvh` / `h-full` 与 `min-h-0` / `min-w-0` 滚动容器；禁止 `h-screen`。

## 6. Tailwind v4 + monorepo 约束

两条都踩过，别回退：

1. `apps/desktop/src/renderer/src/index.css` 必须用 `@source` 登记 `packages/design-system`（含 `src/a2ui`）。否则这些包里的工具类不会生成 CSS，组件静默失效。
2. `tokens.css` 的基类写在 `@layer base` 与 `@layer components` 内。写在 layer 外会排在 Tailwind 工具层之后，导致 `py-0`、`w-auto` 这类覆盖全部失效。

## 7. 导航与状态边界

- 路由是唯一真源：TanStack Router + hash history，路径 `#/{space}`，`space` 只接受 `lib/spaces.ts` 白名单。
- 可深链接参数：`run`（某次研判）、`campaign`（历史档案）、`panel`（card/data/history）、`asof`、`mode`。刷新与分享必须回到同一视图。
- Zustand 拆四份，禁止混放：`store/ui.ts`（主题、侧栏、引导、过程抽屉开合）、`store/case.ts`（当前案件与决策卡）、`store/run.ts`（研判流式事件与对话，rAF 合帧写入）、`store/chat.ts`（按会话切片的对话运行时：消息、流式 parts、相位、草稿、版本；流式回调不依赖组件生命周期）。
- 本地持久化只存界面偏好：`cbr_theme`、`cbr_sidebar_collapsed`、`cbr_ai_dock_open`、`cbr_process_drawer_open`、面板宽度，以及按「面板 + 会话」记录的滚动位置（`lib/scrollMemory.ts`）。服务端数据不落这些键。
- 服务端数据一律归 React Query，不在 store 里缓存。
- 跨进程调用统一走 `lib/orpc.ts`（`@orpc/client/message-port` + `@orpc/tanstack-query`），与 `utilityProcess` 经 `MessagePort` 直连，支持请求/响应与流式订阅；业务页禁止裸 `fetch`。

## 8. 工程约束

- `pnpm lint`（Biome）与 `pnpm typecheck` 必须无 error；warning 允许存在但不新增。
- `pnpm knip` 与 `pnpm arch:check` 均作为 CI 阻断门，防止未使用依赖/导出与单文件超限回潮。
- 渲染期异常由 `AppErrorBoundary` 兜底，不允许白屏。
- TypeScript 7 不再自动加载 `@types/*`：Node 侧 tsconfig 显式 `"types": ["node"]`，Web 侧 `"types": ["vite/client"]`。
- Vitest 5 默认不排除 `dist`：各包 test 脚本统一加 `--exclude '**/dist/**'`，避免构建产物中的测试被重复执行。
- 依赖版本以各 `package.json` 为唯一真源；受 `minimumReleaseAge`（7 天）约束，只能取“最新成熟版”，不追刚发布的版本。

## 9. 桌面端行为与安全基线

- 视图一律同步加载：桌面端资源在本地，切换空间不允许出现「加载中」或骨架屏；首屏空闲时预取各视图首屏数据。
- 选择与手势按桌面应用处理：只有对话正文（`[data-selectable]`）、输入框、弹层与代码块可选中复制，其余默认不可选中、不显示手型、禁用捏合缩放与链接拖拽；对话内选中文字后就地浮出「复制 / 引用到对话」，右键菜单提供复制回答、引用到对话、查看执行过程等 Agent-native 动作。
- 光标策略（混合）：主操作按钮与链接 `pointer`，其余按钮、菜单、选项卡保持桌面箭头；不允许全站手型。
- 面板：AI 侧舱与过程抽屉左缘可拖动改宽（带最小/最大钳制），拖动时关闭宽度过渡、悬停加粗边界并显示 `col-resize`；宽度与聊天滚动位置持久化到 `localStorage`。
- Electron：`sandbox` + `contextIsolation` 常开、`nodeIntegration` 关闭、权限请求全拒、导航按 URL 源精确比对（防前缀绕过）、`window.open` 仅 https 外链交给系统浏览器、右键菜单只保留编辑能力。
- 本地 API 只接受 `cbr-app://local` 与 localhost 来源，并拒绝 `Sec-Fetch-Site: cross-site`；上传文件名取 basename 并过滤字符，单文件上限 50MB，ZIP 单成员解压上限 256MB。
- 依赖安全以 `pnpm audit --prod` 为准，必须 0 漏洞；未使用且存在公告的依赖直接删除。

## 10. 验收

- 对比度（`packages/design-system/src/contrast.test.ts` 锁定 Geist 基线）：深色正文、次要、最弱文字在 sunken/base/inset/elevated 四种表面上均 ≥ 4.5:1；浅色同测。语义色在面板底上均 ≥ 4.5:1。
- 每个视图：唯一 `h1`、`main`/`nav`/`header` 地标齐全、无未命名按钮、无未标注表单控件、无重复 id。
- 键盘可完成：切空间、开合命令面板、切换标签页、关闭弹层并回到原焦点。
- 图表：每张图有 `role="img"` 与一句 `aria-label` 替代文本；入场动画 ≤ 420ms。
- 主题持久化：`localStorage.cbr_theme`，首次按 `prefers-color-scheme` 决定。
