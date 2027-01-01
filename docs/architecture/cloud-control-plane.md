# 中心控制面与桌面运行时设计

- 状态：目标设计，未实施；裁决见 [ADR-0008](../adr/0008-cloud-control-plane-client-agent.md)
- 范围：身份与空间、远程 ACI、作业与证据、数据归属、离线降级、客户端瘦身、GitHub 更新
- 非范围：知识算法选型、GPU 训练、神经记忆与主动预测优化；研究项见本地 `TODO.md`

## 1. 当前事实与目标边界

当前 `createCoreRuntime` 在桌面 utilityProcess 中同时启动 Kernel/Collector、Agent、研判、监控、会话、工作区和收件箱。ACI 的 `VerbDeps` 直接依赖 `SidecarSupervisor`、绝对工作区路径、`ProposalInbox` 与嵌套研判器。

目标不是把这个运行时原样搬上服务器，而是按调用者需要的能力拆深模块：

| 能力 | 客户端 Adapter | 中心 Adapter |
| --- | --- | --- |
| 资源读取与检索 | 加密只读缓存、本机实时网页快照 | 公共/私有索引、PIT、ACL、证据物化 |
| 确定性计算 | 不执行 | Rust Kernel 服务 |
| 采集 | Go Collector + Chromium OSINT | 定时采集与校验后的 URL 作业 |
| 工作区与提案 | 离线草稿队列 | 中心项目、文件、审批与知识晋升 |
| 模型与 Agent | ToolLoopAgent、R0–R5、插话、停止、HITL | 模型网关、额度、审计；不托管 loop |
| 长任务 | 保存并恢复 `job_id` | 持久 Job、worker、事件与产物 |

接口是测试面。同一组契约测试必须覆盖本地与远端 Adapter；只增加转发、不收敛路径、权限、句柄和作业语义的层不应保留。

## 2. 拓扑

```text
Electron Renderer
  │ MessagePort（现有 oRPC，不变）
  ▼
utilityProcess / Client Runtime
  ├─ Agent loop + R0–R5 + 本地检查点
  ├─ ACI 本地/远程路由器
  ├─ 离线队列 + 加密只读缓存
  ├─ Go Collector
  └─ Chromium OSINT Bridge（Main / 安全域 B）
          │                         │
          │ OIDC / oRPC / MCP       │ 任意公网网页（受沙箱约束）
          ▼                         ▼
CBR Center
  ├─ TS API & MCP Gateway
  │   ├─ 身份/空间/产品权益/项目 ACL
  │   ├─ 会话/消息/run/审批/审计
  │   ├─ Job/事件/幂等/计量
  │   └─ 模型网关
  ├─ Rust Data Plane
  │   ├─ PIT / 证据 / 数值工具
  │   ├─ 查询规划 / 混合检索 / 图扩展
  │   └─ 时序 / 向量 / 全文 / 图索引
  ├─ Go Collection Workers
  └─ PostgreSQL（cbr schema）+ 对象存储/CAS + 计算节点本地缓存
```

中心初期采用少量模块化服务与受控 worker，不拆微服务，不引入 Kubernetes、Ray 或完整 event sourcing。只有独立扩缩容、故障隔离或团队交付边界出现真实压力时再拆。

## 3. 身份、空间与授权

### 3.1 已经存在的 rak-auth 模型

最新主线已经提供：

- 全局账号，`users.tenant_id` 仅指向个人空间；
- `tenants.type = personal | team` 与唯一个人空间；
- `memberships`、团队邀请、owner/admin/member；
- 带 `tid/uid/scope` 的短期 JWT 与 JWKS；
- `products`、`product_plans` 与按产品配额覆盖。

CBR 不重复建设这些表。`cbr` 产品登记、套餐码和配额键由 CBR 提供语义，rak-auth 保存产品开通与归属。

### 3.2 CBR 资源层级

```text
rak tenant（personal / team，成员与权益边界）
  └─ cbr project（继承团队成员，可用项目 ACL 收窄）
       ├─ session / run / message / checkpoint
       ├─ evidence_ref / artifact / workspace file
       ├─ job / approval / export / experiment
       └─ proposal / publication
```

强制规则：

1. 服务端先验证账号有效、rak 空间 membership 有效、`product_plans(cbr)` 可用。
2. 团队项目先验证团队成员，再应用项目 ACL；项目权限不能替代成员身份。
3. 公共语料不依赖项目 membership，但仍需产品开通与数据许可。
4. `tenant_id` 来自已验证的当前空间，不接受模型或请求体任意指定。
5. `as_of / pit_strict / role_id / session_id` 由可信运行上下文注入；历史研究不能通过修改请求绕过。
6. 缓存、对象 key、检索过滤、审计与作业使用同一组 `tenant/project/subject`。

### 3.3 桌面 OIDC 与 CBR 凭证

桌面端使用 Authorization Code + PKCE public client，回调采用自定义协议或 loopback；refresh token 经 Electron `safeStorage` 加密保存，access token 只留内存。

