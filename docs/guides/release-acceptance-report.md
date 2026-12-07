# 上线前最终联调验收报告

- **验收日期**：2026-12-07
- **验收基线**：`CBR-MAW (X-AlertAgent)` `v1.0.0`
- **验收规范**：[release-acceptance-spec.md](release-acceptance-spec.md)

---

## 一、六大核心链路实测结果

### 1. 自主抓取数据（超严格全量门槛）

| 指标 | 验收红线 | 实测结果 | 状态 |
| --- | --- | --- | --- |
| 启用源连通率 | 100% `reachable` | **48 / 48 (100%)**（2.65s 并发探测） | PASS |
| 数值序列真实观测 | ≥ 100,000 行 | **116,054 行**（写入 DuckDB PIT 表） | PASS |
| 真实新闻/政策/公告 | ≥ 2,000 篇 | **2,979 篇**（含去重、PIT 时间戳） | PASS |
| 真实本地向量模型 | `embedding_ready: true` | `bge-small-zh-v1.5`（512 维 ONNX，MMR + PIT） | PASS |
| OSINT / ACI 门卫 | 污点传播 + 信封落盘 | `pnpm smoke:aci` 全部通过 | PASS |

**关键修复与增强**：
- 升级 `services/collector/internal/rpc/rpc.go` 支持并发 JSON-RPC 派发（`go test -race ./...` 全绿）。
- 新增 `services/collector/internal/service/collect_docs.go`，补齐 `json_feed`（含 `page_param`/`max_pages` 分页）与 `html_list` 文档采集。
- 修复/替换 `configs/sources.json` 中 5 个失效新闻源与 3 个不稳定行情源，并新增 7 个 FRED 官方历史日频 CSV 序列。
- 预置真实本地向量模型 `data/models/bge-small-zh-v1.5/`（已加入 `.gitignore`，不入库大权重）。

### 2. 自主分析 → 研判 → 策略研究（链路 2–4）

- **模式 A（事件驱动自动流水线）**：新增 [auto-strategy.ts](../../packages/core/src/research/auto-strategy.ts) 与 `monitor.autoPipeline` oRPC 路由，打通「采集 → 态势 → R0–R5 研判 → 自动策略研究（MoE / 8 维语义化 / HLR 权重更新 / MediaTone）落盘」。
- 真实 LLM 端到端实测通过：`run_1796592462969_40f21f` → `strat_run_1796592462969_40f21f`（`moe_score: 0.2733`, `hlr_new_weight: 1.08`）。
- 网关 Function Calling 冒烟（`pnpm smoke:gateway`）：4/4 通过。

### 3. 论文实验（消融实验）实验臂（链路 5）

- 真实 LLM 三臂消融（`collaborative` / `independent` / `single` × 3 个危机时点 `2024-08-05`、`2022-09-26`、`2020-03-16`）：
  - `experiment_id`: `exp_1796592648257`
  - `backend`: `real_llm`
  - 三臂均 `runs_ok: 3, runs_failed: 0`
  - `md` / `csv` / `latex` 导出均正常生成。
- 硬门槛校验（`pnpm eval:gates`）：评测 10 张决策卡，PIT 未来泄漏 = 0、LLM 自产数值 = 0、claim 证据绑定率 = 100%、越权访问 = 0，全部通过。

### 4. 蜂群头脑风暴、CLI/MCP 与打包交付（链路 6）

- **CLI & MCP**：`pnpm cbr env` 正常；`pnpm mcp` stdio JSON-RPC 返回 11 个工具与 3 个资源。
- **Linux 安装包构建**（`pnpm package:desktop:linux`）：
  - `build/desktop/CBR-MAW-1.0.0-linux-x86_64.AppImage`（293 MB）
  - `build/desktop/CBR-MAW-1.0.0-linux-amd64.deb`（217 MB）
  - `build/desktop/CBR-MAW-1.0.0-linux-x64.pacman`（193 MB）
- **已知提示**：无阻断项。`pnpm smoke:desktop` **19 / 19 全部通过**（含 `obs=60313`、`jpy-carry-2024` 档案激活 `{"ok":true}`、`quantitative_verified=true`、`harness_fingerprint=present`、`investigations.events` 7,013 bytes 回放正常）。
- **真实 LLM 研判思维链核验**（`run_1796593574577_4a34e2`）：`cfsi_value=83.70`、`cfsi_percentile=0.837`、`horizon_probs={h5:0.267, h10:0.3738, h20:0.4854}`、`confidence=0.88`、`evidence_count=28`，三主体均真实调用 7–8 次工具并产出 6–7 条带 `ev_xxx` 证据绑定的差异化研判结论。

---

## 二、全量门禁回归结果

- `pnpm verify:contracts`：PASS（v2.0.0，9 tools，18 Zod JSON Schemas）
- `pnpm typecheck`：PASS
- `pnpm knip`：PASS（已清理 `STAGE_VERB_NAMES` 未使用导出）
- `pnpm arch:check`：PASS
- `pnpm test`：PASS（全仓 Vitest 全部通过）
- `pnpm prompts:lint && pnpm prompts:test`：PASS（12 个 prompt 全部通过）
