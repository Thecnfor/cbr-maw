<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/logo-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="./assets/logo-light.svg">
  <img alt="CBR-MAW Logo" src="./assets/logo-light.svg" width="360">
</picture>

<h3>跨境金融风险多模态多智能体协同预警系统</h3>

<p>
  <strong>Cross-Border Financial Risk Multi-Modal Multi-Agent Early Warning System (<code>X-AlertAgent</code>)</strong><br>
  确定性数值内核、时点防未来（PIT）数据治理与三主体博弈推演的本地风险研判工作台
</p>

<p>
  <a href="./VERSION"><img src="https://img.shields.io/badge/version-1.0.0-09090B?style=flat-square" alt="Version 1.0.0"></a>
  <a href="./package.json"><img src="https://img.shields.io/badge/TypeScript-7.x-3178C6?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript"></a>
  <a href="./services/kernel/Cargo.toml"><img src="https://img.shields.io/badge/Kernel-Rust%20%2B%20DuckDB-DEA584?style=flat-square&logo=rust&logoColor=black" alt="Rust Kernel"></a>
  <a href="./services/collector/go.mod"><img src="https://img.shields.io/badge/Collector-Go%201.27-00ADD8?style=flat-square&logo=go&logoColor=white" alt="Go Collector"></a>
  <a href="./apps/web/package.json"><img src="https://img.shields.io/badge/Web-React%2019%20%2B%20Tailwind%20v4-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19"></a>
  <a href="./apps/desktop/package.json"><img src="https://img.shields.io/badge/Desktop-Electron%2045-47848F?style=flat-square&logo=electron&logoColor=white" alt="Electron"></a>
  <a href="./biome.json"><img src="https://img.shields.io/badge/Lint-Biome-60A5FA?style=flat-square" alt="Biome"></a>
  <a href="./pnpm-workspace.yaml"><img src="https://img.shields.io/badge/pnpm-12.23.0-F69220?style=flat-square&logo=pnpm&logoColor=white" alt="pnpm"></a>
</p>

<p>
  <a href="#-核心特性">核心特性</a> ·
  <a href="#-界面预览">界面预览</a> ·
  <a href="#-系统架构">系统架构</a> ·
  <a href="#-快速开始">快速开始</a> ·
  <a href="#-项目结构">项目结构</a> ·
  <a href="#-常用命令">常用命令</a> ·
  <a href="#-文档索引">文档索引</a>
</p>

<br>

<img src="./docs/assets/screenshots/feat-ai.png" alt="CBR-MAW AI 工作台" width="100%">

</div>

---

## ✨ 核心特性

### 1. 三主体多智能体协同推演（R0–R5）
- **三方视角博弈**：内置 [`regulator`](configs/prompts/fragments/role/regulator.md)（监管：`In / Watch / Out`）、[`institution`](configs/prompts/fragments/role/financing.md)（机构：`Discount / Hedge / Equilibrium`）、[`investor`](configs/prompts/fragments/role/investor.md)（投资者：`Buy / Hold / Sell`）三大主体与 [`cross_validation`](configs/prompts/fragments/task/cross_validation.md) 交叉验证器。
- **可审计的六阶段**：独立分析 → 证据共享 → 交叉验证 → 分歧识别 → 协调处理 → 交付核验，由纯确定性 **LangGraph `StateGraph`** 串联（`mi → memory → r0 → r1 → r2 → r3 → r4 → r5`）。每一步的输入、引用与工具调用都留痕，状态在图节点间显式流转。
- **FR-11 行动映射损失**：R4 事实与方向裁决触发受影响主体重新评估离散行动，保留偏好分歧；分主体核算真实行动损失 $L_{\text{action}}$ 与协同治理成本 $\mu \cdot C$，并保留传统信号级损失对照。
- **确定性置信度约束**：没有定量工具支撑时自动封顶置信度（FR-05），纯文本推断拿不到高置信。

