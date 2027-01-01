# 变更记录

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化。

## [1.1.0-alpha.4] - 2027-01-01

### 新增

- **桌面统一登录**：接入 Hydra 授权码 + PKCE 登录，兑换最小 `cbr:*` scope 的 CBR 业务凭证；主进程独占令牌，设置页支持登录、退出与空间切换，回调走 `cbr-maw://auth/callback`。
- **形式化验证门禁**：新增 `formal/`（6 份 Quint 规范、4 份 TLA+ 规范、真实轨迹对账与 Apalache 验证），CI 增加 `formal` job；`pnpm formal:check` / `pnpm formal:verify` / `pnpm formal:trace` 可本地复跑。
- **文档归档**：归档论文、基准产物、旧版 Flutter/Python 文档、旧配置与 `tools/bench`，补充数据边界与架构说明。

### 修复

- **形式化缺陷 F1–F12**：HITL `request_recheck` 空转；同轮/`web_fetch`/`web_search`/`read(web)` 污点传播缺口；未知角色 recall 与 `read(series)` 域隔离 fail-open；`pit_strict` 缺失时点放行；调度并发触发突破日上限与预算；5pp 阈值浮点误差；等待人工确认时 abort 不释放导致 run 重叠；前端 running 重发吞草稿；investigation 回填无 epoch 守卫覆盖新 run；等待确认期间连接静默活性卡死；investigation 残留 `pendingAction`；ThreadStore 写锁表泄漏。
- **SurrealDB 3 Wiki 持久化**：`surrealdb` / `surrealdb-core` 对齐 3.3.5，适配 `SurrealValue` 映射并显式释放 datastore 锁，补齐节点/边/PIT/drop-reopen 持久化回归测试。
- **欢迎向导**：重新完成欢迎向导后正确启动态势指引。
- **发布流水线**：修复 `gh release upload` 缺少仓库上下文导致校验和发布失败的问题。

### 变更

- **界面文案统一**：状态、模式、角色、阶段、来源等枚举统一收敛到 `apps/desktop/src/renderer/lib/labels.ts` 的中文标签，未知值使用中性中文兜底；主界面不再暴露阶段编号、原始枚举或未登记工具名，同步收口研判提示与核心结论文案。
- **依赖升级**：electron 45.8.2、motion 15、react-hook-form 7.94.0、react-resizable-panels 4.28.2、TanStack 组（react-query 5.109.0、react-router 1.172.1、react-table 9.3.8、react-virtual 3.15.7）、hono 4.13.28、js-yaml 4.3.3；tokio 1.54.2、socket2 0.6.7、serde_json 1.0.157；golang.org/x/net 0.65.0、golang.org/x/text 0.45.0。

### 验证边界

- SurrealDB 3 未验证旧 `wiki.surrealkv` 原地升级：2.x 存储主版本为 2、3.x 为 3，升级前需备份并导出/重建 Wiki 数据，本版本不包含自动迁移。
- alpha 安装包仍未签名；真实登录回调与三平台安装包人工验收未在本轮本地复现，由发布流水线构建检查。

## [1.1.0-alpha.3] - 2027-01-01

### 新增

- **桌面自动更新**：接入 electron-updater，启动后与每 4 小时检查 GitHub Releases；Windows oneClick 与 Linux AppImage 后台差分下载并提示重启，deb/pacman 由官方原生更新器在用户确认后提权安装；设置页新增“软件更新”区块与全局更新提示条。

### 修复

- **模型连通性**：模型请求支持解析系统代理与环境变量代理（HTTP/HTTPS），对 DNS 解析与连接失败做退避重试，测试连通失败时显示可操作的中文提示（如“无法解析域名 api.deepseek.com，请检查网络连接或系统代理后重试。”）。

## [1.1.0] - 2026-12-10

### 新增

- **附件与结构化引用**：支持图片、文档和聊天引用，附件处理返回真实存储、解析与 OCR 回执。
- **搜索与召回**：增加 DeepSeek 搜索/抓取、历史会话召回和全局命令搜索。
- **后台研判**：角色调查可在后台继续，支持中断等待、用户插话和消息父链。
- **空间连续性**：切换空间时保留活动状态并预取工作区数据。

### 修复

