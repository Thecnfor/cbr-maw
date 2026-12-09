# configs/prompts — Prompt Registry

本目录是 **Prompt 的唯一真源**。prompt 是数据，不是代码：运行时由
[`packages/core/src/prompts/registry.ts`](../../packages/core/src/prompts/registry.ts)
按 `registry.yaml` 组合，所有 system prompt 都来自本目录。

## 结构

```text
configs/prompts/
├── registry.yaml          # id / version / owner / variables / compose / target
├── fragments/
│   ├── base/              # 身份、零 Mock、数值禁令、不可信数据隔离
│   ├── domain/            # 跨境金融、PIT 纪律、证据等级、OSINT 溯源
│   ├── role/              # regulator / financing / institution / investor / single_agent
│   ├── task/              # r0_analysis / r2_verify / r4_arbitrate / suggest / summarize /
│   │                      # consolidate / brainstorm / cross_validation
│   └── output/            # claim JSON schema
└── __snapshots__/         # 本地生成的渲染快照（Git 忽略，不随仓库分发）
```

## 组合顺序（固定，不允许调用方自定义）

```text
base → domain → role → task → output
```

`pnpm prompts:lint` 会校验这个顺序。

## 变量

- 片段里出现的每个 `{{变量}}` 都必须在该 prompt 的 `variables` 里声明；
- 声明了却没用到的变量同样报错（双向一致）；
- 渲染时缺变量直接抛 `PromptVariableMissing`，**不做空串兜底**。

角色类变量（`objective` / `focus` / `info_permissions` / `tool_permissions` /
`thresholds` / `decision_loss_weights`）由
[`orchestrator.ts`](../../packages/core/src/agents/orchestrator.ts) 在运行时从
[`configs/roles.json`](../roles.json) 填充。

## 门禁

```bash
pnpm prompts:lint              # 结构、片段存在性、变量一致性、顺序
pnpm prompts:test              # 渲染、变量残留与禁用表述断言
pnpm prompts:test -- --update   # 重建本地渲染快照，用于逐字审阅
pnpm prompts:test -- --check    # 额外比对已有本地快照；快照缺失或不一致则失败
```

## 约定

- 改 prompt 只改本目录，不改代码；改完必须跑上面两条命令。
- prompt 只负责解释与建议。数值一律由确定性工具计算后回填；prompt 里的阈值仅用于
  解释，不得作为生成数字的依据。
- 权限不在这里控制。可用工具来自 `roles.json` 的 `tool_permissions`，由
  [`permission-gate.ts`](../../packages/core/src/agents/gate/permission-gate.ts) 强制执行。
- 桌面端打包后读的是安装目录内的 `resources/configs/prompts/`。