### 2. 本地确定性进程架构
- **TypeScript 编排与契约层**（[`packages/core`](packages/core) · [`packages/contracts`](packages/contracts)）：多智能体状态机（R0–R5 为 LangGraph `StateGraph`）、权限门卫、数据管线与 JSON-RPC 2.0 契约校验。
- **Rust 数值内核**（[`services/kernel`](services/kernel)）：静态链接 DuckDB（bundled）与嵌入式 LanceDB，负责 PIT 防未来查询、CFSI 压力指数、特征工程与黄金哈希校验。缺失数据显式报错，不填 0 也不填均值。
- **Go 采集引擎**（[`services/collector`](services/collector)）：管理 35 源台账、五态健康探测、串行限流抓取与 Inbox 规范化清洗，通过 `stdio NDJSON` 与主控进程通信。
- **桌面端再分层**：Main 极薄（窗口 / 菜单 / `safeStorage` / 通知 / 安全域 B 生命周期），业务与编排统一跑在 `utilityProcess`；两者与渲染层用 `MessagePort` 直连，业务数据不经过 Main。

### 3. 八个工作空间与严格 A2UI
- **导航即路由**：`AI 工作台`、`态势`、`研判`、`研究`、`资料库`、`群聊`、`诊断`、`设置`。路径是唯一真源，刷新与深链接回到同一视图。
- **AI 工作台**：会话、记忆与页面感知建议统一在顶部入口，侧栏不重复出现同一功能。支持流式回复、会话沉淀与自动归档。
- **桌面是唯一交付形态**：业务与编排跑在 Electron `utilityProcess`（唯一业务中心），渲染层经 `MessagePort` 直连、业务数据不经过极薄的 Main（Main 只做窗口、`safeStorage` 密钥代理、utility 守护与系统通知），页面走 `cbr-app://local/`，不占用本地端口。[`apps/server`](apps/server) 的 HTTP/SSE 监听仅作为本地开发与接口调试宿主，生产打包不包含。
- **设计系统与协议门卫**：基于 [`packages/design-system`](packages/design-system)（React 19 + Tailwind CSS v4 原生 OKLCH 灰阶，明暗双套 WCAG 2.2 AA），由 [`packages/a2ui-catalog`](packages/a2ui-catalog) 与 [`packages/a2ui-react`](packages/a2ui-react) 校验生成式界面组件，越权组件不渲染。

### 4. Agent Harness v2：研究单元 · ACI · 双轨编排
设计见 [harness-redesign.md](docs/architecture/harness-redesign.md)，评审修订见 [fix.md](docs/architecture/fix.md)。

