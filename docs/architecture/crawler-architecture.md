# 网页采集、多模态预处理与跨语言归档架构

适用范围：`services/collector`（`cbr-collector`）、`services/kernel`（`cbr-kernel`）、`apps/desktop/src/main/osint-*`（Electron 安全域 B）、`packages/core/src/aci` 与 `packages/contracts` 跨进程契约。

核心定位：确定性、全格式采集与预处理底座。采集管线作为内部确定性工具运行，不调用 LLM、不持有模型密钥，自动覆盖内置权威政策文档、媒体基调资讯流与市场定量台账，将 HTML、API、PDF（含本地离线 OCR）、Office 表格等多模态原始材料转化为可分片、强溯源、防未来泄漏（PIT）的结构化文档与时序数据，经本地鉴权 UDS 交由 `cbr-kernel` 完成二次加工、冷热归档与数据库整理。

## 1. 职责切分与架构红线

### 1.1 三端职责边界

1. **`cbr-collector`（Go）**：负责网络节流、条件缓存请求、编码探测、DOM 降噪、隐藏注入剥离、二维表格展开、电子版 PDF / DOCX / XLSX 解析与 Markdown/JSON 结构化预编译。纯 Go 无 CGO 单文件构建，不链接数据库驱动。
2. **Electron 安全域 B（`persist:osint` 受控浏览器）**：由主进程 `mainHostRouter.osint` 通过 oRPC `MessagePort` 向 `utilityProcess` 提供 `sessionFetch`、`renderBundle` 与 `openLogin`。仅用于动态前端渲染、CDP XHR JSON 捕获与用户个人合法账号的隔离登录态承载；零 preload、无内部业务 IPC，导出的原始 DOM 与 XHR JSON 交回 `cbr-collector` 统一走 `crawl.transform` 编译。
3. **`cbr-kernel`（Rust）**：作为 DuckDB 与 LanceDB 的唯一写者，经本地鉴权 UDS（`AF_UNIX`）或 stdio 接收 `cbr-collector` 产出的原子 Spool 包，执行按页离线 ONNX OCR、三级去重与修订版本链构建、媒体基调词典定量核算、面包屑切块、本地向量化、CAS 冷归档与读写分离并发查询；零外部网络访问。

### 1.2 四条硬性红线

- **不伪造数据与时点**：提取不到发布时点时 `publish_time` 为 `null`（绝不用抓取时刻冒充发布时点），`pit_grade` 标为 `unverified_publish_time`；表格缺失占位符（`--`、`N/A`、`暂无`）一律记 `null`，不补 `0` 或插值。
- **LLM 不产数值，OCR 数值不直写核心时序表**：正文抽取、表格对齐、媒体基调打分全部采用确定性算法；扫描页与图片经 OCR 识别出的内容强制标记 `modality_origin = "ocr_derived"` 并记录 `ocr_confidence`，仅进入 `documents`、`doc_tables`、`kb_chunks` 供检索核查，严禁自动写入 `series_obs`。
- **合规抓取，零指纹欺骗与零验证码绕过**：复用桌面端原生 Chromium 协议栈与每主域名独立节流（默认间隔 ≥ 2s 加微抖动），不注入篡改浏览器指纹的欺骗脚本，不求解、点击、等待或绕过任何 CAPTCHA、Turnstile 或反机器人挑战。命中挑战门禁立即中止，如实返回 `restricted`（`E_SOURCE_UNAVAILABLE`）或 `need_login`（`E_NOT_AUTHORIZED`）。
- **外部内容强隔离**：所有外部网页与附件标记 `untrusted: true`，DOM 层剥离 `display:none` / 零字号等隐藏诱导文本，读取层包裹 `<untrusted_extract>` 边界并触发 ACI 外发审批升级。

## 2. 内置数据来源矩阵

`configs/sources.json` 按 `category` 统一编排三大内置数据域：

| 数据域 | `category` | 代表性来源 | 载体格式 | 入库策略 |
| --- | --- | --- | --- | --- |
| 权威政策与监管公告 | `policy_doc` | 中国人民银行、国家外汇管理局、中国证监会、国家统计局、中国货币网、美联储、欧洲央行、日本央行、国际清算银行（BIS）、IMF | HTML 列表 + 正文 + PDF/XLSX 附件 + RSS | 增量水位巡检，归入 `permanent_corpus` |
| 媒体基调资讯流 | `media_tone` | 东方财富宏观/外汇要闻、财联社/新浪公开电报、证券时报、WSJ Markets、CNBC、MarketWatch | RSS/XML + JSON API + HTML | 按 `18:00 +08:00` 交易日切与 SimHash 簇去重聚合 `mediatone_daily` |
| 市场与宏观定量台账 | `timeseries` | 权益与波动率、中美国债收益率、宏观月频指标、人民币在岸/离岸汇率与 Shibor | HTTP JSON / CSV | 主备切换与五态探测，经 `pit.ingest` 写入 `series_obs` 并重算派生序列 |

## 3. 渐进式三级采集路由

