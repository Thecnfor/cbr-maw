# 开发指南

## 环境

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | 22 及以上 | 桌面端、核心包与脚本构建 |
| pnpm | 12.23.0（仓库已锁定） | 工作区依赖与脚本 |
| Rust | stable | 编译 `services/kernel` |
| Go | 1.27 | 编译 `services/collector` |

Rust 第一次编译 DuckDB 需要本地 C/C++ 工具链（Linux 上的 `clang`/`gcc`，macOS 的 Xcode Command Line Tools）。这一步会持续几分钟，之后增量编译很快。

## 安装与配置

```bash
pnpm install
cp .env.example .env
```

`.env` 与系统环境变量统一由 [packages/contracts/src/env.ts](../../packages/contracts/src/env.ts) 声明，并在 `@cbr-maw/core` 中经 `getCbrEnv()` 解析；密钥字段经 Main 的 `safeStorage` 代理注入，业务代码禁止裸读 `process.env`。至少填一个模型密钥（`DEEPSEEK_API_KEY` 或 `TYPESAFE_API_KEY`）才能跑通研判；可用 `pnpm cbr env` 检查所有已生效环境变量与脱敏状态。

统一登录使用 Hydra 授权码 + PKCE，桌面只保存 Hydra 刷新令牌与短时 CBR 业务凭证，不保存账号密码。`CBR_AUTH_ISSUER_URL` 为 Hydra issuer，`CBR_AUTH_BASE_URL` 为 rak-auth 根地址，`CBR_AUTH_CLIENT_ID` 默认 `cbr-desktop`，`CBR_AUTH_REDIRECT_URI` 默认 `cbr-maw://auth/callback`。授权请求携带 `audience=cbr-api`；兑换接口按当前空间成员角色签发 `cbr:read cbr:write cbr:execute`，空间所有者与管理员额外获得 `cbr:admin`。本地联调需要 Hydra 与 rak-auth 可达，并在 rak-auth 登记同名 public client 和回调地址。

常用开发期覆写（全部只在内存临时生效，不写坏持久化 store）：

- `CBR_WELCOME=force CBR_WELCOME_STEP=model pnpm dev`：直接强制打开欢迎页并跳到模型接入步；
- `CBR_WELCOME=skip CBR_SPACE=investigation pnpm dev`：跳过欢迎页直达协同研判空间；
- `CBR_PROFILE=demo pnpm dev`：隔离使用演示配置与目录（`~/.cbr/profiles/demo`）；
- `CBR_DEVTOOLS=1 pnpm dev`：启动自动分离打开 DevTools；
- `pnpm mcp`：以 stdio 模式启动 `@modelcontextprotocol/sdk` MCP Server（桌面开着时经 `~/.cbr/cbr.sock` UDS 联动当前界面，桌面未开时直连无头 `CoreRuntime`）。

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

Windows 上两个产物都要带 `.exe` 后缀，主控进程按 `process.platform` 拼接文件名。`pnpm package:desktop:win` 负责 TypeScript、离线模型和 Electron 安装包；执行前仍需先完成上述两个 sidecar 的 release 构建，否则打包资源会缺少内核。

`pnpm models:prefetch` 会下载并校验离线语义模型。发布安装包通过 `build:desktop` 自动执行该步骤；模型文件不入库。

## 数据来源

业务行情、历史危机、研究语料与知识库由服务端提供，本地不需要准备种子、演示 DuckDB 或危机档案。当前服务端数据接口尚未接入；实时采集、用户主动导入和已有工作区数据仍可使用，缺失数据的功能显式显示未接入，不生成样例值。

本地 `data/` 只保存模型缓存或遗留文件，不是开发、测试或发布的前置条件。

## 启动

> **纯桌面交付形态**：CBR-MAW 只有 Electron 桌面端，不监听本地 HTTP 端口，由 `electron-vite` 单命令统一驱动 `main / preload / utility / renderer`。

```bash
pnpm dev
```

`pnpm dev`（与 `pnpm dev:desktop` 等价）启动 `electron-vite dev`：

- 渲染层享受 Vite HMR 热更新，Electron 窗口自动拉起；
- Renderer 经 preload 暴露的端口与 `utilityProcess` 建立 **oRPC `MessagePort`** 直连，业务数据不经过 Main；
- Main 仅负责窗口、菜单、`safeStorage` 密钥代理、系统通知与安全域 B（`persist:osint`）OSINT 沙箱，与 `utilityProcess` 之间同样走 oRPC `MessagePort`。

