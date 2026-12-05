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
| 动效 | `--ease-out`、`--dur-fast 140ms / base 180ms / slow 260ms` | 反馈 ≤ 180ms |
| 层级 | `--z-sticky 10 / overlay 40 / modal 50 / toast 60` | 禁止任意 z 值 |

字号只用六档，通过 Tailwind 工具类消费：`text-meta` 12（元信息）、`text-dense` 13（表格与密集区）、`text-body` 14（正文）、`text-subtitle` 16（区块标题）、`text-title` 20（页面标题）、`text-display` 30（仅引导页）。禁止 `text-[13px]` 这类任意值。

字体：正文 Geist Sans，编号/时间/数值 Geist Mono。Inter 与 JetBrains Mono 已退役。

## 3. 组件词汇

全部从 `@cbr-maw/design-system` 导入。基元是 shadcn 结构（`src/ui/*`），领域组件（`RiskBadge`、`StatusDot`、`Metric`、`EmptyState`、`SegmentedControl`）在其上组合。键盘与焦点行为一律用 Radix 实现，**不允许手写 tabindex / Esc / 焦点陷阱**。业务页禁止直接引用 `radix-ui` 或 `ui/*`。

| 场景 | 组件 |
| --- | --- |
| 操作 | `Button`（primary/secondary/ghost/danger/subtle，`loading`）、`IconButton`（必填 `label`） |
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

- **按下即反馈**：`:active` 缩放 0.985，`--dur-fast`；不做点击后的延迟动画。
- **焦点可见**：全局 `:focus-visible` 统一 2px `--focus-ring` + 2px offset；输入框由 `.field` 或容器 `focus-within` 承担，不允许 `outline-none` 裸奔。
- **键盘**：`Ctrl/⌘ K` 命令面板；Radix 对话框 Esc 关闭、焦点陷阱、关闭后焦点回到触发元素；Tabs 方向键切换。
- **错误就地显示**：错误出现在触发它的控件旁；危险操作有撤销或确认。
- **空状态教用法**：一句说明 + 一个明确下一步。
- **动效只表达状态变化**，不做装饰，且默认无位移：
  - 路由切换只做 120ms 透明度显影，**禁止平移**（平移会让切换像网页“向上飘”）；从全屏工作台返回也不再给侧栏加滑入。
  - 面板开合走宽度过渡 `--dur-slow`；拖动改宽时关闭过渡并跟手。
  - 切会话：layout 阶段先隐藏新内容 → 定位到该会话记忆的滚动位置 → 320ms 显影。隐藏由 React 状态驱动并带 800ms 安全兜底，任何情况下不得长期停在透明。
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
- 默认 1600×1000，最小 1240×760；右侧决策面板 460px，窗口不足宽度时整栏隐藏，不压缩内容硬塞。
- 布局用 `h-dvh` 与 `min-h-0` 滚动容器；禁止 `h-screen`。

## 6. Tailwind v4 + monorepo 约束

两条都踩过，别回退：

1. `apps/web/src/index.css` 必须用 `@source` 登记 `packages/design-system`、`packages/a2ui-react`、`packages/a2ui-catalog`。否则这些包里的工具类根本不会生成 CSS，组件静默失效。
2. `tokens.css` 的基类写在 `@layer base` 与 `@layer components` 内。写在 layer 外会排在 Tailwind 工具层之后，导致 `py-0`、`w-auto` 这类覆盖全部失效。

## 8. 导航与状态边界

- 路由是唯一真源：TanStack Router + hash history，路径 `#/{space}`，`space` 只接受 `lib/spaces.ts` 白名单。
- 可深链接参数：`run`（某次研判）、`campaign`（历史档案）、`panel`（card/data/history）、`asof`、`mode`。刷新与分享必须回到同一视图。
- Zustand 拆三份，禁止混放：`store/ui.ts`（主题、侧栏、引导、过程抽屉开合）、`store/case.ts`（当前案件与决策卡）、`store/run.ts`（流式事件与对话，rAF 合帧写入）。
- 本地持久化只存界面偏好：`cbr_theme`、`cbr_color_convention`、`cbr_sidebar_collapsed`、`cbr_ai_dock_open`、`cbr_process_drawer_open`、面板宽度，以及按「面板 + 会话」记录的滚动位置（`lib/scrollMemory.ts`）。服务端数据不落这些键。
- 服务端数据一律归 React Query，不在 store 里缓存。
- API 统一走 `lib/api.ts`：非 2xx 抛 `ApiError`，默认 20s 超时，外部 signal 与超时任一触发即中断；SSE 用 `eventsource-parser`。

