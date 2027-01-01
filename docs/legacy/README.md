# 旧版归档（legacy）

本目录收纳三条历史线，均**只读**、不再更新，用于语义溯源与黄金向量对照。当前主线设计见 [../architecture/](../architecture/)。

| 目录 | 内容 | 来源 |
|---|---|---|
| [python/](python/) | Python + FastAPI + Next.js 时代全量文档（50 篇，去重后 45 篇） | 分支 `legacy/python` 的 `docs/` |
| [architecture-v0/](architecture-v0/) | 更早的架构稿、ADR、设计笔记、旧版 Python 契约实现 | 早期 `ref/docs`、`ref/contracts` |
| [flutter/](flutter/) | Flutter 重写阶段设计基线、12 篇 ADR、研究域设计、协作指南 | 旧克隆仓库的 `docs/`（已迁入） |
| [flutter-skills/](flutter-skills/) | Flutter 时代的 agent skills 与 `skills-lock.json` | 旧克隆仓库 `.agents/skills/` |
| [flutter-remember/](flutter-remember/) | Flutter 阶段的会话记忆（`.remember/`），含 2026-11-25 至 11-27 的工作记录 | 旧克隆仓库 `.remember/` |

相关但不在本目录：

- 旧版配置（**collector 运行时会回退读取**）：[../legacy-configs/](../legacy-configs/)
- 论文与基准产物：[../paper/](../paper/) · [../artifacts/](../artifacts/)
- 文献库：[../literature/](../literature/)（本地保留，不入库）
- 旧版语料与夹具：[../data/](../data/)

迁移记录（CBR 全部 ref 的 git bundle、desktop-updater 未提交改动、CBR 独有凭证）：`/mnt/shared/recently/.migration-2026-12-13/`。
