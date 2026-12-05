# 架构文档

这三篇是当前实现的判断依据。改代码前先确认改动是否与它们冲突；冲突时先改文档，再改代码。

- [终稿架构与产品设计](final-design.md)：三进程划分、TypeScript 编排层、R0–R5 协同链、三主体口径、FR-11 行动损失。
- [Agent Harness 重构设计](harness-redesign.md)：纯桌面研究单元底座、ACI 8 动词与 URI、AI SDK v7 + 纯 LangGraph 双轨编排、OpenUI × A2UI 数值引用约束、全 App Copilot、JEV 决策层、半透膜 Brainstorm、独立 Rust/Go Sidecar + Chromium OSINT 沙箱与 GEPA 评测闭环。
- [前端设计与交互规范](frontend-design-system.md)：设计令牌、组件词汇、交互规则、桌面端窗口与安全基线。

## 配图

- [四层架构](../assets/diagrams/arch_simple_4layer.png)
- [R0–R5 协同推演流程](../assets/diagrams/arch_r0_r5_flow.png)
- [架构对齐示意](../assets/diagrams/arch_new_alignment.png)
- [实时抓取边界](../assets/diagrams/realtime_crawl_boundary.png)
- [产品场景](../assets/diagrams/pm_scenarios.png)
- [Harness 价值对比](../assets/diagrams/bench_harness_value.png)

历史汇报投影（含 R0–R5 逐阶段说明、多模态融合、三类决策情境）在 [archive/slides](../archive/slides/)。