需要补齐一个明确的兑换步骤：

```text
Hydra 登录 / refresh
  → 获得 OIDC 身份（sub / uid，视实际 ID Token claims）
  → 选择 rak 个人或团队空间
  → CBR/Auth 兑换端点验证身份、membership、product entitlement
  → 签发 aud=cbr-api、scope 最小、短 TTL、绑定 tid/project context 的 CBR 凭证
```

现有 rak-auth `/api/ui/session-token` 依赖 `RAK_SESSION` Cookie，签发的 JWT 没有 `aud`，并携带 rak 管理权限并集；它不能直接作为桌面公共 client 的最终 CBR 工具凭证。具体由 rak-auth 扩展 audience/scope 兑换，还是由 CBR 用服务身份完成兑换，在实施前按 rak-auth 契约评审决定；不得让 CBR 自行解析未验签 token 或复制 membership 真源。

## 4. 模块深化

### 4.1 ResearchResource

统一 `series / ev / kb / mem / wiki / bb / ws / web / run / view` 的读取、切片、游标、PIT、权限与来源。调用方不再接触 Kernel 进程、绝对路径或 SQL。

- 小结果返回类型化内容；
- 大结果返回 `handle + summary + cursor`；
- 不可信网页保留 `untrusted` 与隔离标记；
- 缺失数据返回 `E_DATA_MISSING`，不补默认值。

### 4.2 DeterministicCompute

覆盖序列、CFSI、风险指标、统计评测等确定性工具。小计算同步执行；全库回测、批量评估和大型特征构建转为 Job。数值结果由 Rust 生成证据 ID、输入哈希、`as_of`、数据版本和血缘。

### 4.3 CollectionService

客户端与中心共用采集结果信封，但部署策略不同：

- 客户端：用户主动 URL、动态页面、本机登录态、断网实时研究；
- 中心：`sources.json` 台账、定时保鲜、经校验和配额后的 URL 任务；
- 中心禁止访问内网地址、链路本地地址和非必要协议，重定向逐跳复核；
- 所有外部内容按不可信输入处理，不直接写正式知识库。

### 4.4 ResearchState

会话、消息、run 事件、检查点、审批、工作区文件与实验记录以中心为权威。客户端离线队列只追加本地事件，使用 `client_event_id`、`session_id`、`base_version` 和幂等键同步。

首版不做多人实时共同编辑。消息分支、编辑历史与版本选择沿用显式领域模型，不引入 CRDT。

### 4.5 ProposalAndApproval

`propose`、组织知识晋升和高风险动作由中心保存状态与审计。人工审批可来自桌面当前 run 或项目成员界面；审批绑定动作参数摘要、`action_id`、风险级别、有效期和操作人。客户端断开不等于批准或取消。

## 5. MCP 与 oRPC 的分工

| 通道 | 用途 | 不承担 |
| --- | --- | --- |
| MCP Streamable HTTP | `find/read/fetch/note/cite/propose/ask_human/investigate` 等 Agent 工具、工具发现、资源句柄 | 账号管理、复杂表格查询、文件分片、套餐管理 |
| oRPC over HTTPS | 登录态兑换、空间/项目、会话同步、审批、Job、设置、上传下载、诊断 | 代替标准 Agent 工具协议 |
| MessagePort | Renderer ↔ 本地 utilityProcess | 直接暴露公网或绕过 utilityProcess 门卫 |

MCP 工具返回统一错误种类、是否可重试与修正建议。工具 Schema 不暴露由 Harness 注入的权限和 PIT 字段。MCP 协议会话恢复按实际采用的规范版本验证，不能把旧版 `Mcp-Session-Id`/SSE 重放能力当作新传输的保证；可靠恢复仍依赖持久 Job 与事件游标。

## 6. Job、事件与文件

以下操作必须是 Job：批量采集、文档摄入与索引、全库特征/回测、批量评估、归档压缩、大型导出、模型批量任务。

```text
queued → leased/running → succeeded | failed | cancelled
                  └→ waiting_input（需要审批，可选）
```

Job 记录：`job_id / tenant / project / idempotency_key / type / params_hash / data_version / attempt / lease / fencing_token / cursor / result_handle / error / timestamps`。

- 至少一次执行 + 幂等去重，不承诺外部副作用 exactly-once；
- worker 心跳、租约和 fencing token 防止过期执行者覆盖新结果；
- 取消是协作式；客户端断连不自动取消中心 Job；
- SSE 只是通知，重连后先拉 Job 快照和事件游标；
- 上传下载走专用对象存储/受控 URL 或分片通道，不以 oRPC JSON 承载大文件；
- 产物校验 SHA-256、大小、所有者与保留级别，跨项目读取重新授权。

首版用 PG 事务/outbox + worker 即可。出现跨服务长补偿、复杂定时与人工等待恢复后，再评估 Temporal。

## 7. 数据所有权

