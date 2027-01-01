# ADR-0008：rak 统一身份下的中心算力与客户端 Agent 控制面

- 状态：已裁决，未实施
- 日期：2026-12-13
- 关联：ADR-0001、ADR-0002、ADR-0005、ADR-0007；rak ECOSYSTEM.md、ECO-ADR-0018

## 背景

CBR-MAW 当前把 Agent loop、R0–R5、会话、工作区、Kernel、Collector 与检索索引放在桌面端。数据规模增长、共享语料、中心 GPU 与外部用户分发要求把共享数据和重计算移到中心，同时保留桌面端的页面上下文、本机采集、密钥与人工审批。

rak-auth 最新主线已提供全局账号、个人/团队空间、`memberships`、邀请、产品登记与 `product_plans`。CBR 作为 rak 生态产品接入，不另建账号、组织、成员、套餐或 API Key 真源。

## 决策

### 1. 产品与空间

- 产品码登记为 `cbr`，与 `cross` 等产品并列；产品开通、套餐归属与配额复用 rak-auth。
- rak-auth `tenant` 表示个人或团队空间，是成员、产品权益与租户数据隔离边界。
- CBR `project` 位于 rak 空间之内，承载研究会话、证据、作业与产物。团队成员默认继承项目访问；项目 ACL 只能在有效团队成员身份上收窄或细化，不能授予非团队成员访问。
- 个人空间中的项目仅本人可见；团队知识经提案、核验与批准后进入团队知识层。
- Agent 的 `regulator / institution / investor` 是研究视角和工具权限，不映射为 rak 的 `owner / admin / member`。

### 2. 运行位置

- 客户端保留 `ToolLoopAgent`、探索轨道、R0–R5、批量回测与论文消融。
- 客户端保留 Go Collector 与 Electron 安全域 B，用于灵活实时采集和本机登录态；不保留 DuckDB、LanceDB、SurrealDB、ONNX 与 Rust Kernel。
- 中心采用 TS 控制面 + Rust 数据面 + Go 采集面：
  - TS：认证后的产品 API、MCP、会话/项目/审批/作业、模型网关、计量与审计；
  - Rust：PIT、证据、确定性计算、查询规划、混合检索、图扩展与索引；
  - Go：固定台账源、定时采集和校验后的 URL 任务。
- 中心不启动用户的聊天 Agent loop，也不接管 R0–R5 图执行。

### 3. 协议与传输

- Renderer 与本地 utilityProcess 继续使用 oRPC `MessagePort`；桌面安全基线不变。
- CBR 中心直接提供标准 MCP Streamable HTTP 工具面，oRPC 提供产品 API。不使用已弃用的 go-kernel。
- 每次 MCP/API 调用都在服务端依据凭证、空间成员、项目 ACL、产品权益、角色与 PIT 重新授权。`tenant_id / user_id / role_id / as_of / pit_strict` 不由模型自报。
- Hydra/OIDC 负责桌面用户认证与 refresh；CBR 不保存统一登录中心密码，不在客户端保存 client secret。
- CBR 业务凭证必须限定 `aud=cbr-api`、最小 `cbr:*` scope、短 TTL，并与当前 rak 空间绑定。现有无 `aud` 的 rak-auth 管理权限并集 JWT 不得直接作为 CBR 工具凭证。
- 服务间调用使用独立服务身份、限定 audience 和短时效凭证，不透传用户访问令牌。

### 4. 状态、作业与证据

- 中心是会话、消息、run 事件、工作区文件、审批、决策卡、实验记录和审计的权威。
- 客户端保存加密缓存、未发送草稿与离线事件；恢复后按幂等键同步。首版不迁移既有本地工作区。
- 客户端 run 在本机执行并持久化检查点。应用退出、睡眠或断网会中断模型 loop；重启后从检查点继续，不宣称中心存在另一个持续运行的 loop。
- 中心采集、建索引、摄入、导出与重计算等长任务使用持久化 Job、幂等键、事件游标、心跳与取消。SSE 只用于通知，恢复以 Job 与事件日志为准。
- 大结果只返回句柄、摘要与游标；文件经对象存储/CAS 和受控上传下载通道传输并校验 SHA-256。
- 客户端离线采集先存为本机临时快照；显式上传到项目并经中心校验、解析后才成为正式证据。

