# 开发指南

## 环境

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | 22 及以上 | 前端、服务端、桌面端构建 |
| pnpm | 12.23.0（仓库已锁定） | 工作区依赖与脚本 |
| Rust | stable | 编译 `services/kernel` |
| Go | 1.27 | 编译 `services/collector` |

Rust 第一次编译 DuckDB 需要本地 C/C++ 工具链（Linux 上的 `clang`/`gcc`，macOS 的 Xcode Command Line Tools）。这一步会持续几分钟，之后增量编译很快。

## 安装与配置

```bash
pnpm install
cp .env.example .env
```

`.env` 由业务宿主读取（开发调试的 `apps/server`，或桌面端 `utilityProcess`），键值经密钥通道注入。至少填一个模型密钥（`DEEPSEEK_API_KEY` 或 `TYPESAFE_API_KEY`）才能跑通研判；不填也能启动，只是模型相关功能不可用。

## 编译两个 sidecar

主控进程不在运行时自行编译 sidecar，它只认 `build/bin/` 下的可执行体：

```bash
mkdir -p build/bin

# Rust 内核
(cd services/kernel && cargo build --release)
cp services/kernel/target/release/cbr-kernel build/bin/

# Go 采集器
(cd services/collector && go build -o ../../build/bin/cbr-collector ./cmd/collector)
```

Windows 上两个产物都要带 `.exe` 后缀，主控进程按 `process.platform` 拼接文件名。

## 准备数据

演示库由内核离线构建，约 2 分钟：

```bash
pnpm build:demo
```

`data/demo/` 是构建产物，已被 `.gitignore` 忽略。仓库自带 `data/seed/pit_primary_obs.jsonl.gz`（23 条序列、约 4.9 万条观测），全新克隆也能直接构建。

## 启动

> **交付形态只有 Electron 桌面端。** `apps/server` 的 HTTP/SSE 监听仅用于本地
> 开发与接口调试（`pnpm dev` + 纯浏览器访问），不是产品形态。

```bash
pnpm dev
```

这条命令并行启动两个**开发调试进程**：

- `apps/server` → `http://127.0.0.1:3847`（Hono，dev/debug host）
- `apps/web` → `http://localhost:5173`，`/api` 代理到 3847（仅 `import.meta.env.DEV` 生效）

桌面端开发需要先让上面两个进程跑起来，再另开一个终端：

```bash
pnpm dev:desktop
```

Electron 读取 `CBR_DEV_URL`（默认 `http://localhost:5173`）加载页面。渲染层通过
preload 暴露的 `window.cbrBridge` 与 `utilityProcess` 的 `MessagePort` 直连访问
API，业务数据不经过 Main。

**握手与重启**：preload 加载后主动发 `cbr:bridge:request`；Main 每次新建一条
`MessageChannelMain`，把渲染层端口 `send` 给当前 frame、把另一端交给 utility。
reload 与 utility 崩溃重启都会重新握手，`lib/bridge.ts` 的首屏请求会 `await`
就绪而不是先走 HTTP。utility 退出后 Main 按 250ms → 5s 指数退避重启，并对当前
窗口补发新端口；界面顶部显示「业务中心重启中」。生产态没有桥时请求显式失败
`E_BRIDGE_NOT_READY`，不会回退 HTTP。

生产打包后页面由 `cbr-app://local/` 提供，`/api/*` 在 Main 显式 404，业务只在
`utilityProcess` 内处理。桌面端产物分三份：`dist/main/index.mjs`（极薄 Main）、
`dist/preload/index.cjs`（窄桥接）、`dist/utility/index.mjs`（唯一业务与编排中心）。
改这三处的入口都在 `apps/desktop/src/{main,preload,utility}`，端口协议在
`apps/desktop/src/shared/bridge.ts`。

Wayland 会话下 Electron 45 会因 Vulkan 不可用崩溃，`apps/desktop/scripts/dev.mjs` 已自动切到 XWayland。

## 校验

```bash
pnpm typecheck        # 全仓 TypeScript
pnpm check            # Biome 规范与格式
pnpm test             # Vitest（含 ViewContext 覆盖门禁与 GEPA/蜂群/桥协议单测）
pnpm verify:contracts # contracts/ 的 Schema 与示例一致性
pnpm prompts:lint     # Prompt Registry 结构、片段引用与变量一致性
pnpm smoke:aci        # ACI 动词、门卫、污点传播与信封落盘冒烟
pnpm eval:gates       # 决策卡四项硬门槛（PIT/数值/证据绑定/越权）
```

### 真 Electron 桥 bench

```bash
pnpm build && pnpm --filter @cbr-maw/desktop build
pnpm smoke:desktop
```

前提：`.env` 已有真实模型密钥；本机有 Xvfb（无窗口环境下自动拉起），
且 `build/bin/cbr-kernel` 与当前契约版本一致（`pnpm verify:contracts` 不会检查二进制，
升级契约后需 `cargo build --release` 并更新 `build/bin/`）。

它会用生产构建启动 Electron，经 CDP 在渲染层直接调用 `window.cbrBridge`：
真实激活历史危机档案、跑 R0–R5、在 R0 阶段 SIGKILL utilityProcess、验证自动重启与
重新握手，再用同一 `threadId` 续跑并断言复用同一 `run_id`、未重跑 MI/MEMORY。
临时数据复制自 `data/demo`，报告写到 `.local-workspace/smoke/`。

只想验证 Electron / CDP / 桥 / 真实密钥链路而不跑模型时：

```bash
SMOKE_DRY=1 pnpm smoke:desktop
```

桌面端数据根可用 `CBR_DATA_HOME` 覆盖（默认 Electron `userData/cbr-maw-data`），
与 CLI 侧 `resolveDataHome` 语义一致。

提交前至少跑 `typecheck` 与 `check`。`knip` 只用于发现未使用导出，不作为阻断项。

## 目录速查

| 路径 | 职责 |
| --- | --- |
| `apps/web` | React 19 + Vite 前端，八个空间共用一套设计系统与命令表 |
| `apps/server` | Hono app 与 dev/debug HTTP 宿主（桌面交付由 `utilityProcess` 复用同一份 app，不监听端口） |
| `apps/desktop` | 极薄 Main、窄 preload、`utilityProcess` 业务中心、安全域 B 与安全存储 |
| `packages/core` | R0–R5 StateGraph、ACI、JEV、控制点、GEPA、权限门卫、数据管线 |
| `packages/contracts` | 契约类型与校验 |
| `packages/design-system` | 设计令牌与基础组件 |
| `packages/a2ui-catalog` / `a2ui-react` | A2UI 白名单目录与渲染器 |
| `services/kernel` | DuckDB、PIT 查询、确定性工具 |
| `services/collector` | 数据源台账、探测与抓取 |
| `configs` | 角色、数据源、Prompt |
| `tools` | 演示库、种子、契约校验脚本 |
