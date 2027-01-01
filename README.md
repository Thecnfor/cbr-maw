<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/logo-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./assets/logo-light.svg">
  <img alt="CBR-MAW Logo" src="./assets/logo-light.svg" width="360">
</picture>

<h3>跨境金融风险研判与学术实验工作台</h3>

<p>
  <strong>CBR-MAW · Cross-Border Risk Workstation</strong><br>
  一台可核验、可回放、可签字的跨境金融风险预警工作站
</p>

<p>
  <a href="./VERSION"><img src="https://img.shields.io/badge/version-1.1.0--alpha.4-09090B?style=flat-square" alt="Version 1.1.0-alpha.4"></a>
  <img src="https://img.shields.io/badge/stage-alpha-7C3AED?style=flat-square" alt="Alpha release">
  <a href="./package.json"><img src="https://img.shields.io/badge/TypeScript-7.x-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"></a>
  <a href="./services/kernel/Cargo.toml"><img src="https://img.shields.io/badge/Kernel-Rust%20%2B%20DuckDB-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust Kernel"></a>
  <a href="./services/collector/go.mod"><img src="https://img.shields.io/badge/Collector-Go%201.27-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go Collector"></a>
  <a href="./apps/desktop/package.json"><img src="https://img.shields.io/badge/Desktop-Electron%2045%20%2B%20React%2019-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron 45"></a>
  <a href="./biome.json"><img src="https://img.shields.io/badge/Lint-Biome-60A5FA?style=flat-square" alt="Biome"></a>
  <a href="./pnpm-workspace.yaml"><img src="https://img.shields.io/badge/pnpm-12.23.0-F69220?style=flat-square&logo=pnpm&logoColor=white" alt="pnpm"></a>
</p>

<p>
  <a href="#-工作区">工作区</a> ·
  <a href="#-界面预览">界面预览</a> ·
  <a href="#-系统架构">系统架构</a> ·
  <a href="#-快速开始">快速开始</a> ·
  <a href="#-项目结构">项目结构</a> ·
  <a href="#-常用命令">常用命令</a> ·
  <a href="#-文档索引">文档索引</a>
</p>

<br>

<img src="./docs/assets/screenshots/feat-research.png" alt="CBR-MAW 研究工作区，无历史会话" width="100%">

</div>

---

## ✨ 工作区

CBR-MAW 是跨境金融风险研判与学术实验工作台。它围绕三个问题组织工作：今天该关注什么、结论凭什么成立、结果能否复现。每项结论都能回到证据与数据时点，重要决策由人复核。当前版本以本地桌面数据面为主，[中心控制面架构](docs/architecture/cloud-control-plane.md) 定义共享数据、算力与多租户能力的渐进迁移。

### 态势：今天关注什么

- 查看跨境压力指数（CFSI）分位、未来 5/10/20 日进入高压区间的概率和六维压力结构。
- 待处理事项汇总采集异常、数据缺口、待复核结论与待审提案。
- 数据未接入时显示原因，不用默认值补齐。

### 研判：结论凭什么成立

- 监管、投资与融资三种视角分别分析，再经过证据共享、交叉核验、分歧识别、协调处置和交付核验。
- 事实、方向和偏好分歧分别保留；数值附确定性工具证据，可从结论追溯到来源。
- 决策卡呈现三方判断、证据与未解决分歧，支持人工复核、审计记录和简报、案卷、证据包导出。

### 研究：结果能否复现

- 策略验证展示预警表现、结果可信性和决策价值，并列出样本量、置信区间与显著性。
- 历史危机回放按研究时点隔离数据，支持 2018–2024 年五个危机档案。
- 论文实验保留协同、独立和单体方案的消融对照与复现信息。

### 八个工作空间

`AI 工作台`、`市场态势`、`研判工作台`、`研究实验`、`资料库`、`Brainstorm 群聊`、`诊断`、`设置`。AI 工作台会读取当前页面上下文；导航、查询和页面动作共用命令面板。需要写入或触发外部动作时，由用户确认。

### 桌面研究控制面