- **会话即研究单元**：会话携带 `scope / as_of / pit_strict / workspace / thread`，前端状态按 `session_id` 隔离（`case` / `run` store 采用「活动切片 + 按会话键快照」，切换会话换入对应切片并持久化）；态势全局唯一只读，会话细化必须带 `derived_from`。
- **ACI 工具协议**：10 类资源 URI（`series/ev/kb/mem/wiki/bb/ws/web/view/run`）+ **7 个常驻动词**（`find / read / fetch / note / cite / propose / ask_human`）+ `tool_search` 按需激活 9 个确定性工具。没有泛化 `compute` 包装层，领域工具保留原生 JSON Schema 约束。
- **统一返回信封**：单条工具返回硬限 ≤ 1.5k tokens，超限结果落盘为 `ws://artifacts/<id>` 句柄；报错带 `hint` 与 `suggestions`（序列模糊匹配），模型可自纠错。
- **双轨编排**：探索轨道用 Vercel AI SDK v7 `ToolLoopAgent`，其运行时循环接入 JEV 控制点（探索停止、HITL 升级、OSINT 相关性过滤、动态 UI 模板路由，缺省走保守确定性分支）；论文 R0–R5 为纯确定性 **LangGraph `StateGraph`**（拓扑 `mi → memory → r0 → r1 → r2 → r3 → r4 → r5`，零黑盒 Prompt），写 `harness_fingerprint`。线程持久化用按 `thread_id` 分片的极薄 JSONL（同线程串行写、崩溃半行自愈、只存句柄）。
- **JEV 决策层**：`DecisionPort` 适配 `Experimental_DecisionModelV4`，裁判不可用/超时统一回退 `undecided`（不再自动判 `confirmed`）；claim 置信度由语义核验 + 工具证据确定性推导，不采信 LLM 自评；R3 冲突分类在注入 `DecisionPort` 时由 JEV 精细化 `fact/directional/preference`，不可用回退确定性规则。
- **双模式 PIT**：`as_of` / `pit_strict` 只由 Harness 注入；`pit_strict` 下 `max_source_as_of > as_of` 一律拒绝。内核 `kb.search` / `tools.invoke` 缺 `as_of` 直接报 `E_INVALID_PARAMS`，消灭缺省兜底。
- **统一召回**：`knowledge.recall` 强制按角色 `info_permissions` 做域过滤（序列按 `series_id` 域前缀、记忆/知识按 `domain` 标签），UI 与 ACI `find` 共用同一条路径。
- **本地待审收件箱**：跨会话沉淀（L2 Wiki / Skill / 黑板）走「提交 → PIT 硬校验 → JEV 预分拣 → 人工批量审批/驳回/回滚」；低置信度一律 `need_human`，绝不自动晋升。
- **污点传播**：上下文读过不可信外部内容后，向非白名单域 `fetch` 或提交 `propose` 自动升级为人工确认，防止间接提示词注入外泄。
- **Prompt 即数据**：`configs/prompts/registry.yaml` 声明 11 个 prompt，按 `base → domain → role → task → output` 固定序组合；缺变量直接失败，`pnpm prompts:lint` / `prompts:test` 做门禁。
- **网关兼容**：内网网关原生 `tool_calls` 已实测可用（含 Turn2 回传闭环）；DSML 解析中间件默认关闭，`CBR_DSML_MIDDLEWARE=1` 启用。
- **多蜂群黑板并发调度**：`collab/swarm.ts` 用 `p-limit` 限制在飞任务数；无论完成先后，提案都按 `task.id` 确定性合并提交；冲突并列保留、重复去重、`max_source_as_of <= as_of` 硬校验，单任务失败只进 `errors` 不拖垮整批。
- **半透膜 Brainstorm 群聊页**：独立 `/brainstorm` 空间，读共享、写沙箱；发言恒为 `hypothesis`，绑定证据后「提为提案」进收件箱人审，绝不自动晋升。
- **全空间 ViewContext**：`AppShell` 对所有空间登记基线结构化视图（`resources / selection / visible_range`），`composeViewContext` 与 `lib/commands.ts` 共享同一张命令表；`store/pageContext.test.ts` 作为覆盖门禁，任一空间缺上下文或动作为空即失败。
- **GEPA 离线优化闭环**：`evaluation/gepa.ts` 接 `@ax-llm/ax` 的 `AxGEPA` 演化 Prompt/Skill 候选补丁；确定性 metric + 硬门槛全过 + 软指标不回退 + 收件箱人审后才可合并，只产提案、不直接改配置。
- **OSINT 抓取执行**：桌面安全域 B 的 `BrowserWindow` 由 Main 创建（`offscreen` 无头渲染 + DOM 提取 + CDP `Network` 捕获 XHR JSON）；撞登录墙返回 `need_login` 并弹同分区隔离登录窗；抓到的正文经脱敏并夹入 `<untrusted_extract>` 边界后才进上下文。

### 5. 数据三条路径统一落库
- **种子、采集、上传**都经过同一条 `DataPipeline`，最终写入 PIT 存储；返回值是真实行数，不是「已提交」。
- 内核派生序列（`term_spread`、`cgb_index` 等）由内核重算，外部提交会被拒绝，避免口径漂移。
- 采集侧对不可达或无备源的序列标记 `stale` / `notApplicable` 并写明原因，不伪造数据。

### 6. 五大历史危机档案与论文实验
- 开局即载入五大真实历史危机档案：**2024 日元套息逆转**、**2022 美联储加息**、**2020 疫情冲击**、**2019 汇率破 7**、**2018 贸易摩擦**。
- 内置消融实验、回测对比与可复现基准流水线（[`tools/build_campaigns.mjs`](tools/build_campaigns.mjs)、[`tools/build_demo_db.mjs`](tools/build_demo_db.mjs)）。
- 新手引导与教程演示库随包分发，首次进入即可跑通全部工具。
- 首次启动向导分为欢迎、主题与涨跌配色、模型接入、进入方式四步；偏好保存在本地，也可从设置重新打开向导。

