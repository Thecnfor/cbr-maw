# Python 时代设计稿（v0/v1，已归档）

> 这是 CBR-MAW 最早一版（Python + FastAPI + Next.js/SDUI）的架构稿、ADR 与设计笔记。
> 代码见分支 [`legacy/python`](https://github.com/Thecnfor/cbr-maw/tree/legacy/python)，该分支的完整文档已导出到 [../python/](../python/)。
> 这里只保留两篇在 Flutter 阶段仍被引用的核心稿（与 `legacy/python` 分支内容逐字节相同）。

| 文件 | 说明 |
|---|---|
| [docs/architecture/CBR-MAW_architecture_v0.md](docs/architecture/CBR-MAW_architecture_v0.md) | 首版架构（单进程 + SDUI） |
| [docs/architecture/CBR-MAW_architecture_v1.md](docs/architecture/CBR-MAW_architecture_v1.md) | v1 架构（多智能体 + RAG） |
| [docs/architecture/](docs/architecture/) | 同期 ADR（单前端 SDUI、Agent Harness、Infra/RAG、Windows 打包、v1.0 审计） |
| [docs/design/](docs/design/) | Agent-Native 交互规范、流式 API 笔记 |
| [contracts/](contracts/) | 旧版 Python 契约实现（`contracts.py` / `schemas.py`），黄金向量对照源 |

后续阶段：[../python/](../python/)（legacy/python 分支全量文档）→ [../flutter/](../flutter/)（Flutter 设计基线）→ 当前主线 `docs/architecture/`。
