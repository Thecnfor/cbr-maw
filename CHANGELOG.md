# 变更记录

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循语义化。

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
