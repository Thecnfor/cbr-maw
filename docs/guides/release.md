# 发布指南

## 版本真源

产品版本只定义在根目录 `VERSION`。以下文件由脚本同步，不手工逐个修改：

- 根 `package.json`、`apps/*/package.json`、`packages/*/package.json`
- `services/kernel/Cargo.toml` 与 `Cargo.lock` 中的 `cbr-kernel` 包版本
- `README.md` 的版本徽章

发布前确认安装包能访问目标环境的服务端数据接口；业务数据不随安装包分发，也不要求 CI 准备种子、演示库或历史危机档案。

```bash
pnpm version:sync 1.2.0-beta.1  # 写入 VERSION 并同步上述位置
pnpm version:check              # CI 校验一致性
```

`CONTRACT_VERSION` 是独立的跨语言协议版本，见 [契约总纲](../../contracts/README.md)。只有 RPC 方法、字段、错误码或 Schema 发生不兼容变化时才按契约规则升级，不跟随产品版本号递增。

## 分支与 tag

| 阶段 | 代码来源 | tag 位置 | 合并方式 |
| --- | --- | --- | --- |
| alpha | `develop` | `develop` 上的发布提交 | 发布准备 PR squash 到 `develop` |
| beta | `main` | `main` | `release/*` PR merge commit |
| 正式版 | `main` | `main` | `release/*` PR merge commit |
| beta / 正式版修复 | 从 `main` 切 `hotfix/*` | 修复合并后的 `main` | merge commit，随后回合 `develop` |

`main` 不接收日常 feat/fix。`release/*` 和 `hotfix/*` 是仅有的直接进入 `main` 的工作分支。

## Alpha

1. 从最新 `develop` 切 `chore/release-<version>`。
2. 运行 `pnpm version:sync <version>`，在 `CHANGELOG.md` 顶部整理本次变更。
3. 跑 `pnpm typecheck && pnpm check && pnpm knip && pnpm arch:check && pnpm test && pnpm verify:contracts && pnpm version:check`。
4. 开 PR 到 `develop`；没有对应 issue 时在正文写 `No-Issue: release X.Y.Z`。合并后等待 `CI gate` 通过。
5. 在合并提交上打 annotated tag 并推送：

```bash
git checkout develop
git pull --ff-only origin develop
git tag -a vX.Y.Z-alpha.N -m "CBR-MAW vX.Y.Z-alpha.N"
git push origin vX.Y.Z-alpha.N
```

alpha 按批次手动发布，不随每个 PR 自动构建安装包。

## Beta 与正式版

1. 从最新 `develop` 切 `release/X.Y`。
2. 运行 `pnpm version:sync <X.Y.Z-beta.N 或 X.Y.Z>`，更新 `CHANGELOG.md`。
3. 开 `release/X.Y` → `main` 的 PR。标题使用 `chore(release): ...`，正文列出变更、验证、已知问题和关联 issue；没有对应 issue 时写 `No-Issue: release X.Y.Z`。
4. 等待 `CI gate` 与三平台安装包全部通过；高风险路径按 `CODEOWNERS` 完成批准。
5. 用 merge commit 合并到 `main`，在合并提交上打 tag 并推送。
6. 将 `main` 回合到 `develop`：直接开 `main` → `develop` PR；有冲突时从 `main` 切 `chore/backmerge-X.Y.Z`，解决冲突后 PR 到 `develop`。回合使用 merge commit，不 squash。

beta 期间需要修复时，从 `main` 切 `hotfix/<issue>-<摘要>`，PR 指向 `main`，通过完整检查后合并并打新的 beta tag；随后把同一修复回合 `develop`。不要从 `develop` 直接 cherry-pick 未经 release 验证的其他功能到 `main`。

## 发布工作流

push `v*` tag 触发 [`.github/workflows/release.yml`](../../.github/workflows/release.yml)：

- 预检 job 校验 tag 指向与 `VERSION`，创建 draft Release 并写入 CHANGELOG 正文；已发布的 Release 会被拒绝覆盖附件
- 三平台矩阵构建：`ubuntu-latest`、`windows-latest`、`macos-latest`
- 每个平台编译 Rust 内核与 Go 采集器到 `build/bin/`
- `pnpm build` → `pnpm models:prefetch` → `electron-builder --publish always`
- builder 上传安装包、`latest*.yml` 与 `.blockmap` 到该 draft Release
- Windows `Setup-Assisted` 构建到独立输出目录且不生成更新元数据，避免覆盖 oneClick 的 `latest.yml`，产物由 Windows job 用 `gh release upload` 补传
- 收尾 job 汇总产物生成 `SHA256SUMS`，按 tag 是否带 `-` 设置 prerelease，然后发布 draft
- PR CI 在合并前分别构建 Linux、Windows、macOS 安装包，并检查预期格式均已生成
- alpha 包不要求代码签名或 notarization