### 5. 数据与知识

- PG 存 `cbr` schema 的项目、会话、作业、权限映射和证据元数据；对象存储/CAS 存原始文件、快照和产物；Rust 计算节点管理时序、向量、全文与图索引。
- 公共语料与租户私有数据使用共享物理索引，存储层强制 `visibility / tenant_id / project_id / ACL` 过滤。缓存键包含租户、项目、主体、角色、权限版本、`as_of` 与数据版本。
- 自研 CBR 领域服务与检索编排，复用成熟列式/向量/存储引擎，不引入 Milvus，不自研 ANN、SQL 执行器或列式格式。
- 图、向量和全文索引是可重建派生投影，不是原始事实真源。图边与文档版本携带证据、有效时间、可见时间、修订和撤回语义。
- GPU 优先承载 embedding/rerank、OCR、JEV/小模型推理与离线实验。模型权重不存储可删除、可审计的事实记忆。

### 6. 离线与降级

- 中心不可达但公网可用时，客户端可使用自有模型 Key 继续 Agent loop、对话、草稿、本机工作区和 Go/Chromium 实时采集。
- 远程 find/read/compute/graph/中心采集与跨设备同步显式返回 `E_CLOUD_UNAVAILABLE`，不返回伪造数据，不启动本地图谱或全量数据库。
- 离线授权使用短期权益快照；超过宽限、明确吊销、移出空间或切换账号后必须重新联网验证。

## 后果

- ADR-0001 的“不监听本地 HTTP 端口”继续适用于桌面内部通信；新增公网中心服务不改变 Renderer 直连 utilityProcess 的安全边界。
- ADR-0005 中 Kernel/Collector 均随桌面包分发的结论调整为：Collector 随桌面分发，Kernel 由中心承载；契约版本与黄金哈希继续保留。
- 客户端不再要求 Rust 工具链、DuckDB/LanceDB/SurrealDB 与离线 ONNX 模型；中心构建需要独立的 Rust 发布与数据迁移流程。
- 首期按纵向切片交付：认证与空间映射、远程只读能力、作业与证据物流、中心会话/审批、移除本地 Kernel。GitHub 更新独立推进。
- 数据构成、检索算法、神经记忆、GPU 训练与主动预测的后续实验不阻塞本期基础设施闭环。

## 验证基线

上线前必须通过跨空间/跨项目越权、公共/私有缓存隔离、PIT、令牌 audience/scope、吊销、断网降级、离线队列幂等、中心作业重连、应用重启续跑、上传哈希与审计测试。性能与智能优化另建可消融评测基线。

## Spike 记录（2026-12-13）

基于 rak-auth `5b304504024b4a0e47425facadc293824c04d16a` 与 rak-ui `086a90a05e722108f01925d2d9d048eb1bb6dec5` 的一次性本地环境：

- 已实测 Hydra v26.2.0 discovery：S256、refresh token、`token_endpoint_auth_method=none`。
- 已实测 public client、`cbr-maw://auth/callback`、授权码 + PKCE + id_token + refresh token 及刷新轮换。
- 已实测 rak-auth 注册、邮箱验证、个人空间、创建团队、membership 校验、`X-Tenant-Id` 换取团队上下文 JWT，以及 rak-ui 登录进入 `/console`。
- 未验证：真实 Hydra 登录/同意页全链、Hydra token 到 CBR 业务凭证的兑换、`aud=cbr-api` 与最小 scope、refresh 后业务会话续期、生产公网回调与登出。
