# 基准产物（docs/artifacts）

论文与基准报告的原始产物。**数字唯一来源**：正文表格由 `tools/bench/analysis/render_tables.py` 从这里渲染，禁止手写。

| 路径 | 内容 |
|---|---|
| `bench/console.json` | 合并后的配对跑批结果（`merge_shards.py` 输出） |
| `bench/console.scored.json` | 聚合评分（precision/CI/recall/lift/McNemar） |
| `bench/arms_live*.json` | 多臂实测产物（含 JEV 裁判） |
| `bench/mem_on/`、`bench/mem_off/` | 记忆开/关消融的分片产物 |
| `bench/shard*.json`、`bench/shard*.log` | 分片原始输出与日志 |
| `bench[20261130].7z` | 2026-11-30 跑批的归档包 |

## 与论文的关系

- 表格与宏：`docs/paper/tables/*.tex`（脚本生成，勿手改）。
- 论文：`docs/paper/paper.tex` / `paper.pdf` / `CBR-MAW-论文.docx`。
- 复现：`bash tools/bench/finalize.sh`（合并 → 评分 → 渲染表 → 编译）。
- 已知边界（主表在 E8 修复前跑出、记忆消融 n=16）见 [../paper/README.md](../paper/README.md)。

> 本目录原为仓库根 `artifacts/`（已 gitignore），迁移到 `docs/` 下随文档一起归档。
