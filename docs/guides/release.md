# 发布指南

版本号只有一个真源：根目录 `VERSION`。`package.json`、桌面端安装包名、GitHub Release 都从它派生（当前由 `electron-builder.yml` 的 `${version}` 读取 `apps/desktop/package.json`，发版时两者要一致）。

## 发布流程

1. 改 `VERSION`，同步 `package.json`、`apps/*/package.json`、`packages/*/package.json`、`services/kernel/Cargo.toml` 的 `version`。
2. 在 `CHANGELOG.md` 顶部写本次变更。
3. 本地跑 `pnpm typecheck && pnpm check && pnpm test && pnpm verify:contracts`。
4. 合并已通过检查的发布提交到 `main`。
5. 确认安装包能访问目标环境的服务端数据接口；业务数据不随安装包分发，也不要求 CI 准备种子、演示库或历史危机档案。
6. 打 tag 并推送：

```bash
git tag -a vX.Y.Z-alpha.N -m "CBR-MAW vX.Y.Z-alpha.N"
git push origin vX.Y.Z-alpha.N
```

push tag 会触发 [`.github/workflows/release.yml`](../../.github/workflows/release.yml)，依次完成：

- 三平台矩阵构建：`ubuntu-latest`、`windows-latest`、`macos-latest`
- 每个平台编译 Rust 内核与 Go 采集器到 `build/bin/`
- `pnpm build` → `pnpm models:prefetch` → `electron-builder`
- PR CI 在合并前分别构建 Linux、Windows、macOS 安装包，并检查预期格式均已生成
- alpha 包不要求代码签名或 notarization
- 产物上传到同一个 GitHub Release
- Release 附件包含 `SHA256SUMS`，用于下载后校验
- 带预发布标识（例如 `-alpha.1`）的版本会创建 GitHub prerelease

Windows 和 macOS 安装包未签名。Windows 可能显示 SmartScreen 来源提示，macOS 可能要求用户在 Gatekeeper 提示中确认；Linux 包也未签名。校验下载后提供的 `SHA256SUMS`。

每个版本号和 tag 只发布一次。修复发布产物时递增预发布序号或版本号，不覆盖已发布的附件。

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

Windows 安装器创建开始菜单和桌面快捷方式，卸载时保留用户数据。`Portable` 不写安装目录，但仍使用同一用户数据目录。Linux 提供 AppImage、deb 和 pacman 包。Debian 包会声明 Electron 运行所需的系统依赖。

## Release 正文

正文直接从 `CHANGELOG.md` 对应版本的段落生成，工作流用 `gh release create --notes-file` 读取。写变更时分三类：新增、修复、破坏性变更。

## 回滚

不要复用已发布的版本号或 tag。停止分发有问题的 Release，并发布递增版本：

```bash
gh release delete vX.Y.Z-alpha.N --yes
git push origin :refs/tags/vX.Y.Z-alpha.N
git tag -d vX.Y.Z-alpha.N
```

代码本身有问题就回滚 `main` 后重新打 tag，不要复用已发布的版本号。

## 日常 CI

不带 tag 的 push 与 PR 只跑 [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)：依赖安装、类型检查、Biome、单测、契约校验，加上 Rust/Go 的编译与测试。CI 失败时不进入发布环节。