- 产品以 Electron 桌面应用交付，渲染层经 oRPC `MessagePort` 直连本地 `utilityProcess`，不监听本地业务 HTTP 端口。
- Agent loop 与 R0–R5 留在客户端；目标架构由中心数据面承载共享语料、Rust 计算、检索与 GPU 推理，Go 采集器分别支持客户端实时采集和中心定时采集，见 [中心控制面设计](docs/architecture/cloud-control-plane.md)。
- 桌面默认启用 `sandbox`、`contextIsolation`、权限拒绝和精确导航校验；账号、空间成员与产品权益接入 rak-auth。

---

## 🖥️ 界面预览

以下画面来自独立的全新本地配置，左侧会话列表为空；没有展示个人会话或历史对话。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-research.png" alt="研究工作区，空会话列表" width="100%">
      <br><sub><b>研究实验</b> · 策略验证、样本与结果可信性</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-investigation.png" alt="研判工作区，空会话列表" width="100%">
      <br><sub><b>研判工作台</b> · 监管、投资与融资视角的协同核验</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-situation.png" alt="态势" width="100%">
      <br><sub><b>市场态势</b> · 当前压力位置、预警窗口与待处理事项</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-library.png" alt="资料库" width="100%">
      <br><sub><b>资料库</b> · 数据来源、覆盖情况与资料检索</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-doctor.png" alt="诊断工作区，空会话列表" width="100%">
      <br><sub><b>诊断</b> · 本机进程与服务状态</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-settings.png" alt="设置工作区，空会话列表" width="100%">
      <br><sub><b>设置</b> · 模型连接与本机偏好</sub>
    </td>
  </tr>
</table>

<details>
<summary>展开查看深色模式</summary>
<br>
<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-investigation-dark.png" alt="研判深色模式" width="100%">
      <br><sub><b>研判 · 深色</b></sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-situation-dark.png" alt="态势深色模式" width="100%">
      <br><sub><b>态势 · 深色</b></sub>
    </td>
  </tr>
</table>
</details>

---

## 🏗️ 系统架构

```mermaid
flowchart LR
    subgraph DESKTOP["Electron 桌面应用"]
        R["Renderer<br/>八个工作空间"]
        M["Main<br/>窗口 · 系统能力 · 隔离浏览"]
        U["utilityProcess<br/>业务服务与编排"]
    end

    subgraph PACKAGES["TypeScript 核心与契约包"]
        C["packages/core<br/>领域服务 · 助手编排 · 权限校验"]
        K["packages/contracts<br/>数据与进程通信契约"]
        DS["packages/design-system<br/>界面组件与可核验内容块"]
    end

    subgraph SIDECAR["本地确定性 Sidecar（stdio NDJSON · JSON-RPC 2.0）"]
        RK["services/kernel (Rust)<br/>时间点查询与确定性计算"]
        GC["services/collector (Go)<br/>数据源探测、采集与清洗"]
    end

    R <-->|"oRPC MessagePort（直连，业务不经 Main）"| U
    M <-->|"oRPC MessagePort（密钥 / OSINT / 通知）"| U
    R --- DS
    U --> C
    C --- K
    C <-->|"stdio NDJSON"| RK
    C <-->|"stdio NDJSON"| GC
```

<details>
<summary>查看分层架构与研判流程图</summary>
<br>
<p align="center">
  <img src="./docs/assets/diagrams/arch_simple_4layer.png" alt="四层架构图" width="85%">
</p>
<p align="center">
  <img src="./docs/assets/diagrams/arch_r0_r5_flow.png" alt="独立分析、证据共享、交叉核验、分歧识别、协调处置与交付核验流程" width="85%">
</p>
</details>

---

## 🚀 快速开始

### 环境要求
- **Node.js** `>= 22` 与 **pnpm** `12.23.0`
- **Rust**（stable）— 编译 `services/kernel`，首次构建 DuckDB 需要 C/C++ 工具链
- **Go** `1.27` — 编译 `services/collector`

也可以从 GitHub Releases 下载 alpha 安装包；当前安装包未签名，系统可能显示来源确认提示。Windows 一键安装版、Linux AppImage、deb 与 pacman 支持应用内自动更新，其余安装形态在应用内检查到新版本后跳转 Release 下载。

### 1. 克隆与安装依赖

