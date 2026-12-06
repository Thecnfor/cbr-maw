# 架构文档

改代码前先确认改动是否与这四篇冲突；冲突时先改文档，再改代码。硬约束以根目录 [AGENTS.md](../../AGENTS.md) 为准，UI 硬规则以 [DESIGN.md](../../DESIGN.md) 为准。

- [产品与业务架构](final-design.md)：进程划分、TypeScript 编排层、R0–R5 协同链、三主体口径、FR-11 行动损失。
- [Agent 编排设计](harness-redesign.md)：研究单元、ACI 工具协议、双轨编排、动态 UI 数值引用约束、全 App Copilot、JEV 决策层、半透膜 Brainstorm、独立 Rust/Go Sidecar 与 Chromium OSINT 沙箱、GEPA 评测闭环。
- [网页采集与多模态归档架构](crawler-architecture.md)：`cbr-collector` 八阶段确定性预处理、桌面端受控 Chromium 沙箱分级协同、本地 UDS 数据面、`cbr-kernel` 离线 ONNX OCR、媒体基调词典聚合与 CAS 冷热归档。
- [前端设计与交互规范](frontend-design-system.md)：设计令牌、组件词汇、交互规则、桌面端窗口与安全基线。
- [三大核心空间产品设计](core-spaces-product-design.md)：态势 / 研判 / 研究的信息架构、论文思想映射与数据增量。

## 配图

- [四层架构](../assets/diagrams/arch_simple_4layer.png)
- [R0–R5 协同推演流程](../assets/diagrams/arch_r0_r5_flow.png)
- [架构对齐示意](../assets/diagrams/arch_new_alignment.png)
- [实时抓取边界](../assets/diagrams/realtime_crawl_boundary.png)
- [产品场景](../assets/diagrams/pm_scenarios.png)

历史汇报投影（含 R0–R5 逐阶段说明、多模态融合、三类决策情境）在 [archive/slides](../archive/slides/)。