Release tag 去掉 `v` 后必须等于 `VERSION`，否则工作流失败。

tag 工作流因构建或发布脚本问题未创建 Release 时，可在 Actions 的 Release 工作流中手动运行，输入同一个已存在 tag 重放。手动运行从该 tag 取得产品源码与 CHANGELOG，发布前校验 tag 目标和 `VERSION`；它只用于尚未发布的恢复，已发布的 Release 会在预检阶段拒绝覆盖附件。

Windows 和 macOS 安装包未签名。Windows 可能显示 SmartScreen 来源提示，macOS 可能要求用户在 Gatekeeper 提示中确认；Linux 包也未签名。校验下载后提供的 `SHA256SUMS`。

每个版本号和 tag 只发布一次。修复发布产物时递增预发布序号或版本号，不覆盖已发布附件。

## 产物命名

安装包按 `electron-builder.yml` 的 `artifactName` 生成：

```text
CBR-MAW-<version>-<os>-<arch>-<variant>.<ext>
```

| 平台 | 格式 |
| --- | --- |
| Linux | AppImage、deb、pacman |
| Windows | 当前用户一键安装器（`Setup`）、可选安装目录安装器（`Setup-Assisted`）、免安装程序（`Portable`） |
| macOS | 未签名 dmg |

Windows NSIS 安装器提供可选安装目录、开始菜单和桌面快捷方式；卸载时保留用户数据。`Portable` 不写安装目录，但仍使用同一用户数据目录。Linux 提供 AppImage、deb 和 pacman 包。Debian 包声明 Electron 运行所需的系统依赖。

## 自动更新

客户端通过 electron-updater 从 GitHub Releases 读取 `latest.yml`（Windows）与 `latest-linux.yml`（AppImage / deb / pacman），按 blockmap 差分下载；更新源固定 `Thecnfor/cbr-maw`，公开仓库无需 token。

| 安装形态 | 更新方式 |
| --- | --- |
| Windows oneClick `Setup` | 自动差分下载；点击“立即重启安装”或退出应用时静默安装 |
| Linux AppImage | 自动差分下载；点击“立即重启安装”或退出应用时替换 |
| Linux deb / pacman | 自动差分下载；点击“立即安装”时经系统授权（pkexec / sudo）调用 dpkg / apt 或 pacman，退出应用时不自动提权 |
| Windows `Setup-Assisted` / `Portable`、macOS dmg | 只检查版本并打开 Release 页手动下载 |

- 当前版本带 `-alpha` / `-beta` 等预发布后缀时接收 prerelease，正式版只接收正式版。
- 首个带更新元数据的版本需手动安装；此前发布的安装包没有 `latest*.yml`，无法自动升级。
- Windows 安装包未签名，electron-updater 6.8.12 在无 `publisherName` 时跳过 Authenticode 验签，仅依赖 HTTPS 与 `latest.yml` 的 SHA512；接入代码签名后自动启用验签。
- 启动后延迟检查并每 4 小时重复；设置 → 高级 → 软件更新可手动检查、查看进度与立即安装。

## Release 正文

正文从 `CHANGELOG.md` 对应版本的段落生成，工作流用 `gh release create --notes-file` 读取。变更按新增、修复、破坏性变更分组。发布 PR 负责整理 CHANGELOG；日常 PR 不修改 CHANGELOG，避免并行冲突。

## 停止分发与回滚

不要复用版本号，也不要删除已发布的 `v*` tag。代码有问题时：

1. 将有问题的 GitHub Release 标记为 prerelease 或暂时下架附件，并在 Release 顶部说明影响范围。
2. 从 `main` 切 `hotfix/*` 修复，发布递增版本。
3. 修复合并后回合 `develop`。
4. 若需要回退 `main`，通过 revert PR 合并，不 force push、不重置受保护分支。

## 日常 CI

`main`/`develop` 的 push 与所有 PR 运行 [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)。`CI gate` 汇总必需检查；`main` 的 release/hotfix PR 额外要求三平台安装包，桌面相关的 `develop` PR 运行 Linux 打包。CI 失败时不能合并，也不能进入发布环节。
