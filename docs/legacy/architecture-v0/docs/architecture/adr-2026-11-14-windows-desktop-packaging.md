# ADR-2026-11-14 · Windows 桌面版打包形态

- 状态：**已接受（实施中）**
- 决策人：项目负责人
- 影响范围：`src/cbr`（路径根化、LLM 模式）、`apps/web`（静态导出）、`apps/dashboard-kit`（新增）、`packaging/`（新增）、`.github/workflows/desktop-windows.yml`（新增）

## 1. 背景

系统当前形态是「FastAPI（`/api/*`）+ Next.js BFF（`apps/web`）+ Streamlit 回退 UI」，需要用户自行准备 Python/Node 环境并按 README 手动安装。目标是把整套系统变成**可在 Windows 上直接安装运行的单机软件**：不部署服务端、不依赖运维、安装即用。

关键事实（实测，非估计）：

| 事实 | 证据 |
|---|---|
| 一次 collaborative 全流程（3 角色 × R0–R5，91 条 trace）在确定性 LLM 下耗时 **383ms**，单阶段最大 124ms | `artifacts/traces/stream-0337dde52ffc/*.jsonl` 的 `latency_ms` / `ts` |
| 决策过程**不训练模型**：`load_precomputed()` 直接查 `signals.parquet` | `src/cbr/data/provider.py:146-159`、`src/cbr/models/signal.py:394-412` |
| `/api/health` 会以**写模式**打开 PIT 库 | `src/cbr/api/main.py:280` → `src/cbr/ingest/runtime.py:56` → `src/cbr/data/pit_store.py:105`（`mkdir` + `duckdb.connect(read_only=False)`） |
| `ROOT` 由 `__file__` 推导，散落在 12+ 处 | `src/cbr/config.py:21`、`service.py:54`、`api/main.py:67`、`data/pit_store.py:108/551`、`judgment/*`、`verification/trace.py:41`、`orchestration/orchestrator.py:404`、`agents/prompts.py:24`；`ingest/agent.py:408` 还是 CWD 相对 |
| `apps/web` 依赖仓库外 5 个包（210KB 源码） | `apps/web/package.json:16-19`，`link:@dashboard-kit/*` → `/mnt/shared/XRAK/product/templates/dashboard-kit` |
| `pyarrow` 未在任何依赖清单中，但 parquet 是唯一数据格式 | `requirements.txt`（已补）、`data/samples/*.parquet`、`artifacts/models/**/signals.parquet` |
| 静态导出已有先例 | `web-next/next.config.ts`（`output:"export"` + `basePath:"/ui"`）、`src/cbr/api/main.py:449-452` |

由此得到两条结论：

1. **端到端延迟由 LLM 网络往返决定**，Python 数值计算不是瓶颈 → 用重写语言换性能的收益接近 0。
2. 用户可感知的痛点是**体积、启动时间、安装与离线可用性**，这三项主要由打包形态与依赖预算决定。

## 2. 决策

**D1 形态**：原生桌面外壳（`packaging/tauri/` Tauri 2 为 CI 通道，本机缺失 MSVC/Rust 时 `build_windows.ps1` 自动选用 `.NET 8` 单文件 WebView2 外壳 `packaging/shell-dotnet/`，仅承担窗口/托盘/单实例/拖拽投喂与进程守护）+ PyInstaller one-dir sidecar（`cbr-server.exe`，FastAPI）+ Next 静态导出产物由 FastAPI 同源托管。**不重写业务核心**。

**D2 两个根**：只读资源根 `CBR_HOME`（安装目录）与可写根 `CBR_DATA_HOME`（`%LOCALAPPDATA%\CBR-MAW`）。所有路径经 `src/cbr/paths.py` 解析，`src/cbr` 内不再出现 `parents[`。

**D3 LLM**：产品运行时只用真实 DeepSeek API（`llm.allow_mock=false`），缺 key 或初始化失败**直接报错**，不得静默回退。`MockLLM` 仅作为测试替身保留。Key 存 `%LOCALAPPDATA%\CBR-MAW\secrets\`（DPAPI 加密），首启向导内联校验（`GET /user/balance` + 一次最小 chat）。

**D4 能力边界**：**全量**。保留 Streamlit 回退 UI、实时抓取（ingest）、实验脚本；不做本地模型。

**D5 构建车道**：源码在 Linux 开发与测试；**Windows 出包唯一合法通道是 Windows**（PyInstaller 不能交叉编译，Tauri 交叉编译到 Windows 不可行），由 `.github/workflows/desktop-windows.yml`（`windows-latest`）产出安装包并跑冒烟。

## 3. 备选方案与取舍

| 方案 | 说明 | 结论 |
|---|---|---|
| A（采纳） | Tauri + Python sidecar + 静态 UI | 复用 100% 业务代码与测试；安装包 ~150–220MB（slim）/~450MB（full）；冷启动 2–3s |
| B | 外壳 + Python + Node(BFF) 双运行时 | 改动最小但多一个运行时和进程管理面，安装包 +80MB，无收益 |
| C | 全 Rust 重写（polars/duckdb-rs/ONNX/axum） | 30.5k LOC + 312 测试重建，3–4 个月；数值口径漂移会破坏论文可复现性；延迟收益≈0 |
| D | 先 A 再用 PyO3 下沉热点 | 保留测试与编排层，只为真实热点付代价；作为 A 之后的可选演进 |

## 4. 运行契约

```
cbr-server --host 127.0.0.1 --port 0 --token <uuid>
  → stdout 单行 {"event":"ready","port":<int>}
  → SIGTERM / stdin EOF 干净退出
