# 贡献指南

本文件定义 issue、分支、提交、PR 与发布流程。代理还必须遵守 [AGENTS.md](AGENTS.md) 的技术硬约束；仓库管理员的一次性设置见 [GitHub 治理配置](docs/guides/repository-governance.md)。

## 分支模型

`develop` 是默认分支和日常集成分支，承载 alpha 发布。`main` 只承载 beta、正式版、正式版 hotfix 与发布回合，不接收日常 feat/fix。

```text
feat/fix/refactor/* ──squash PR──> develop（alpha tag）
                                      │
                              release/* PR（merge commit）
                                      ▼
                                    main（beta / stable tag）
                                      │
                                      └──回合 PR──> develop

main ──hotfix/*──> PR 回 main ──回合 develop
```

- 从最新 `develop` 切工作分支；不要从 `main` 切日常分支。
- 分支名：`<type>/<issue号>-<短横线摘要>`，例如 `fix/34-cfsi-missing-dim`、`feat/42-harness-topology`。没有 issue 的琐碎改动可省略 issue 号。
- `release/x.y` 只用于发布准备；`hotfix/<issue>-<摘要>` 只从 `main` 切。
- 不长期保留个人分支。PR 合并后分支自动删除；未合并分支超过 30 天无提交时，维护者可关闭并归档。
- 禁止直接 push `main` 或 `develop`。紧急情况由管理员临时停用对应 ruleset，操作后立即恢复并补记录。

## Issue 流程

### 提交前

先搜索已有 issue，并在最新 `develop` 上复现。标准路径是 `pnpm install && pnpm build:demo && pnpm dev`；sidecar、演示库和启动问题先看 [排障](docs/guides/troubleshooting.md)。

Bug 报告必须包含：实际现象、预期行为、最小复现步骤、运行方式、版本或提交、操作系统、完整脱敏报错。不要提交密钥、用户会话或原始金融数据。

功能建议和任务必须写清：要解决的问题、影响对象、验收标准、影响范围。涉及架构、契约、权限、核心交互或新依赖时，先给方案、影响面和回滚方式；维护者确认后才进入 `ready`，必要时先落 ADR。

### 标签与认领

新 issue 自动带 `needs-triage`。维护者完成分流后使用以下状态：

| 标签 | 含义 |
| --- | --- |
| `needs-triage` | 尚未确认问题、范围或优先级 |
| `needs-info` | 缺少复现信息或验收标准，等待报告者补充 |
| `ready` | 问题已确认、验收标准清楚，可以认领 |
| `in-progress` | 已有人正在实现 |
| `blocked` | 被外部依赖、设计决策或其他 issue 阻塞 |

同时使用 `area:*` 和 `priority:P0/P1/P2` 标明模块与优先级。`P0` 是数据损坏、安全、无法启动或核心流程阻断；`P1` 是重要功能错误；`P2` 是一般改进。

- 有仓库写权限的贡献者：在 issue 留言实现方案，维护者确认后 assign 给本人并加 `in-progress`。
- 外部贡献者：没有 assignee 权限时，留言 `/claim` 和实现方案，维护者用 `in-progress` 表示已认领；同一 issue 只保留一个主要实现者。
- 无法继续时留言说明并移除 `in-progress`，由维护者重新开放认领。
- PR 正文用 `Fixes #123` 关闭 issue；只相关但不应关闭时用 `Refs #123`。没有 issue 的琐碎改动写一行 `No-Issue: 原因`，Dependabot 的 PR 豁免。

一个 issue 对应一个可独立验证的目标。审计清单发现多个独立根因时，拆成子 issue，不把多个数值口径或多个模块塞进同一个修复。

## 本地校验

```bash
pnpm install
pnpm typecheck
pnpm check
pnpm knip
pnpm arch:check
pnpm test
pnpm verify:contracts
pnpm prompts:lint
pnpm prompts:test
```

提交前至少运行 `pnpm typecheck && pnpm check && pnpm arch:check`，并按改动范围运行其余检查。Rust 改动运行 `cargo fmt --check`、`cargo clippy --all-targets` 和 `cargo test`；Go 改动运行 `gofmt`、`go vet` 和 `go test ./...`。

