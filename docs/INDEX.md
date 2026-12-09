# 文档索引

根目录 [AGENTS.md](../AGENTS.md) 是唯一强制入口。本页只负责导航：`README.md` 讲「是什么、怎么跑」，`docs/` 讲「为什么这么设计、怎么改、怎么发」。

## 该看哪一篇

| 你的目的 | 去看 |
| --- | --- |
| 第一次跑起来 | [README 快速开始](../README.md#-快速开始) 与 [开发指南](guides/development.md) |
| 提 issue、切分支、开 PR、agent 认领与自合 | [贡献指南](../CONTRIBUTING.md) |
| 配置或排查 GitHub 保护规则、机器人身份 | [仓库治理配置](guides/repository-governance.md) |
| 改 UI、加组件 | [DESIGN.md](../DESIGN.md) 与 [前端设计规范](architecture/frontend-design-system.md) |
| 写界面文案、术语取舍 | [界面文案规范](architecture/copy-style.md) |
| 理解进程划分与 R0–R5 | [产品与业务架构](architecture/final-design.md) |
| 理解会话、ACI、双轨编排、Copilot 与桌面拓扑 | [Agent 编排设计](architecture/harness-redesign.md) |
| 理解可观测 Trace、虚拟工作空间、Go 融合与图谱演进 | [Harness 演进蓝图](architecture/harness-evolution-blueprint.md) |
| 理解研判 Harness、X-AlertAgent 四模块与 HITL | [研判 Harness 架构](architecture/investigation-harness.md) |
| 理解领域数据融合与极致思维链（CoT） | [领域数据融合与 CoT 设计](architecture/domain-data-and-cot-design.md) |
| 理解网页采集、多模态编译、离线 OCR 与冷热归档 | [网页采集与多模态归档架构](architecture/crawler-architecture.md) |
| 改态势 / 研判 / 研究三个核心空间，规划批量研究 | [三大核心空间产品设计](architecture/core-spaces-product-design.md#65-科学批量研究边界) |
| 打 tag、发版本、看产物命名 | [发布指南](guides/release.md) |
| 上线前全链路验收规范 | [上线前最终联调验收规范](guides/release-acceptance-spec.md) |
| 上线前最终联调验收报告 | [上线前最终联调验收报告](guides/release-acceptance-report.md) |
| 编译失败、端口占用、窗口打不开 | [排障](guides/troubleshooting.md) |
| 找领域术语定义 | [领域词典 CONTEXT.md](../CONTEXT.md) |
| 找架构决策记录 | [ADR-0001](adr/0001-pure-desktop-orpc-messageport.md) · [ADR-0007 环境变量与 Agent-Native CLI/MCP](adr/0007-env-schema-uds-and-agent-native-cli-mcp.md) |
| 找历史论文、PRD、汇报投影 | [归档说明](archive/README.md) |

## 目录结构

```text
docs/
├── INDEX.md                      # 本页
├── architecture/                 # 定稿架构与设计规范
│   ├── README.md                 # 架构文档导读
│   ├── final-design.md
│   ├── harness-redesign.md
│   ├── harness-evolution-blueprint.md # Trace、虚拟工作空间、Go 融合与图谱演进
│   ├── investigation-harness.md
│   ├── crawler-architecture.md   # 采集、多模态编译、离线 OCR 与 CAS 归档
│   ├── core-spaces-product-design.md
│   ├── copy-style.md             # 界面文案与术语规范
│   └── frontend-design-system.md
├── guides/                       # 开发、发布、排障
│   ├── development.md
│   ├── release.md
│   ├── repository-governance.md
│   └── troubleshooting.md
├── assets/
│   ├── screenshots/              # 界面截图，README 与设计文档共用
│   └── diagrams/                 # 架构图、场景图、基准图
└── archive/                      # 历史材料，只读
    ├── papers/                   # 论文与框架稿
    ├── prd/                      # 各版本 PRD
    ├── meetings/                 # 组会汇报
    └── slides/                   # 汇报投影导出的单页图
```

## 代码目录内的文档

- [contracts/README.md](../contracts/README.md)：JSON-RPC 2.0 契约总纲，改协议先改这里。
- [services/kernel/README.md](../services/kernel/README.md)：Rust 内核的参数、工具与方法清单。
- [services/collector/README.md](../services/collector/README.md)：Go 采集器的配置读取顺序与新鲜度规则。
- [configs/prompts/README.md](../configs/prompts/README.md)：角色 Prompt 的占位符与修改方式。

## 维护约定

- 新文档先判断归属：设计决策进 `architecture/`，操作步骤进 `guides/`，一次性材料进 `archive/`。
- 移动文件时同步改引用。合并前跑一次 `grep -rn "docs/" --include='*.md'` 检查残留。
- 界面截图统一放 `assets/screenshots/`，文件名用 `feat-<space>.png`；同页明暗两版加 `-dark` 后缀。
- 归档材料不修改内容，只补一句来源与时间的说明。
