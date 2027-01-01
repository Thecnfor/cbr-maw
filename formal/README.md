# formal — 形式化测试与漏洞挖掘

Quint 可执行规范 + TLA+/TLC 穷举模型检查 + 真实实现 trace 对账 + 反例回放测试。

## 目录

| 路径 | 内容 |
| --- | --- |
| `quint/*.qnt` | 6 个可执行规范：R0–R5 轨道、ACI 门卫、前端对话状态机、监控调度、run 生命周期、ThreadStore |
| `quint/trace_*.qnt` | 真实实现 trace 校验器（逐事件套用规范转移） |
| `tla/*.tla` + `*.cfg` | TLC 穷举模型：`PaperGraph`、`ChatLifecycle`（含活性）、`Scheduler`、`RunManager` |
| `trace/*.jsonl` | 由真实实现收集的事件流夹具（`pnpm formal:trace` 重新生成） |
| `scripts/run.mjs` | `formal:check`：Quint typecheck/test/run + TLC + trace 对账 |
| `scripts/verify.mjs` | `formal:verify`：Apalache 有界验证（慢） |
| `scripts/trace_validate.mjs` | 把 JSONL 翻译为 Quint 转移序列并做变异负例 |
| `scripts/collect.mjs` | 跑真实实现场景收集 trace |
| `REPORT.md` | 发现、修复与验证清单、规范↔实现溯源表 |

## 命令

```bash
pnpm formal:check    # 快检：43 项，约 1–2 分钟
pnpm formal:trace    # 重新收集 trace 并校验
pnpm formal:verify   # Apalache 有界验证（23 项，更慢，手动/夜间跑）
```

依赖：`quint`（0.35.x）、`java`（17+）、`curl`（首次自动下载 `tla2tools.jar` 到 `.local-workspace/formal-tools/`，不入库）。
可用 `QUINT_BIN` / `JAVA_BIN` 覆盖二进制路径。

## 约定

- `inv*`：应恒成立的性质，`formal:check` 必须通过；违反即新缺陷。
- `probe*`：已知缺陷的探针，`formal:check` 期望找到反例（证伪成功才算 ok）；当前 12 项缺陷已全部修复，探针均已迁为 `inv*`。
- 新发现的缺陷先加 `probe*` 与真实实现回放测试，修复后迁为 `inv*` 并翻转回放断言。
- 模型只覆盖与缺陷相关的状态；消融开关关闭等旁路不在模型内（见 REPORT 局限）。
