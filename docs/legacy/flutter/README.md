# Flutter 时代设计文档（v3，已归档）

> 本目录是 CBR-MAW 在 Flutter 重写阶段（v3.0）的设计基线、ADR 与实施记录。
> 代码已整体重写为 Electron + TypeScript（当前主线），这些文档仅作**语义与决策溯源**保留，不再更新。
> 原始代码在分支 [`legacy/flutter`](https://github.com/Thecnfor/cbr-maw/tree/legacy/flutter)。

## 读法

| 想了解 | 看 |
|---|---|
| 当时的产品/架构基线 | [00-设计基线](00-设计基线.md) · [01-架构设计](01-架构设计.md) |
| 多智能体与动态 UI | [03-多智能体架构](03-多智能体架构.md) · [04-动态UI与Agent-Native设计](04-动态UI与Agent-Native设计.md) |
| 数据抓取与时点口径 | [05-数据抓取与时点设计](05-数据抓取与时点设计.md) |
| 设计系统 / 交互 / 文案 | [06](06-设计系统与美学规范.md) · [07](07-交互与响应式规范.md) · [08](08-文案标准与术语表.md) |
| 工程规范与收口 | [09-工程化规范](09-工程化规范.md) · [12-v1架构与工程收口清单](12-v1架构与工程收口清单.md) |
| 研究域（MediaTone / 多模态 / 时空） | [10-研究域设计/](10-研究域设计/) |
| 基准测试与论文 | [13-基准测试报告](13-基准测试报告.md) · [23-基准测试协议](23-基准测试协议.md) · [26-基准实验台账](26-基准实验台账.md) |
| 决策记录 | [adr/](adr/) |
| 团队协作 | [guides/team-collaboration](guides/team-collaboration.md) |
| 迁移语义依据 | [research/](research/) |

## 相关目录

- 论文与基准产物：[../../paper/](../../paper/) · [../../artifacts/](../../artifacts/)
- 文献与参考材料：[../../literature/](../../literature/)
- 旧版配置（collector 兼容回退读取）：[../../legacy-configs/](../../legacy-configs/)
- 旧版语料与真实数据锚点：[../../data/](../../data/)
- 更早的 Python 时代设计稿：[../architecture-v0/](../architecture-v0/)