| 数据 | 权威位置 | 客户端 |
| --- | --- | --- |
| 账号、空间、成员、套餐 | rak-auth | 只存短期空间与权益快照 |
| 项目、ACL 映射、会话、消息、审批、Job | CBR PG | 加密缓存 + 离线队列 |
| 原始网页、文档、附件、导出、CAS | 对象存储/CAS | 显式暂存与按需缓存 |
| PIT 时序、证据、统计结果 | Rust 数据面 / PG 元数据 | 只缓存授权切片 |
| 向量、全文、图索引 | 中心派生索引 | 不部署 |
| 模型权重、LoRA、评测集 | 中心模型/实验存储 | 不随应用分发 |
| 模型 API Key | 平台网关或本机 safeStorage | 自有 Key 不上传 |

公共语料与私有数据共享物理索引，但查询必须在存储层前置过滤，不允许“先检索后过滤”造成侧信道或缓存泄漏。删除、撤回、修订和权限变更必须使相关缓存失效；具体数据格式与引擎选型在真实数据盘点后决定。

## 8. 离线与恢复

中心不可达时：

- 可运行本地 Agent loop、R0–R5、对话、草稿和 Go/Chromium 实时采集；
- 模型使用用户自有 provider Key；
- 远程数据、计算、图和中心 Job 返回明确的不可用错误；
- 不启动本地 Kernel、图谱或全量数据库；
- 离线快照与事件暂存本机，等待用户选择上传项目或同步。

授权宽限由服务端下发并签名/可验证，默认目标 24–72 小时内 configurable。吊销、移出空间、停用账号与权益到期在下次联网时立即生效；本地时钟或缓存不能延长已明确失效的授权。

## 9. 客户端瘦身与更新

目标安装包：

- 保留 Electron、React、core TS、Go Collector；
- 移除 `cbr-kernel`、DuckDB/LanceDB/SurrealDB、ONNX 与随包 embedding/OCR 模型；
- 使用轻量 SQLite/加密缓存保存会话队列和最近证据，不建立第二套数值权威；
- 开发环境不再要求 Rust 工具链；中心镜像单独构建 Kernel。

GitHub Releases 作为唯一发布源：

- electron-builder 配置 GitHub provider；打包使用 `--publish never` 生成 `latest*.yml` 与 blockmap，再由 CI 用 `gh` 上传全部更新资产；
- stable/prerelease 使用不同 channel；灰度通过 `stagingPercentage`，按持久安装 ID 稳定分流；
- NSIS、macOS 更新包和 AppImage 使用差分；portable 不支持自动更新，deb/pacman 走包管理器或手动安装；
- assisted NSIS 与主 NSIS 不得互相覆盖 `latest.yml`；不需要更新通道的变体关闭元数据；
- 更新失败保留当前版本，提供重试与手动下载，不把 SHA-512 等同发布者签名；
- 暂无证书期间只允许受控测试，公开分发前补齐 Windows 签名与 macOS 签名/公证；
- 无 CDN 时不增加镜像抽象；根据真实网络失败数据再决定是否把 GitHub 作为源站、CDN 作为下载镜像。

## 10. 纵向交付切片

1. **认证与契约**：完成 OIDC 全链、public client 配置、CBR audience/scope、空间映射与产品登记；契约增加中心错误、身份上下文、Job 和句柄。
2. **远程只读闭环**：`find/read/series/小计算` 经 MCP 到中心；同一 ACI 接口保留本地采集与本机资源；加密缓存仅做授权加速。
3. **作业与证据物流**：中心采集/摄入/大计算 Job、幂等、事件游标、取消、产物上传下载；客户端可重连恢复。
4. **中心研究状态**：项目、会话、消息、检查点、审批与实验记录同步；离线队列和冲突语义通过故障测试。
5. **移除本地 Kernel**：切换全部数据/计算调用，删除打包与开发依赖，验证安装包、启动和远程延迟。
6. **更新支线**：可与上述并行，先产出更新元数据与测试通道，再灰度。

每个切片都必须保持“缺失显式失败、LLM 不产数值、PIT 不泄漏、默认拒绝、证据可回溯”。

## 11. 上线验收

- 跨账号、跨空间、跨项目、跨角色与缓存键穿透均被拒绝；
- 伪造 `tid/uid/as_of/role_id` 不能改变服务端授权与 PIT；
- token audience/scope 错误、过期、吊销和 refresh 重放有明确结果；
- 断网、DNS 失败、TLS 失败、401/403、中心 5xx 不混为同一种“离线”；
- 离线事件重复提交不产生重复消息、作业或证据；
- 作业执行中断、worker 接管、取消和重连不会出现双写或旧 worker 覆盖；
- 上传哈希不匹配、越权下载、跨项目句柄与恶意文件被拒绝；
- 应用重启后 run 状态如实标为中断/可续跑，不显示虚假的“仍在执行”；
- GitHub 三平台真实升级、失败回退、灰度命中与更新元数据完整。