**握手与重启**：preload 加载后主动发 `cbr:bridge:request`；Main 每次新建一条 `MessageChannelMain`，把一端交给当前渲染帧、另一端交给 `utilityProcess`。reload 与 utility 崩溃重启都会重新握手；utility 退出后 Main 按退避策略自动重启并补发新端口，界面顶部显示「业务中心重启中」。无桥时显式失败 `E_BRIDGE_NOT_READY`。

生产构建产物位于 `apps/desktop/out/`：`out/main/index.mjs`（极薄 Main）、`out/main/utility.mjs`（唯一业务中心）、`out/preload/index.cjs`（窄桥接）、`out/renderer/`（渲染层静态资源，经 `cbr-app://local/` 提供）。

Wayland 会话下 Electron 45 会因 Vulkan 不可用崩溃，`apps/desktop/scripts/dev.mjs` 已自动切到 XWayland（`--ozone-platform=x11`）。

## 校验

```bash
pnpm typecheck        # 全仓 TypeScript
pnpm check            # Biome 规范与格式
pnpm knip             # 未使用依赖、文件与导出检查
pnpm arch:check       # 架构门禁（单文件 ≤ 600 行、禁用规则）
pnpm test             # Vitest 单元测试
pnpm contracts:sync   # 从 packages/contracts 同步导出 JSON Schema
pnpm verify:contracts # contracts/ 的 Schema 与示例一致性
pnpm prompts:lint     # Prompt Registry 结构、片段引用与变量一致性
pnpm prompts:test     # Prompt 渲染、变量残留与禁用表述断言；--check 比对本地快照
pnpm version:check    # 根 VERSION、各包版本、锁文件与 README 徽章一致
pnpm pr:policy        # 按环境变量校验当前 PR 标题、分支、issue 与 agent 证据
pnpm smoke:aci        # ACI 动词、门卫、污点传播与信封落盘冒烟
pnpm eval:gates       # 决策卡四项硬门槛（PIT/数值/证据绑定/越权）
```

### 真 Electron 端到端冒烟

```bash
pnpm build
pnpm smoke:desktop
```

前提：`.env` 已有真实模型密钥；本机有 Xvfb（无窗口环境下自动拉起），且 `build/bin/cbr-kernel` 与当前契约版本一致（升级契约后需重编 `cargo build --release` 并复制到 `build/bin/`）。

只验证 Electron / CDP / oRPC `MessagePort` / 真实密钥链路而不跑模型时：

```bash
SMOKE_DRY=1 pnpm smoke:desktop
```

桌面端数据根可用 `CBR_DATA_HOME` 覆盖（默认 Electron `userData/cbr-maw-data`），与 CLI 侧 `resolveDataHome` 语义一致。

提交前至少跑 `pnpm typecheck && pnpm check && pnpm arch:check`。分支命名、PR 粒度、issue 认领和 agent 边界见 [贡献指南](../../CONTRIBUTING.md)。

## 目录速查

| 路径 | 职责 |
| --- | --- |
| `apps/desktop/src/main` | 极薄 Electron Main、安全域 B 与 oRPC 主机路由 |
| `apps/desktop/src/preload` | 窄桥接（仅 `MessagePort` 握手与最小桌面能力） |
| `apps/desktop/src/utility` | `utilityProcess` 业务中心与 oRPC 路由聚合 |
| `apps/desktop/src/renderer` | React 19 + Tailwind v4 渲染层，八个工作空间共用设计系统与命令表 |
| `packages/core` | R0–R5 StateGraph、ACI、JEV、控制点、GEPA、权限门卫、领域服务与数据管线 |
| `packages/contracts` | Zod v4 契约唯一真源（同步导出 `contracts/generated/`） |
| `packages/design-system` | OKLCH 设计令牌、基础 UI（含 `DataTable`/`VirtualList`）与 OpenUI A2UI（`src/a2ui`） |
| `services/kernel` | Rust 数值内核（DuckDB、LanceDB、PIT 查询、确定性工具与 `eval.*`） |
| `services/collector` | Go 采集引擎（35 源台账、五态探测与 Inbox 清洗） |
| `configs` | 角色权限、数据源台账与 Prompt Registry |
| `tools` | 契约同步/校验、架构门禁、冒烟测试与离线 GEPA 脚本 |