- **工作区恢复**：隔离损坏的 DuckDB 文件并保留备份，保留已导入语料索引，回填 OCR 文本与附件稳定身份。
- **Windows 桌面**：修复模型目录联接、sidecar 生命周期、单实例启动、过期聊天响应和收件箱路径问题。
- **桌面交互**：恢复剪贴板与选区动作，稳定首次启动过渡，窗口标题栏颜色跟随设计令牌。
- **依赖安全**：修复 cross-spawn、tar、glob 和 minimatch 的 npm 安全公告。

### 变更

- **数据边界**：历史危机、教程、MediaTone 与内置知识库由服务端提供；数据源未接入时明确显示原因，不再随安装包生成或复制演示数据。
- **研究规划**：补充科学批量研究的数据、实验、审批和验证边界。

### 验证边界

- 真实附件拖放、DeepSeek OCR/搜索、多角色插话与全局命令搜索仍需按对应 issue 完成人工验收。
- Windows 安装包、损坏目录联接恢复和三平台安装包实测未在本轮人工复现；发布流水线构建并检查三平台产物。
- SurrealDB 3 升级未包含在本版本：现有 Wiki SurrealKV 数据需要先完成导出/迁移。相关 Rust 安全公告保持开放，不通过忽略告警处理。

## [1.1.0-alpha.1] - 2026-12-07

首个跨平台 alpha 预发布，提供 Windows、macOS 与 Linux 桌面安装包。安装包暂未签名。

### 新增

- **八个桌面工作空间**：加入群聊，并调整态势、研判、研究与资料库工作流。
- **研判与研究**：增加可追踪的助手协同、工作区工具、研究策略验证及稳定性评估。
- **资料采集**：增加网页内容归档、离线 OCR 与文档处理路径。
- **跨平台安装包 CI**：PR 分别构建 Windows NSIS、macOS DMG、Linux AppImage/deb/pacman，并检查安装包产物。
- **README 截图**：更新为当前桌面界面截图，使用全新本地配置，不包含保存的会话。

### 变更

- **桌面通信**：仅交付 Electron 桌面应用，业务进程间使用 oRPC MessagePort。
- **发布流程**：alpha Release 附 SHA256 校验和，不要求证书或公证。

## [1.0.0] - 2026-12-04

TypeScript 重写后的首个正式版本。Python 实现在 `legacy/python` 分支保留，不再维护。

### 新增

- **三进程本地架构**：TypeScript 编排层（`packages/core` + `packages/contracts`）、Rust 数值内核（`services/kernel`）、Go 采集引擎（`services/collector`），sidecar 之间以 stdio NDJSON 传输 JSON-RPC 2.0。
- **七个工作空间**：AI 工作台、态势、研判、研究、资料库、诊断、设置。AI 工作台固定在侧栏顶部，带页面感知建议与记忆归档。
- **R0–R5 可审计协同链**：独立分析、证据共享、交叉验证、分歧识别、协调处理、交付核验，逐步留痕。
- **FR-11 行动映射损失**：分主体核算行动损失与协同治理成本，保留偏好分歧。
- **统一数据管线**：种子、采集、上传三条路径经同一个 `DataPipeline` 落库，返回真实行数；内核派生序列由内核重算。
- **采集侧诚实标记**：无备源或不可达的序列标 `stale` / `notApplicable` 并写明原因，不补数。
- **桌面端**：Electron 45，`cbr-app://local/` 本地协议、`safeStorage` 密钥存储、CSP、导航源比对、权限全拒；Wayland 下自动切 XWayland。
- **五大历史危机档案**、教程演示库与新手引导随包分发。
- **工程化**：GitHub Actions CI（TS / Rust / Go）与三平台发布流水线；`docs/` 按架构、指南、归档重新分层。

### 变更

- 前端设计基线改为 Geist 冷中性灰，明暗双套 WCAG 2.2 AA，字号下限 12px。
- 桌面端不再监听本地端口，页面与 API 都走 `cbr-app://local/`；Web 模式仍用 `127.0.0.1:3847`。
- 版本号统一为 1.0.0，`VERSION` 为唯一真源。

### 移除

- 旧 Python 运行时、Streamlit 回退界面与 `requirements*.txt`。
- 历史 release `v0.8.0`、`v1.0.0`、`v2.0.0` 及其远端 tag（代码仍在 `legacy/python` 分支）。
