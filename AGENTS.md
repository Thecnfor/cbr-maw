# AGENTS.md

本文件是唯一强制入口。在本仓库工作的 AI 代理先读完本文件，再按需展开其他文档；其他文档只能补充细节，不能覆盖这里的约束。

## 开工前

| 目的 | 文档 |
| --- | --- |
| 项目是什么、怎么跑 | [README.md](README.md) |
| 文档地图 | [docs/INDEX.md](docs/INDEX.md) |
| 改 UI 前的硬规则 | [DESIGN.md](DESIGN.md) |
| 改 UI / 新增组件 | [frontend-design-system.md](docs/architecture/frontend-design-system.md) |
| 写界面文案、术语取舍 | [copy-style.md](docs/architecture/copy-style.md) |
| 改协议、字段、错误码 | [contracts/README.md](contracts/README.md) |
| 进程划分与 R0–R5 | [final-design.md](docs/architecture/final-design.md) |
| 编排、ACI、JEV、桌面拓扑 | [harness-redesign.md](docs/architecture/harness-redesign.md) |
| 态势 / 研判 / 研究三个空间 | [core-spaces-product-design.md](docs/architecture/core-spaces-product-design.md) |
| 认领 issue、分支、PR、agent 自治与合并边界 | [CONTRIBUTING.md](CONTRIBUTING.md) |
| 发布、版本号与回合流程 | [release.md](docs/guides/release.md) |

