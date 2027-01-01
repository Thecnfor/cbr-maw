# ADR-0005: Zod v4 单源契约与 Sidecar 演进

- 状态：生效；Sidecar 部署位置由 [ADR-0008](0008-cloud-control-plane-client-agent.md) 调整：Collector 保留客户端，Kernel 移至中心数据面

## 决策

1. `packages/contracts`（Zod v4）是跨语言契约的唯一真源；`contracts/**/*.schema.json` 由 `z.toJSONSchema()` 自动导出并校验。
2. `SidecarSupervisor` 对外提供基于契约生成的强类型 `KernelClient` 与 `CollectorClient`。
3. `cbr-kernel` 采用「读连接池并发 + 单写者串行」模型，保留黄金哈希向量兼容。
4. `cbr-collector` 专注数据源台账、探测、抓取与 Inbox 清洗；桌面端应用更新统一归口 `electron-updater`。
5. 全仓统一 Sidecar 命名为 `cbr-kernel` 与 `cbr-collector`。