### 7. 桌面端安全基线
- **双安全域物理隔离**：安全域 A（`cbr-app://local`）承载界面；安全域 B（Chromium `persist:osint`）承载 OSINT 抓取，零 preload、无内部 IPC、永不接触密钥。
- `sandbox` 与 `contextIsolation` 常开，`nodeIntegration` 关闭；权限请求一律拒绝。
- 密钥经 Electron `safeStorage` 加密后落盘；utilityProcess 经密钥通道代理读写，渲染进程拿不到明文。
- 业务数据流不经过 Main：Main 只做窗口 / 菜单 / `safeStorage` / 通知 / 安全域 B 生命周期，Renderer 与 utilityProcess 经 `MessagePort` 直连。
- 导航按 URL 源精确比对，`window.open` 只放行 https 外链并交给系统浏览器；生产态注入 CSP，禁止内联脚本。

---

## 🖥️ 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-ai.png" alt="AI 工作台" width="100%">
      <br><sub><b>AI 工作台</b> · 会话、记忆与页面感知建议</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-investigation.png" alt="研判工作台" width="100%">
      <br><sub><b>研判</b> · 三栏协同链、A2UI 卡片与 R5 决策抽屉</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-situation.png" alt="态势" width="100%">
      <br><sub><b>态势</b> · 跨境压力指数（CFSI）与多维风险热力图</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-library.png" alt="资料库" width="100%">
      <br><sub><b>资料库</b> · 35 源台账健康探测、知识库索引与文档检索</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-experiments.png" alt="研究" width="100%">
      <br><sub><b>研究</b> · 多智能体与单智能体消融对照、回测指标</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-doctor.png" alt="诊断" width="100%">
      <br><sub><b>诊断</b> · 进程、数据与模型连通性检查</sub>
    </td>
  </tr>
</table>

<details>
<summary>展开查看设置页与深色模式</summary>
<br>
<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-settings.png" alt="设置" width="100%">
      <br><sub><b>设置</b> · 密钥管理、模型路由与采集策略</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-investigation-dark.png" alt="研判深色模式" width="100%">
      <br><sub><b>研判 · 深色</b> · 同一套令牌的暗色映射</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/feat-situation-dark.png" alt="态势深色模式" width="100%">
      <br><sub><b>态势 · 深色</b> · 图表与状态色在暗底下的对比度</sub>
    </td>
    <td width="50%" align="center"></td>
  </tr>
</table>
</details>

---

## 🏗️ 系统架构

```mermaid
flowchart LR
    subgraph UI["桌面交付（Renderer + Electron 壳）"]
        W["apps/web<br/>React 19 + Vite + ECharts<br/>（桌面渲染层）"]
        D["apps/desktop<br/>Electron 45 · Main 极薄 + utilityProcess"]
    end

    subgraph ORCH["TypeScript 编排与契约层"]
        S["apps/server<br/>Hono app · dev/debug HTTP 宿主"]
        C["packages/core<br/>R0–R5 StateGraph · ACI · JEV · GEPA · 权限门卫"]
        K["packages/contracts<br/>JSON Schema 契约真源"]
    end

    subgraph SIDECAR["本地确定性 Sidecar（stdio NDJSON · JSON-RPC 2.0）"]
        RK["services/kernel (Rust)<br/>DuckDB + LanceDB + PIT + CFSI"]
        GC["services/collector (Go)<br/>35 源台账 + 五态探测 + Inbox 清洗"]
    end

    W -.->|"仅开发态 HTTP / SSE :3847"| S
    D -->|"Main 守护 → utilityProcess · MessagePort 直连（业务不经 Main）"| C
    S <--> C
    C --- K
    C <-->|"stdio NDJSON"| RK
    C <-->|"stdio NDJSON"| GC
```

<details>
<summary>查看四层架构与 R0–R5 推演流程详解图</summary>
<br>
<p align="center">
  <img src="./docs/assets/diagrams/arch_simple_4layer.png" alt="四层架构图" width="85%">
</p>
<p align="center">
  <img src="./docs/assets/diagrams/arch_r0_r5_flow.png" alt="R0–R5 协同推演流程" width="85%">
</p>
</details>

---

## 🚀 快速开始

### 环境要求
- **Node.js** `>= 22` 与 **pnpm** `12.23.0`
- **Rust**（stable）— 编译 `services/kernel`，首次构建 DuckDB 需要 C/C++ 工具链
- **Go** `1.27` — 编译 `services/collector`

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

### 4. 构建演示数据并启动

```bash
# 生成演示 DuckDB 工作区（data/demo/ 不入库）
pnpm build:demo

# 开发调试：并行启动 apps/server（dev-only 3847）与 apps/web（5173）
pnpm dev

# 桌面交付形态：另开终端，先保持 pnpm dev 运行
pnpm dev:desktop
```

