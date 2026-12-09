# GitHub 治理配置

本文记录仓库级规则、必需检查和机器人身份。人类流程见 [贡献指南](../../CONTRIBUTING.md)，版本操作见 [发布指南](release.md)。

## 仓库设置

- 默认分支：`develop`。
- 允许 squash merge 与 merge commit，关闭 rebase merge。
- 开启 auto-merge、分支更新和合并后自动删除来源分支。
- `main`、`develop` 禁止直接 push、force push 和删除。
- `v*` tag 禁止删除和 force 更新；只有维护者能创建发布 tag。
- Dependabot 的 npm、Cargo、Go modules 与 Actions 更新目标分支均为 `develop`。

## Ruleset 结构

保护规则拆成 baseline 与 code owner 两层，使维护者可以在自己的高风险 PR 上绕过评审要求，但不能绕过 PR、CI、线程解决和分支保护。

| Ruleset | 分支 / tag | 规则 | 维护者 bypass |
| --- | --- | --- | --- |
| `develop-baseline` | `refs/heads/develop` | PR、`CI gate`、分支最新、线程解决、禁 force、禁删除 | 无 |
| `develop-codeowners` | `refs/heads/develop` | 命中 `CODEOWNERS` 时要求 code owner review | 仅评审规则 |
| `main-baseline` | `refs/heads/main` | PR、`CI gate`、分支最新、线程解决、只允许 merge commit、禁 force、禁删除 | 无 |
| `main-codeowners` | `refs/heads/main` | 命中 `CODEOWNERS` 时要求 code owner review | 仅评审规则 |
| `release-tags` | `refs/tags/v*` | 禁删除、禁 force 更新 | 无 |
| `release-tag-create` | `refs/tags/v*` | 禁止未授权创建 | 维护者 |

`CODEOWNERS` 只覆盖契约、kernel 数值、采集器、Agent 编排、桌面主进程、权限、Prompt、CI 治理、锁文件和 ADR。普通路径不强制 approval；第二位稳定维护者加入后，可以把 baseline 的 `required_approving_review_count` 提升为 1。

`CI gate` 是唯一必需汇总状态：TypeScript、Biome、knip、arch、contracts、prompts、单测、版本一致性、Rust、Go、PR policy 必须成功；路径未命中的打包任务允许 skipped；`main` 的三平台打包必须成功。

## 标签

状态：`needs-triage`、`needs-info`、`ready`、`in-progress`、`blocked`。

分类：`area:desktop`、`area:core`、`area:contracts`、`area:kernel`、`area:collector`、`area:cli`、`area:infra`、`area:docs`。

优先级：`priority:P0`、`priority:P1`、`priority:P2`。

代理：`agent` 标识机器人提交的 PR；`agent-authorized` 仅由维护者添加，用于明确授权治理文件修改或临时绕过 issue 认领校验。

## 机器人账号

使用独立机器账号和细粒度 PAT，不复用维护者的 `Thecnfor` 登录态。

1. 创建机器账号，例如 `cbr-maw-agent`，邀请为本仓库 **Write** 协作者；不要给 Maintain 或 Admin。
2. 创建只作用于 `Thecnfor/cbr-maw` 的 fine-grained PAT：

   | 权限 | 级别 | 用途 |
   | --- | --- | --- |
   | Contents | Read and write | 推送工作分支 |
   | Issues | Read and write | 认领留言、更新 issue |
   | Pull requests | Read and write | 开 PR、回应评审、auto-merge |
   | Checks | Read | 查看检查结果 |
   | Actions | Read | 查看 CI 日志 |
   | Metadata | Read | 必需 |
   | Workflows | Read-only | 不允许 agent 自行修改 CI |
   | Secrets / Variables / Environments | No access | 禁止读取或修改发布凭据 |

3. 在仓库 Settings → Secrets and variables → Actions → Variables 中添加 `CBR_AGENT_LOGINS=cbr-maw-agent`。多个机器人用逗号分隔。该变量只用于识别 agent 并执行额外策略，不授予任何权限。
4. 在 agent 运行环境中用独立 `GH_CONFIG_DIR` 登录机器人，或将 PAT 只注入该环境的 `GH_TOKEN`。不要写入仓库、 `.env`、日志或镜像。
5. 维护者把已确认的 issue assign 给机器人并添加 `in-progress`，agent 才能开启自动合并。

机器人只能推送非保护分支。普通 `develop` PR 在 CI 全绿、策略通过、issue 认领有效且回归证据齐全后可启用 auto-merge；命中 `CODEOWNERS` 的 PR 必须等 `Thecnfor` approval。`main`、发布 tag、Release、secrets 和 ruleset 不在机器人权限范围内。

## 本地 worktree

```bash
git fetch origin develop
git worktree add .local-workspace/worktrees/34 -b fix/34-cfsi-missing-dim origin/develop
cd .local-workspace/worktrees/34
pnpm install
```

完成并合并后：

```bash
cd /path/to/CBR-MAW
git worktree remove .local-workspace/worktrees/34
```

`.local-workspace/` 已忽略。不得在维护者有未提交改动的 checkout 中执行 `git stash`、`git clean` 或切换分支。

## 存量迁移

- `develop` 从 `feat/harness-v2` 的已提交状态创建，并合并 `main` 的发布提交。
- `feat/harness-v2` 停止接收新工作；确认没有独有提交后删除远端分支。
- 未提交工作按主题拆成独立分支和 PR，不整体提交。
- 新 issue 先补 `needs-triage`、`area:*` 和优先级，再进入 `ready`；审计发现的多个独立根因拆成子 issue。
- 外部 PR 按新模板补关联 issue、验证和回归证据后再合并；模板缺失本身不是代码否决理由，但 `PR policy` 会阻断合并。

## 紧急变更

需要临时停用 ruleset 时，由管理员在 GitHub Settings → Rules 中操作，记录原因、开始时间和恢复时间。只停用必要的规则，完成后立即恢复；不得借紧急流程修改无关文件或绕过 CI。事后补一个 `main` → `develop` 回合 PR 和必要说明。