Rust `fmt --check`、clippy 与 Go race 目前在 CI 中为提示项：存量问题清理前不阻断合并，但相关 PR 应避免新增问题，并在修复后推动转为必需检查。Go 的格式与 vet 已是阻断项。

`knip` 是阻断检查。确有必要保留的导出或依赖，在 `knip.json` 中精确登记并说明原因，不用放宽规则掩盖问题。

## 提交与 PR

提交信息使用 Conventional Commits：

```text
type(scope): 摘要
```

`type` 取 `feat`、`fix`、`refactor`、`perf`、`docs`、`test`、`build`、`ci`、`chore`、`revert`。摘要说明做了什么，正文说明为什么。一次提交只做一件事，不混入无关格式化或顺手重构。

PR 标题使用同一格式，因为 squash 合并后标题会成为主干提交信息。允许中文摘要，例如 `fix(kernel): 空分位数不再静默返回零`。

### PR 粒度

- 一个 PR 只解决一个 issue 或一个根因。
- fix PR 必须带回归证据：修复前如何失败、修复后如何通过、对应回归测试或手动验证步骤。
- refactor 与行为修复分开提交，便于回滚。
- 非生成代码净改动建议不超过 400 行；超过 800 行应拆分，无法拆分时在 PR 中说明边界、审查路径和回滚方式。锁文件、`contracts/` 生成物、Prompt 快照和截图不计入。
- UI 改动附明暗两版截图或短录屏，并说明空态、加载态和窄屏表现。
- 契约、数据口径、权限、环境变量、目录结构、命令或发布流程变化，必须同步更新对应真源文档。

### 评审与合并

1. 从最新目标分支切出工作分支，PR 默认指向 `develop`。
2. 草稿 PR 用于提前沟通；准备好后标记 ready，并确认 CI 全绿。
3. 回应评审意见，解决冲突和评审线程；不要用 force push 掩盖评审历史，确需整理提交时在评论中说明。
4. 日常 feat/fix 使用 squash merge；`release/*`、`hotfix/*` 和 `main → develop` 回合使用 merge commit。
5. 合并后删除来源分支，并确认关联 issue 已关闭或更新。
6. `main` 的 release/hotfix PR 必须通过三平台安装包检查；高风险路径按 `CODEOWNERS` 要求维护者批准。

## 代理开发附加规则

代理与人类使用同一分支命名和 PR 标题规范，并额外遵守：

- 使用独立机器人账号和最小权限凭据，不复用维护者的管理员登录态。
- 每个 issue 使用独立 git worktree，默认位于 `.local-workspace/worktrees/<issue>`；不得在维护者有未提交改动的 checkout 中切分支，不得自动 stash、丢弃或提交不属于本任务的文件。
- 只认领已 `ready`、未分配且没有 `in-progress` 的 issue。开始前留言实现方案和预计影响面；发现需要改变方案或扩大范围时先停下来确认。
- 不直接 push `main`/`develop`，不创建、移动或删除 tag，不创建 Release，不修改保护规则、secrets、团队权限或仓库设置。
- 给 PR 添加 `agent` 标签。未经 issue 明确授权，不修改 `.github/`、`AGENTS.md`、`CONTRIBUTING.md`、`CODEOWNERS`、`configs/roles.json`、治理脚本，不新增依赖，不改变数值口径、契约或权限模型。
- 普通 `develop` PR 只有在 issue 已分配给机器人、处于 `in-progress`、CI 与 `pr-policy` 全绿、回归证据齐全时才能启用 auto-merge。
- `.github/CODEOWNERS` 中登记的路径属于高风险路径，必须获得维护者 code owner approval，不得自行合并；路径清单以该文件为唯一真源。
- `main` 的 PR、发布、hotfix 和 `main → develop` 回合只能由维护者合并。
- 停止任务时清理自己的 worktree；无法完成时在 issue 留下已验证事实、失败原因和下一步，不提交半成品。

## 许可

提交 PR 即表示你同意按仓库的 [MIT License](LICENSE) 贡献该改动；不要求 DCO sign-off。

## 发布

版本号、CHANGELOG、alpha/beta/stable tag 与回合流程见 [发布指南](docs/guides/release.md)。发布只能由维护者执行。