---

## 📁 项目结构

```text
CBR-MAW/
├── apps/
│   ├── web/                 # React 19 + Vite + Tailwind v4 前端工作台
│   ├── server/              # Hono app 与 dev/debug HTTP 宿主（非交付形态）
│   └── desktop/             # Electron Main + preload + utilityProcess 业务中心 + 安全存储
├── packages/
│   ├── core/                # R0–R5 StateGraph、ACI、JEV、GEPA、权限门卫与数据管线
│   ├── contracts/           # TypeScript 契约类型与校验器
│   ├── a2ui-catalog/        # A2UI 白名单组件目录
│   ├── a2ui-react/          # A2UI React 渲染器与门卫路由
│   └── design-system/       # OKLCH 设计令牌与基础 UI 组件库
├── services/
│   ├── kernel/              # Rust 数值内核（DuckDB + LanceDB + PIT）
│   └── collector/           # Go 采集引擎（35 源台账 + 五态探测）
├── configs/                 # 角色配置、数据源台账与 R0–R5 Prompt 模板
├── contracts/               # JSON-RPC 2.0 Schema 与示例真源
├── data/                    # 历史档案、知识库与演示种子
├── tools/                   # 契约校验、演示库构建与实验脚本
└── docs/                    # 架构、指南、配图与归档
```

---

## 🛠️ 常用命令

| 命令 | 说明 |
|---|---|
| `pnpm dev` | 开发调试：并行启动 `apps/server`（dev-only）与 `apps/web` |
| `pnpm dev:server` | 只启动 dev/debug HTTP 宿主（`127.0.0.1:3847`） |
| `pnpm dev:web` | 只启动前端（`localhost:5173`） |
| `pnpm dev:desktop` | 启动 Electron 桌面端开发环境 |
| `pnpm build` | 按拓扑顺序构建所有 `packages/*` 与 `apps/*` |
| `pnpm build:desktop` | 构建桌面端产物并打包演示数据库 |
| `pnpm package:desktop:linux` | 打包 Linux 安装包（AppImage / deb / pacman） |
| `pnpm --filter @cbr-maw/desktop package:win` | 打包 Windows 安装包 |
| `pnpm --filter @cbr-maw/desktop package:mac` | 打包 macOS dmg |
| `pnpm test` | 运行全仓 Vitest 单元测试 |
| `pnpm smoke:desktop` | 真 Electron + 真实 key 的桌面桥端到端烟测/bench（`SMOKE_DRY=1` 只验链路） |
| `pnpm typecheck` | 运行全仓 TypeScript 类型检查 |
| `pnpm check` | 运行 Biome 代码规范与格式化检查 |
| `pnpm verify:contracts` | 校验 `contracts/` Schema 与示例一致性 |
| `pnpm prompts:lint` | 校验 Prompt Registry 结构、片段引用与变量一致性 |
| `pnpm prompts:test` | Prompt 渲染快照与禁用表述断言 |
| `pnpm smoke:gateway` | 内网网关 Function Calling 四用例闭环冒烟 |
| `pnpm smoke:aci` | ACI 动词、tool_search、门卫、污点传播与信封落盘冒烟 |
| `pnpm eval:gates` | 扫描决策卡 traces，执行 PIT/数值/证据绑定/越权四项硬门槛 |
| `pnpm build:demo` | 构建演示用 DuckDB 数据工作区 |
| `pnpm seed:workspace` | 初始化本地工作区种子数据 |

---

## 📚 文档索引

- **完整文档导航**：[`docs/INDEX.md`](docs/INDEX.md)
- **架构与产品终稿设计**：[`docs/architecture/final-design.md`](docs/architecture/final-design.md)
- **Agent Harness 重构设计**：[`docs/architecture/harness-redesign.md`](docs/architecture/harness-redesign.md)
- **Harness 评审修订（6 个架构暗坑）**：[`docs/architecture/fix.md`](docs/architecture/fix.md)
- **前端设计系统规范**：[`docs/architecture/frontend-design-system.md`](docs/architecture/frontend-design-system.md)
- **开发指南**：[`docs/guides/development.md`](docs/guides/development.md)
- **发布指南**：[`docs/guides/release.md`](docs/guides/release.md)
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
