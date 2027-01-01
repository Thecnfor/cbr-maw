# CBR-MAW v1.0.0 架构审计

- 日期：2026-10-21
- 范围：`src/cbr` 全量（71 文件 / 22,481 行）
- 方法：AST 依赖分析（`scripts/repo/audit_deps.py`）+ 体量统计 + 人工复核
- 复现：

```bash
.venv-linux/bin/python scripts/repo/audit_deps.py --markdown
.venv-linux/bin/python -m pytest -q
```

## 1. 结论摘要

1. **六层骨架成立**：`schemas` / `contracts` / `config` 作为横切契约，`data → features/models →
   tools/knowledge → agents/llm → orchestration/verification → api` 的主依赖方向基本单向，
   `service.py` 是唯一装配根。这套结构符合端口-适配器（hexagonal）思路，是可辩护的架构基础。
2. **横向职责未分**：`role_agent.py`（1,977 行）与 `orchestrator.py`（1,882 行）承担了
   权限、工具执行、证据构造、LLM 调用、claim 物化、轮次编排、预算、最终决策等十余种职责，
   是"看起来分层、实际难维护"的主要来源。本轮以 mixin 搬运拆分。
3. **两处依赖偏离**：L1 `data` 向上依赖 L2 `features/models`；`orchestration` 通过 demo
   延迟导入 `service` 形成回环。二者均已记录方案，未在本轮改动。

## 2. 模块地图与依赖矩阵

### 2.1 子包依赖边

| 源 | 目标 |
|---|---|
| `cbr.agents` | `cbr.config`, `cbr.contracts`, `cbr.data`, `cbr.knowledge`, `cbr.llm`, `cbr.schemas`, `cbr.tools` |
| `cbr.api` | `cbr.config`, `cbr.orchestration`, `cbr.schemas` |
| `cbr.config` | `cbr.schemas` |
| `cbr.contracts` | `cbr.schemas` |
| `cbr.data` | `cbr.config`, `cbr.features`, `cbr.models`, `cbr.schemas` |
| `cbr.features` | `cbr.data` |
| `cbr.knowledge` | `cbr.config`, `cbr.schemas` |
| `cbr.llm` | `cbr.config`, `cbr.contracts` |
| `cbr.models` | `cbr.config`, `cbr.data`, `cbr.features`, `cbr.schemas` |
| `cbr.orchestration` | `cbr.config`, `cbr.schemas`, `cbr.service`, `cbr.verification` |
| `cbr.service` | `cbr.config`, `cbr.contracts`, `cbr.data`, `cbr.knowledge`, `cbr.llm`, `cbr.orchestration`, `cbr.schemas`, `cbr.tools` |
| `cbr.tools` | `cbr.config`, `cbr.knowledge`, `cbr.schemas` |
| `cbr.verification` | `cbr.config`, `cbr.schemas` |

### 2.2 模块体量（拆分前）

| 子包 | LOC |
|---|---|
| `cbr.data` | 3898 |
| `cbr.orchestration` | 3687 |
| `cbr.agents` | 3179 |
| `cbr.tools` | 2594 |
| `cbr.api` | 1910 |
| `cbr.models` | 1649 |
| `cbr.llm` | 1128 |
| `cbr.features` | 1098 |
| `cbr.verification` | 1075 |
| `cbr.knowledge` | 927 |
| `cbr.eval` | 474 |
| `cbr.schemas` | 443 |
| `cbr.config` | 201 |
| `cbr.contracts` | 128 |
| `cbr.service` | 87 |

文件数：71；总行数：22,481。

## 3. 分层校验

| 源 | 目标 | 类型 | 说明 |
|---|---|---|---|
| `cbr.data` | `cbr.features` | upward | L1 依赖 L2 |
| `cbr.data` | `cbr.models` | upward | L1 依赖 L2 |
| `cbr.orchestration` | `cbr.service` | cycle | 装配根被上游延迟导入，与 service 形成回环 |

说明：

- `data/provider.py:33-34` 直接导入 `features.alignment` 与 `models.signal`，因此 L1 承担了
  L2 的信号装配职责。
- `orchestration/demo.py:335` 在函数体内 `from ..service import build_service`，用于 demo
  自举；`service` 又导入 `orchestration`，形成概念回环。延迟导入掩盖了循环。
- 其余边方向符合 L1→L2→L3→L4→L5→L6。

## 4. 发现清单

### A1 · L1 向上依赖 L2（中等，2026-10-21 定级）

- 证据：`src/cbr/data/provider.py:33-34`
- 影响：与架构文档的单向数据流不一致；`DataProvider` 同时承担取数与信号装配，单元测试边界模糊。
- 方案（P1）：新增 L2 `SignalService` 承接 `RiskSignal` 组装，`provider.py` 只负责时点取数。
- 影响面：`data/provider.py`、`models/signal.py`、`service.py`、`tests/test_data.py`。
- 定级理由：这是可用的装配便利，不影响正确性；不阻塞发布。

### A2 · 上帝类（严重，本轮修复）