```

- 只绑回环地址；`token` 用于 `/api/*` 校验，避免本机其它进程误调。
- 端口 0 = 内核分配，天然规避 8000 被占用。
- 前端通过 `?token=` 注入；WebView 只加载 `http://127.0.0.1:<port>/`。

## 5. 目录布局

```
CBR-HOME (安装目录, 只读)
  cbr-server.exe
  _internal/            # PyInstaller 运行时
  configs/              # 应用/角色/工具/来源配置
  data/samples/         # SYNTHETIC 样例（parquet）
  data/knowledge/       # BM25 索引与语料
  artifacts/models/     # 预置 fusion-xgb-v1 signals.parquet（避免运行时训练）
  webdist/              # 静态导出产物

CBR_DATA_HOME (%LOCALAPPDATA%\CBR-MAW, 可写)
  data/pit.duckdb       # 可写副本（资源根只读时自动改写到此）
  data/inbox/           # 本地增量数据投喂箱（自动清洗写入 PIT 并归档）
  artifacts/traces|explore
  logs/
  secrets/              # deepseek key（DPAPI）
```

## 6. 依赖预算（full 与 slim）

| 组 | 体积 | full | slim |
|---|---|---|---|
| duckdb + pandas + pyarrow | ~200MB | 需要 | 需要 |
| sklearn + scipy + xgboost | ~230MB | 需要（保留训练/实验能力） | 砍掉（`models/learners.py` 惰性导入 + 降级） |
| streamlit + plotly | ~130MB | 需要（回退 UI） | 砍掉（API+SDUI 路径不 import） |

本 ADR 采纳 **full**；slim 作为后续可选项，需要改 `src/cbr/models/learners.py:33` 为惰性导入。

实测（Linux one-dir，`python -m PyInstaller packaging/pyinstaller/cbr-server.spec`）：

| 条目 | 实测 | 说明 |
|---|---|---|
| 整包 | **650MB** | 剔除 `nvidia/nccl`（190MB，CPU-only 不需要）后的结果 |
| `pyarrow/` | 163MB | parquet 读写必需 |
| `xgboost/` | 83MB | 含 `libxgboost.so` |
| `_duckdb.abi3.so` | 65MB | PIT 库 |
| `scipy/` + `streamlit/` + `plotly/` | 41 / 33 / 36MB | full 能力（训练/实验/回退 UI） |
| `webdist/` | 3.6MB | Next 静态导出 |

Windows 包体待 CI 实测（Windows wheel 不含 CUDA 依赖，预计与 Linux 同量级；LZMA 压缩后安装包预计 ~250–320MB）。

## 7. 后果与风险

- 正向：单机可用、免运维、安装包可签名分发；业务代码与 312 项测试基线不动。
- 风险 1：未签名 exe 会被 SmartScreen/Defender 拦 → 需要代码签名证书（EV 或 OV + 信誉积累）；短期在 README 给出「更多信息 → 仍要运行」指引。
- 风险 2：WebView2 依赖 → Win11 内置；Win10 由 NSIS/Inno 引导安装 Evergreen Bootstrapper。
- 风险 3：DuckDB 在 Windows 上被索引/杀软占用 → `${DATA}` 根由用户目录承载，且 health 路径改为只读打开。
- 风险 4：用户机器无网络 → LLM 不可用属预期内失败路径，UI 需明确提示「需要联网 + key」，不得降级成 mock 产出虚假结论。

## 8. 不做的事

- 不做多语言重写（D1/D4）。
- 不含 `data/raw/`（249MB）、`data/custom/`、`data/结构化数据/`（4.3GB）、`data/金融数据.zip`、`data/pit_real.duckdb`、`secrets/`、`.env`、`tests/`。
- 不自动更新（后续版本再评估签名与增量更新通道）。
