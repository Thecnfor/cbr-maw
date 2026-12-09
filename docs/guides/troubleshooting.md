# 排障

按现象找条目。每条先给判断依据，再给处理动作。

## 启动即退出：`缺少内核可执行体`

桌面端 `utilityProcess` 只读 `build/bin/cbr-kernel`，不替你编译。确认文件存在：

```bash
ls build/bin
```

没有就按 [开发指南](development.md#编译两个-sidecar) 编译。Windows 下文件名要带 `.exe`。

## 内核编译卡很久或报 C++ 错误

DuckDB 以 `bundled` 特性静态链接，第一次编译要编完整个 DuckDB。缺工具链时会在 `duckdb` 的 build script 阶段报错。Linux 装 `build-essential` 与 `clang`，macOS 装 Xcode Command Line Tools，再重试。已编译过的情况下清掉 `services/kernel/target` 会回到首次编译的耗时。

## 页面能开，数据全是空

三种常见原因：

1. 没构建演示库：跑 `pnpm build:demo`，确认 `data/demo/demo.duckdb` 存在。
2. 种子没灌进工作区：`pnpm seed:workspace` 会读 `data/seed/pit_primary_obs.jsonl.gz`。
3. 数据根不对：数据根由 `CBR_DATA_HOME` 指定，未设置时桌面端默认落在 Electron `userData/cbr-maw-data`，CLI 脚本默认用仓库内 `.local-workspace`。若切了数据根，需确认演示库或种子已写入对应目录。

## 桌面端窗口空白

开发态由 `pnpm dev`（`electron-vite dev`）统一拉起渲染层与 Electron 窗口。若出现白屏或「业务中心重启中」，先确认没有残留的 Electron / `cbr-kernel` 进程，再检查终端日志中 `utilityProcess` 是否因缺少 `build/bin/cbr-kernel` 或环境变量异常退出。

## Wayland 下 Electron 闪退

Electron 45 在 Wayland + Vulkan 组合下 GPU 进程不可用。`pnpm dev:desktop` 已经通过 `--ozone-platform=x11` 走 XWayland；如果你手动执行 `electron .`，需要自己加这个参数。

## 契约校验失败

`pnpm verify:contracts` 对比 `contracts/` 下的 Schema、示例与 `contracts/VERSION`。失败通常是改了字段没升版本，或示例里多了 Schema 未声明的键。按输出里给出的文件与字段定位，不要直接改校验脚本。

## 上传或采集显示成功但没有数据

先看服务端日志里 `pit.ingest` 的返回行数。上传、采集、历史档案三条路径都经过 `DataPipeline`，任何一条返回 0 行都说明落库被拒绝。常见原因是把内核派生序列（`term_spread`、`cgb_index` 等）当原始序列提交，内核会以 `E_INVALID_PARAMS` 拒绝。

## 工作区数据库损坏（`Corrupted DICT_FSST` / `database has been invalidated`）

现象：采集落库返回 `E_INTERNAL`，底层信息是 `Corrupted DICT_FSST segment` 或 `database has been invalidated because of a previous fatal error`，之后的态势计算与协同研判都会失败。

处理：内核启动时会对工作区做一次强制 checkpoint，完整读取并重写数据段。命中损坏特征时，内核把 `<workspace>` 与同名 `.wal` 改名为 `<workspace>.corrupt-<时间戳>`，再重建空库，采集与研判随即恢复；旧文件留在数据目录，需要时可由它恢复数据。为避免 DuckDB 1.2 的 FSST 段损坏，新写入统一走未压缩存储：查询语义不变，磁盘占用会上升。

## 安装依赖时 Electron 下载失败

网络受限时给 pnpm 配镜像：

```bash
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
pnpm install
```

`pnpm-workspace.yaml` 里的 `allowBuilds` 已放行 `electron`、`esbuild`、`electron-winstaller`，不需要额外确认构建脚本。

## 改了 Prompt 不生效

Prompt 从 `configs/prompts/` 读取，由 `packages/core` 的编排器在每次运行时加载。确认改的是当前数据根与资源根下的那份文件；桌面端打包后读的是安装目录内的 `resources/configs/`，改仓库文件对已安装的包无效。