- 证据：`agents/role_agent.py` 1,977 行；`orchestration/orchestrator.py` 1,882 行。
- 影响：同一文件混入权限校验、工具执行、证据构造、知识检索、LLM 调用、claim 物化、
  风险规则、交叉验证、轮次编排、预算与最终决策；难以独立测试、评审与讲解。
- 方案：mixin 搬运 + re-export，行为不变；详见 §5。

### A3 · 装配层回环（中等）

- 证据：`orchestration/demo.py:335`
- 方案（P1）：demo 从外部注入已装配的 `Service`，移除对 `cbr.service` 的延迟导入。

### A4 · API 层过重（中等）

- 证据：`api/state.py` 654 行、`api/streaming.py` 614 行。
- 方案（P2）：按"运行状态 / SSE 编码 / 订阅广播"拆分，保持端点契约不变。

### A5 · 可复现性断点（中等，本轮修复）

- 证据：`.venv` 为 Windows 布局（仅 `Scripts/`），Linux 下 7 个测试模块无法导入
  （缺 fastapi/duckdb/sklearn）。
- 方案：用 uv 建立 `.venv-linux`（Python 3.13，项目声明支持 3.11–3.13），记录真实测试基线。

### A6 · 根目录残留（提示，本轮修复）

- 证据：6 个空 `pip-*` 目录、`.tmp-demo-profile` 130 MB、`.venv-probe` 225 MB。
- 方案：删除并在 `.gitignore` 增补对应规则。

## 5. 本轮拆分结果

### 5.1 新增模块与职责

| 模块 | 职责 |
|---|---|
| `agents/role_utils.py` | 无状态辅助函数、角色常量与标签映射 |
| `agents/role_tools.py` | 权限校验与确定性工具执行 |
| `agents/role_evidence.py` | 信号/工具/KB 证据构造与证据包 |
| `agents/role_llm.py` | LLM 调用、用量统计与 claim 物化 |
| `agents/role_rules.py` | 风险等级、损失估算与交叉验证 |
| `orchestration/agent_factory.py` | 智能体工厂与动态调用辅助 |
| `orchestration/agent_runtime.py` | 智能体生命周期、输出归一化与降级 |
| `orchestration/rounds.py` | R0–R5 轮次编排 |
| `orchestration/budget.py` | 预算、成本与工具权限 |
| `orchestration/finalize.py` | 最终建议、证据汇总与决策落盘 |
| `orchestration/modes.py` | 实验模式开关与小型辅助 |

### 5.2 拆分后体量

| 文件 | 拆分前 | 拆分后 |
|---|---|---|
| `agents/role_agent.py` | 1,977 | 492 |
| `orchestration/orchestrator.py` | 1,882 | 550 |

新增模块行数：`role_tools` 371、`role_evidence` 377、`role_llm` 448、`role_rules` 262、
`role_utils` 212、`agent_factory` 188、`agent_runtime` 198、`rounds` 644、`budget` 159、
`finalize` 245、`modes` 93。

验证结果：

- 全量 `pytest -q`：**252 passed**（原 249 项 + 新增审计脚本测试 3 项）
- `ruff check src/cbr/agents src/cbr/orchestration`：通过
- 依赖边：与拆分前一致，无新增跨层依赖
- mixin 方法名冲突：无
- 文档断链：0

## 6. 后续路线图

| 优先级 | 项 | 说明 |
|---|---|---|
| P0 | D3 删除静默回退 | 缺 key 直接报错，readiness 标记 degraded；cassette 回放另行设计 |
| P1 | A1 SignalService | 把信号组装上移到 L2 |
| P1 | A3 解除回环 | demo 改为外部注入 |
| P2 | A4 API 拆分 | 运行状态 / SSE 编码 / 订阅广播 |
| P3 | WS2 Jev 判断层 | 客户端/缓存/配置/语义核验/重排/冲突分类已实现；中文校准已完成（22 条 pilot，见 `docs/techdoc/pilot_results_jev.md`） |
| P3 | WS3 双面 UI（Next.js） | S1–S5 已落地：完整驾驶台/对话迁移、`/ui` 默认切换、探索面 ViewSpec + 沙箱 + 门卫 + 审计；OpenUI 渲染器可插拔 |
| P3 | WS3 安全边界 | 探索面 `iframe sandbox=""` + CSP `default-src 'none'`；主 DOM 不注入生成 HTML |
| — | D1 不引入 Go | 触发条件：并发 >100 或 P95 >2s，且只外置单层 |

## 7. 附录

### 7.1 环境

- Linux，Python 3.13.13（`.venv-linux`）
- 依赖按 `requirements.txt` 安装；editable 安装 `cbr-maw==1.0.0`

### 7.2 原始命令

```bash
uv venv .venv-linux --python 3.13
uv pip install --python .venv-linux/bin/python -r requirements.txt
uv pip install --python .venv-linux/bin/python -e . --no-deps
.venv-linux/bin/python scripts/repo/audit_deps.py --markdown
```
