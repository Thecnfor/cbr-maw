# 数据归档（docs/data）

本目录收纳旧版（Python/Flutter 时代）的数据资产。**当前主线的数据由服务端提供**，这里只作为迁移、回归与语义对照的来源。

| 子目录 | 内容 | 入库 | 说明 |
|---|---|---|---|
| [legacy-corpus/](legacy-corpus/) | 知识库语料、裁判引文样本、SYNTHETIC 合成夹具、序列目录 | 是 | 夹具与目录随仓库走；生成物可重建 |

## 已删除的真实数据

旧版真实 PIT 库 `pit_real.duckdb` 与真实 CSV（22 日频 / 5 月频 / 9798 篇政策文本）已于 2026-12-14 删除。
依赖它们的回归测试改为**未配置即跳过**：

- `services/collector` 的 `real_data_test.go`、`freshness_test.go`：设 `CBR_REAL_CUSTOM_DIR` 指向 CSV 目录才运行。
- `services/kernel` 的 `hlr_settlement.rs`：设 `CBR_PIT_DB` 指向 DuckDB 文件才运行。
- `data/seed/export_real_pit.py`：设 `CBR_PIT_DB` 重新导出 `data/seed/pit_real_obs.jsonl` 与 `documents.jsonl`。

历史文档（`docs/legacy/`、`docs/paper/`）里出现的 `docs/data/legacy-pit/` 路径均已失效，保留原文仅作记录。

## 关键约定

- **序列目录**：`legacy-corpus/samples/series_catalog.json` 是内核 `--resource-home` 读取的时点字段真源，与 `services/kernel/src/pit.rs` 的内置兜底一致。
- **SYNTHETIC 隔离**：`legacy-corpus/samples/` 是仿真夹具（`MANIFEST.json` 标 `synthetic=true`），只用于测试，产品代码不得当业务数据读。
- **缺失语义**：北向序列自 2024-08-16 起 273 个交易日缺失，缺失**不是 0**，特征侧不得填充（见 [legacy-corpus/README.md](legacy-corpus/README.md) 与 ADR-008）。