## 9. 工程约束

- `pnpm lint`（Biome）与 `pnpm typecheck` 必须无 error；warning 允许存在但不新增。
- `pnpm knip` 报告未使用导出与依赖，按需清理，不作为阻断门。
- 渲染期异常由 `AppErrorBoundary` 兜底，不允许白屏。
- TypeScript 7 不再自动加载 `@types/*`：Node 侧 tsconfig 显式 `"types": ["node"]`，Web 侧 `"types": ["vite/client"]`。
- Vitest 5 默认不排除 `dist`：各包 test 脚本统一加 `--exclude '**/dist/**'`，避免构建产物中的测试被重复执行。
- 依赖版本以各 `package.json` 为唯一真源；受 `minimumReleaseAge`（7 天）约束，只能取“最新成熟版”，不追刚发布的版本。

## 10. 桌面端行为与安全基线

- 视图一律同步加载：桌面端资源在本地，切换空间不允许出现「加载中」或骨架屏；首屏空闲时预取各视图首屏数据。
- 禁用网页手势：正文外默认不可选中、不显示手型光标、禁用捏合缩放与链接拖拽；`main`、弹层、输入框与代码块仍可选中复制。
- 光标策略（混合）：主操作按钮与链接 `pointer`，其余按钮、菜单、选项卡保持桌面箭头；不允许全站手型。
- 面板：AI 侧舱与过程抽屉左缘可拖动改宽（带最小/最大钳制），拖动时关闭宽度过渡、悬停加粗边界并显示 `col-resize`；宽度与聊天滚动位置持久化到 `localStorage`。
- Electron：`sandbox` + `contextIsolation` 常开、`nodeIntegration` 关闭、权限请求全拒、导航按 URL 源精确比对（防前缀绕过）、`window.open` 仅 https 外链交给系统浏览器、右键菜单只保留编辑能力。
- 本地 API 只接受 `cbr-app://local` 与 localhost 来源，并拒绝 `Sec-Fetch-Site: cross-site`；上传文件名取 basename 并过滤字符，单文件上限 50MB，ZIP 单成员解压上限 256MB。
- 依赖安全以 `pnpm audit --prod` 为准，必须 0 漏洞；未使用且存在公告的依赖直接删除（如旧版 `xlsx`）。

## 7. 验收

- 对比度（`packages/design-system/src/contrast.test.ts` 锁定 Geist 基线）：深色正文、次要、最弱文字在 sunken/base/inset/elevated 四种表面上均 ≥ 4.5:1；浅色同测。语义色在面板底上均 ≥ 4.5:1。
- 每个视图：唯一 `h1`、`main`/`nav`/`header` 地标齐全、无未命名按钮、无未标注表单控件、无重复 id。
- 键盘可完成：切空间、开合命令面板、切换标签页、关闭弹层并回到原焦点。
- 图表：每张图有 `role="img"` 与一句 `aria-label` 替代文本；入场动画 ≤ 420ms。
- 首次启动向导按欢迎、主题与涨跌配色、模型接入、进入方式四步组织；设置可重新打开，重开时允许关闭。
- 主题持久化：`localStorage.cbr_theme` 保存显式的明暗选择；选择跟随系统时移除此键并按 `prefers-color-scheme` 解析。涨跌配色以 `cbr_color_convention` 保存 `cn / intl / mono`。
- 主题预览缩略图使用设计系统的 `data-theme-preview="dark|light"` 作用域，与应用主题复用同一套令牌。