```bash
git clone https://github.com/Thecnfor/cbr-maw.git
cd cbr-maw
pnpm install
```

### 2. 配置环境变量

```bash
cp .env.example .env
# 编辑 .env，填入 DEEPSEEK_API_KEY 或 TYPESAFE_API_KEY
```

### 3. 编译 Sidecar 到 `build/bin/`

主控进程只读 `build/bin/`，不替你编译：

```bash
mkdir -p build/bin

# Rust 数值内核
(cd services/kernel && cargo build --release)
cp services/kernel/target/release/cbr-kernel build/bin/

# Go 采集引擎
(cd services/collector && go build -o ../../build/bin/cbr-collector ./cmd/collector)
```

Windows 下产物需要 `.exe` 后缀。

### 4. 启动桌面端

业务行情、历史危机与研究语料由服务端提供；本地不需要准备种子、演示库或危机档案。首次启动后可通过实时采集或主动导入向当前工作区写入真实数据。

```bash
# 单命令启动 Electron 桌面端开发（electron-vite 热更新 main / preload / utility / renderer）
pnpm dev

# 调试指定界面状态（只做内存临时覆写，不写坏本地偏好）
CBR_WELCOME=force CBR_WELCOME_STEP=model pnpm dev
CBR_WELCOME=skip CBR_SPACE=investigation CBR_DEVTOOLS=1 pnpm dev

# CLI 与 stdio MCP Server（桌面在线时自动经 UDS 连入，离线自动无头直连）
pnpm cbr env
pnpm cbr situation --as-of 2024-08-05
pnpm mcp
```

---

## 📁 项目结构

```text
CBR-MAW/
├── apps/
│   └── desktop/             # 唯一交付应用（electron-vite）
│       └── src/
│           ├── main/        # 极薄 Electron Main（窗口、safeStorage、OSINT 沙箱、oRPC 主机路由）
│           ├── preload/     # 窄桥接（仅暴露 MessagePort 握手与最小桌面能力）
│           ├── utility/     # utilityProcess 业务中心（oRPC 路由聚合，调用 packages/core）
│           └── renderer/    # React 19 + Tailwind v4 + ECharts 渲染层（8 个工作空间）
├── packages/
│   ├── contracts/           # Zod v4 契约唯一真源（按领域拆分，自动同步 contracts/generated/）
│   ├── core/                # 领域服务、助手编排、权限校验与数据管线
│   └── design-system/       # OKLCH 设计令牌、基础 UI（含 DataTable/VirtualList）与 OpenUI A2UI
├── services/
│   ├── kernel/              # Rust 量化内核（cbr-kernel：DuckDB + LanceDB + PIT + CFSI + eval.*）
│   └── collector/           # Go 采集器（数据源探测、采集与清洗）
├── configs/                 # 角色权限（roles.json）、数据源台账与 Prompt Registry
├── contracts/               # 导出的 JSON-RPC 2.0 Schema 与示例真源
├── data/                    # 本地模型缓存与遗留文件（不入库；业务数据由服务端提供）
├── tools/                   # 契约同步/校验、架构门禁、冒烟测试与离线 GEPA 优化脚本
├── CONTEXT.md               # 全仓领域词典与模块边界总览
└── docs/                    # ADR、架构设计、指南、配图；内部归档仅保留本地
```

---