```mermaid
flowchart LR
    URL["待采集 URL / 台账源"] --> S1["静态引擎（cbr-collector）<br/>HTTP/2 · 条件缓存 · SSR 直提"]
    S1 -->|"正文或结构化数据完整"| COMP["八阶段确定性预处理器"]
    S1 -->|"同分区授权会话请求"| S2["受控分区网络直取（mainHostRouter.osint.sessionFetch）"]
    S2 -->|"返回 JSON / SSR HTML"| COMP
    S1 -->|"纯前端空壳 need_render"| S3["受控无头 Chromium（mainHostRouter.osint.renderBundle）<br/>并发上限 2 · 超时 20s 销毁"]
    S2 -->|"需前端渲染"| S3
    S3 -->|"outerHTML + CDP XHR JSON"| COMP
    S1 & S2 & S3 -->|"命中登录墙 need_login"| LOGIN["人工确认后打开隔离登录窗<br/>（分离 CDP）"]
    S1 & S2 & S3 -->|"命中人机验证或访问限制"| STOP["立即中止并上报 restricted"]
```

## 4. 多模态预处理与本地离线 OCR

### 4.1 八阶段确定性编译流水线（`services/collector/internal/extract`）

1. **编码探测与控制符清洗**：自动识别 UTF-8 / BOM / GB18030 / GBK / Big5 / Shift-JIS，剥离零宽与不可见控制符。
2. **格式路由**：分发 HTML、SSR 内嵌 JSON（`__NEXT_DATA__` / `__NUXT__` / `ld+json`）、RSS/Atom、`.docx`（OOXML 标准解压）、`.xlsx` 与 `.pdf`。
3. **四级时点提取**：按台账声明字段 → 页面结构化元信息（`article:published_time` / 政务 `PubDate`）→ 正文发布行正则 → 缺失置 `null`（`unverified_publish_time`）。
4. **反注入降噪**：剔除脚本、导航栏、广告容器及隐藏样式节点。
5. **章节树构建**：按标题层级切分 `sections[]`，记录起止行号与字符数。
6. **二维表格展开**：展开 `rowspan` / `colspan`，识别表头单位提示 `unit_hint`，小表内联 GFM，大表输出强类型 `tables[]` 结构与正文首屏预览。
7. **引用式链接折叠**：正文链接替换为紧凑编号 `[L1]`，URL 收敛至文末链接字典，节省模型上下文预算。
8. **PDF 按页分流**：单页可见字符充足时直接提取原生电子文本（`digital_native`）；无文字层的扫描页登记 `ocr_pending` 随 Spool 移交 `cbr-kernel`。

### 4.2 本地离线 ONNX OCR（`services/kernel/src/ocr.rs`）

- 复用 `cbr-kernel` 进程内共享的 ONNX Runtime（`ort` `Environment`），从 `CBR_MODEL_DIR/ocr`（或 `<workspace>/models/ocr`）离线加载轻量 PP-OCRv4 检测、方向分类与中英数识别模型。
- 按文本框几何坐标行聚类还原段落与表格，低置信度字符原位标记 `[?]`，并在 ACI `read` 返回中附带 `[OCR识别文本, 置信度=...]` 提示。

## 5. 跨进程通信协议与线上库结构

### 5.1 契约单源与本机 UDS 数据面

- **契约真源**：全部请求/响应参数在 `packages/contracts/src/sidecar.ts`（Zod v4）定义，`pnpm contracts:sync` 导出 `contracts/generated/*.params.schema.json`，`pnpm verify:contracts` 校验一致性。
- **鉴权 UDS 通道**：`CoreRuntime` 启动时生成 256-bit 随机 `ipc_auth_token`，通过 stdio `initialize` 分别下发给 `cbr-kernel` 与 `cbr-collector`。`cbr-collector` 连接 `rust_uds_path`（权限 `0600`）后首帧发送 `internal.auth`，鉴权通过后流式调用 `crawl.watermarks` 与 `doc.ingest`。
- **原子 Spool 交换**：大体积正文与附件原件按 `.tmp` → `fsync` → `rename` 写入 `<data_home>/spool/`，`cbr-kernel` 校验 `bundle_sha256` 后完成入库与 CAS `.zst` 压缩归档（`<data_home>/archive/cas/`）。

### 5.2 DuckDB 存储与读写分离

- **核心表**：`documents`（含 `publish_time`、`available_at`、`pit_grade`、`modality_origin`、`ocr_confidence`、`simhash64`、`prev_doc_id`、`cas_sha256`、`retention_tier`）、`document_sources`、`doc_sections`、`doc_tables`、`mediatone_daily`、`crawl_state`，以及带时点与模态元信息的 `kb_chunks`。
- **读写分离**：单写者互斥连接串行执行 `doc.ingest`、`pit.ingest`、`db.write`、`archive.compact`；只读克隆连接并发服务 `db.query`、`kb.search`、`doc.read`、`mediatone.compute`、`cfsi.compute` 与 `tools.invoke`。
