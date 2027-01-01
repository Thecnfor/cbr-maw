# 架构文档

改代码前先确认改动是否与这四篇冲突；冲突时先改文档，再改代码。硬约束以根目录 [AGENTS.md](../../AGENTS.md) 为准，UI 硬规则以 [DESIGN.md](../../DESIGN.md) 为准。

- [产品与业务架构](final-design.md)：进程划分、TypeScript 编排层、R0–R5 协同链、三主体口径、FR-11 行动损失。
- [Agent 编排设计](harness-redesign.md)：研究单元、ACI 工具协议、双轨编排、动态 UI 数值引用约束、全 App Copilot、JEV 决策层、半透膜 Brainstorm、独立 Rust/Go Sidecar 与 Chromium OSINT 沙箱、GEPA 评测闭环。
- [中心控制面与桌面运行时](cloud-control-plane.md)：rak 统一身份、个人/团队空间与 CBR 项目、远程 ACI、持久作业、证据物流、离线降级、客户端瘦身与 GitHub 更新。
- [科研算力与智能体架构升级设计](research-compute-architecture.md)：导师四个首要问题落点、离线科研评测与在线客户端剥离、客户端 Agent Loop 与 MCP 跨网 ACI、49GB→百 TB 双时态开放湖仓、Agent-Native 四层知识检索、中心 GPU 三层演进路线（含 JEV/Multi-LoRA/前沿神经记忆）、朴赛工作站与三节点 K8s 拓扑及大算力必要性论证。
- [Harness 研究状态与证据上下文](harness-context.md)：ResearchState、EvidencePacket、分层读取、缓存失效、主动预测接口与智能评测。
- [网页采集与多模态归档架构](crawler-architecture.md)：`cbr-collector` 八阶段确定性预处理、桌面端受控 Chromium 沙箱分级协同、本地 UDS 数据面、`cbr-kernel` 离线 ONNX OCR、媒体基调词典聚合与 CAS 冷热归档。
- [前端设计与交互规范](frontend-design-system.md)：设计令牌、组件词汇、交互规则、桌面端窗口与安全基线。
- [三大核心空间产品设计](core-spaces-product-design.md)：态势 / 研判 / 研究的信息架构、论文思想映射与数据增量。

## 配图

- [四层架构](../assets/diagrams/arch_simple_4layer.png)
- [R0–R5 协同推演流程](../assets/diagrams/arch_r0_r5_flow.png)
- [架构对齐示意](../assets/diagrams/arch_new_alignment.png)
- [实时抓取边界](../assets/diagrams/realtime_crawl_boundary.png)
- [产品场景](../assets/diagrams/pm_scenarios.png)

历史汇报投影、论文、PRD 与一次性审计材料放在本地 `docs/archive/`；该目录已被 Git 忽略，不随仓库分发。