## 🛠️ 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm dev` | 单命令启动 Electron 桌面端开发环境（`electron-vite dev`） |
| `pnpm dev:desktop` | `pnpm dev` 的等价别名 |
| `pnpm build` | 按拓扑顺序构建 `packages/*` 与 `apps/desktop`（`main / preload / utility / renderer`） |
| `pnpm build:desktop` | 构建桌面端产物并预取随包离线模型 |
| `pnpm package:desktop:linux` | 打包 Linux 安装包（AppImage / deb / pacman） |
| `pnpm package:desktop:win` | 构建桌面端与离线模型，并打包 Windows 一键安装器、可选目录安装器和 portable 程序 |
| `pnpm models:prefetch` | 下载并校验随包离线语义模型；已有文件通过 SHA256 校验时跳过 |
| `pnpm --filter @cbr-maw/desktop package:mac` | 打包 macOS dmg |
| `pnpm test` | 运行全仓 Vitest 与治理脚本测试 |
| `pnpm version:sync` | 从根 `VERSION` 同步各包、锁文件与 README 版本徽章 |
| `pnpm version:check` | 校验产品版本是否一致 |
| `pnpm pr:policy` | 校验 PR 标题、目标分支、issue 关联、回归证据与 agent 认领状态 |
| `pnpm typecheck` | 运行全仓 TypeScript 类型检查 |
| `pnpm check` | 运行 Biome 代码规范与格式化检查 |
| `pnpm knip` | 检查未使用的依赖、文件与导出 |
| `pnpm arch:check` | 架构门禁（单文件 ≤ 600 行、禁止业务页直调 `localStorage` 与原始 `fetch` 等） |
| `pnpm contracts:sync` | 从 `packages/contracts` 同步导出 JSON Schema 到 `contracts/generated/` |
| `pnpm verify:contracts` | 校验 `contracts/` Schema、导出物与示例一致性 |
| `pnpm prompts:lint` | 校验 Prompt Registry 结构、片段引用与变量一致性 |
| `pnpm prompts:test` | Prompt 渲染、变量残留与禁用表述断言；`--check` 可比对本地快照 |
| `pnpm smoke:desktop` | 真 Electron 桌面端 oRPC `MessagePort` 端到端烟测（`SMOKE_DRY=1` 只验链路） |
| `pnpm smoke:gateway` | 内网网关 Function Calling 四用例闭环冒烟 |
| `pnpm smoke:aci` | ACI 动词、tool_search、门卫、污点传播与信封落盘冒烟 |
| `pnpm eval:gates` | 扫描决策卡 traces，执行 PIT/数值/证据绑定/越权四项硬门槛 |
| `pnpm eval:gepa` | 离线运行 `@ax-llm/ax` GEPA Prompt/Skill 优化（产出待审提案） |

---

## 📚 文档索引

- **完整文档导航**：[`docs/INDEX.md`](docs/INDEX.md)
- **代理硬约束与技术栈台账**：[`AGENTS.md`](AGENTS.md)
- **Issue、分支、PR 与代理协作规范**：[`CONTRIBUTING.md`](CONTRIBUTING.md)
- **全仓领域词典**：[`CONTEXT.md`](CONTEXT.md)
- **架构决策记录（ADR）**：[`docs/adr/`](docs/adr)
- **架构与产品终稿设计**：[`docs/architecture/final-design.md`](docs/architecture/final-design.md)
- **态势 / 研判 / 研究产品设计**：[`docs/architecture/core-spaces-product-design.md`](docs/architecture/core-spaces-product-design.md)
- **编排与桌面进程设计**：[`docs/architecture/harness-redesign.md`](docs/architecture/harness-redesign.md)
- **数据与推演设计**：[`docs/architecture/domain-data-and-cot-design.md`](docs/architecture/domain-data-and-cot-design.md)
- **前端设计系统规范**：[`docs/architecture/frontend-design-system.md`](docs/architecture/frontend-design-system.md)
- **界面文案规范**：[`docs/architecture/copy-style.md`](docs/architecture/copy-style.md)
- **开发指南**：[`docs/guides/development.md`](docs/guides/development.md)
- **发布指南**：[`docs/guides/release.md`](docs/guides/release.md)
- **发布验收规范**：[`docs/guides/release-acceptance-spec.md`](docs/guides/release-acceptance-spec.md)
- **排障**：[`docs/guides/troubleshooting.md`](docs/guides/troubleshooting.md)
- **Rust 内核文档**：[`services/kernel/README.md`](services/kernel/README.md)
- **Go 采集器文档**：[`services/collector/README.md`](services/collector/README.md)
- **契约总纲**：[`contracts/README.md`](contracts/README.md)
- **Prompt 模板说明**：[`configs/prompts/README.md`](configs/prompts/README.md)
- **环境变量模板**：[`.env.example`](.env.example)

---

<div align="center">
  <sub>Built with precision for Cross-Border Financial Risk Research · <a href="#top">返回顶部 ↑</a></sub>
</div>