- **先确认任务来源**：只处理已 `ready`、未分配且没有 `in-progress` 的 issue；开始前留言方案。无 issue 的临时任务必须由维护者明确授权，并在 PR 写 `No-Issue: 原因`。
- **独立工作区**：每个 issue 使用 `.local-workspace/worktrees/<issue>` 独立 worktree；不得在他人有未提交改动的 checkout 中切分支、stash 或提交。
- **分支与 PR**：从最新 `develop` 切 `type/issue-slug`；PR 指向 `develop`，标题符合 Conventional Commits，正文填写关联 issue、回归证据和验证命令。
- **自治边界**：普通 PR 仅在 CI、`pr-policy` 全绿且证据齐全时可 auto-merge 到 `develop`；高风险路径必须等维护者 code owner approval。禁止合并 `main`、打 tag、发 Release、改保护规则或 secrets，禁止自行修改治理文件和新增未登记依赖。完整规则见 [CONTRIBUTING.md](CONTRIBUTING.md#代理开发附加规则)。
- **纯桌面交付**：唯一产品形态是 Electron 桌面应用（`apps/desktop`），渲染层经 oRPC `MessagePort` 直连 `utilityProcess`，不监听 HTTP 端口。
- **现成库优先**：优先使用已登记的现成库，禁止绕过库自造轮子（如手写重试、手写拖拽、手写表格、手写局部 JSON 解析）。
- **单文件上限**：TS/TSX 单文件硬上限 600 行（`pnpm arch:check` 阻断）。
- **硬约束**：
  - **不伪造数据**。内核缺失数据时显式失败（`E_DATA_MISSING`），不加默认值、均值填充或插值。
  - **LLM 不产数值**。数值由确定性工具计算后回填；动态 UI 数值字段只接受 `ref("ev_xxx")`。
  - **契约优先**。唯一真源为 `packages/contracts`（Zod v4），`pnpm contracts:sync && pnpm verify:contracts` 同步并校验 `contracts/` 与三语言实现。
  - **环境变量单源**。全部环境变量在 `packages/contracts/src/env.ts` 定义，经 `packages/core/src/config/env.ts` 解析，禁止业务代码裸读 `process.env`。
  - **UI 只用设计系统**。业务页不直接引用 `radix-ui` 或 `ui/*`；不写 hex，不用 `text-[13px]` 等任意值；一个视图只保留一个高对比主操作。硬规则见 [DESIGN.md](DESIGN.md)。
  - **权限默认拒绝**。新增工具或主体时同步更新 `configs/roles.json` 的 `tool_permissions`，门卫按 `default_deny=true` 工作。
  - **桌面端安全基线不回退**：`sandbox`、`contextIsolation`、`nodeIntegration: false`、权限全拒、导航按源精确比对。

## 唯一技术栈台账（Approved Stack Registry）

每种能力只允许使用下表指定库，禁止引入或手写第二套实现：

| 能力 | 唯一指定库 | 备注 |
| --- | --- | --- |
| 桌面构建与开发 | `electron-vite` | 单命令驱动 `main / preload / utility / renderer` |
| 应用自动更新 | `electron-updater` | 锁定 6.8.12 与 electron-builder 26 配套；主进程持有，GitHub Releases 源 |
| LLM 网络代理 | `undici` | 仅经 `proxyAwareFetch` 使用；按系统/环境代理解析结果直连或 CONNECT |
| 跨进程通信 | `@orpc/server` · `@orpc/client` | `MessagePort` 直连与本机 UDS/Named Pipe（CLI/MCP 复用） |
| OIDC / OAuth 桌面登录 | `openid-client` | Hydra 授权码 + PKCE、discovery、token 刷新；禁止另写协议实现 |
| Agent 循环与工具 | `ai`（Vercel AI SDK）+ `@ai-sdk/openai-compatible` · `@ai-sdk/anthropic` · `@ai-sdk/google` | 含 `ToolLoopAgent`、`parsePartialJson`、`experimental_decide` |
| MCP 服务接入 | `@modelcontextprotocol/sdk` | `packages/cli` stdio MCP Server（9 个高内聚工具与 URI 资源） |
| 有状态工作流图 | `@langchain/langgraph` | R0–R5 确定性 `StateGraph` |
| 动态拓扑编排 | `@xyflow/react` · `@dagrejs/dagre` | 分层多助手协同拓扑与自动布局 |
| 重试退避 | `p-retry` | 禁止手写指数退避循环 |
| 轨迹可观测 | `@opentelemetry/api` · `@opentelemetry/sdk-trace-base` | 接入 `ai` `experimental_telemetry` 输出脱敏 JSONL |
| 离线 Prompt 优化 | `@ax-llm/ax` | 仅限 `tools/gepa_optimize.mjs` 离线脚本 |
| 动态生成式 UI | `@openuidev/react-lang` | 封装于 `@cbr-maw/design-system/a2ui` |
| 面板拖拽改宽 | `react-resizable-panels` | 禁止手写 pointer 拖拽宽度 |
| 数据表格 | `@tanstack/react-table` | 封装为 `design-system` `<DataTable>` |
| 长列表虚拟化 | `@tanstack/react-virtual` | 封装为 `design-system` `<VirtualList>` |
| 表单与校验 | `react-hook-form` + `@hookform/resolvers` + `zod` | 全表单统一使用 |
| Markdown 渲染 | `streamdown` | 禁止手写正则 Markdown 解析 |
| 状态与持久化 | `zustand`（`persist` 中间件）+ `@tanstack/react-query` | 禁止业务页散落 `localStorage` |
| 动效分工 | `motion`（布局/入场）· `gsap`（时间线/SVG）· `tw-animate-css`（Radix 弹层） | 禁止原生 `element.animate` |

## 文档与注释纪律

- 只写当前事实。不写历史评价、失败尝试、旧方案对比、"为什么当初这样做"。
- 不写版本化架构字眼：`v1` / `v2` / `Phase N` / `§x.y` / 旧接口 / 已废弃。版本号只用于真实数据（契约版本、发布版本）。
- 不写无用日志与无信息量文案。日志只保留可操作信息：发生了什么、影响是什么、下一步做什么。
- 同一概念全仓只有一个叫法，以 [copy-style.md](docs/architecture/copy-style.md) 的术语表为准。
- 文档互相链接。新增文档先在 [docs/INDEX.md](docs/INDEX.md) 登记，再被引用。

| 改动类型 | 位置 |
| --- | --- |
| 桌面主进程 / Preload / Utility | `apps/desktop/src/{main,preload,utility}/` |
| 桌面渲染界面 | `apps/desktop/src/renderer/features/<space>/`，复用 `@cbr-maw/design-system` |
| CLI 与 MCP Server | `packages/cli/src/`（`@cbr-maw/cli`，二进制 `cbr`） |
| 契约唯一真源 | `packages/contracts/src/`（`pnpm contracts:sync` 导出 `contracts/`） |
| 编排与业务逻辑 | `packages/core/src/` |
| 数值工具 / 查询 / 统计 | `services/kernel/src/` |
| 数据源与抓取 | `services/collector/` 与 `configs/sources.json` |
| 角色与 Prompt | `configs/roles.json`、`configs/prompts/` |
| 文档与 ADR | 领域词典 `CONTEXT.md`、架构决策 `docs/adr/`、设计 `docs/architecture/`、指南 `docs/guides/`；内部归档只放本地 `docs/archive/`，不提交 |

## 验证

```bash
pnpm typecheck && pnpm check && pnpm knip && pnpm arch:check
pnpm test && pnpm verify:contracts
pnpm prompts:lint && pnpm prompts:test
pnpm version:check
```

提交前至少跑 `typecheck` 与 `check`。Node 项目启动用现成的 dev server，不要为了「干净」反复 build 破坏缓存；真出问题时再按框架惯例清缓存重来。

## 文档同步

改了架构、命令、端口、版本号或目录结构，同步更新 README 与 `docs/` 下对应文件。移动 `docs/` 内文件后跑一次：

```bash
grep -rn "docs/" --include='*.md' . --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=build
```

## 不要做

- 不提交 `build/`、`dist/`、`out/`、`coverage/`、`.local-workspace/`、`.env`。
- 不提交整个 `data/`：业务数据由服务端提供，本地目录只用于模型缓存或遗留文件；也不提交 `docs/archive/`、根目录 `TODO.md` 和一次性验收实测报告。
- 不为通过检查而放宽 `biome.json` 或 `tsconfig` 规则。
- 不在没有代码改动的情况下重复发同一个版本号；发布流程见 [docs/guides/release.md](docs/guides/release.md)。
