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
| 理解中心算力、多租户、远程 ACI、离线降级与客户端瘦身 | [中心控制面与桌面运行时](architecture/cloud-control-plane.md) |
| 理解科研算力升级、跨网 ACI、开放湖仓、Agent-Native 图谱与 GPU 路线 | [科研算力与智能体架构升级设计](architecture/research-compute-architecture.md) |
| 规划 ResearchState、证据包、上下文缓存与主动预测评测 | [Harness 研究状态与证据上下文](architecture/harness-context.md) |
| 理解可观测 Trace、虚拟工作空间、Go 融合与图谱演进 | [Harness 演进蓝图](architecture/harness-evolution-blueprint.md) |
| 理解研判 Harness、X-AlertAgent 四模块与 HITL | [研判 Harness 架构](architecture/investigation-harness.md) |
| 理解领域数据融合与极致思维链（CoT） | [领域数据融合与 CoT 设计](architecture/domain-data-and-cot-design.md) |
| 理解网页采集、多模态编译、离线 OCR 与冷热归档 | [网页采集与多模态归档架构](architecture/crawler-architecture.md) |
| 改态势 / 研判 / 研究三个核心空间，规划批量研究 | [三大核心空间产品设计](architecture/core-spaces-product-design.md#65-科学批量研究边界) |
| 打 tag、发版本、看产物命名 | [发布指南](guides/release.md) |
| 上线前全链路验收规范 | [上线前最终联调验收规范](guides/release-acceptance-spec.md) |
| 编译失败、端口占用、窗口打不开 | [排障](guides/troubleshooting.md) |
| 形式化验证、漏洞挖掘与反例清单 | [formal/README.md](../formal/README.md) · [形式化报告](../formal/REPORT.md) |
| 找领域术语定义 | [领域词典 CONTEXT.md](../CONTEXT.md) |
| 找架构决策记录 | [ADR-0001](adr/0001-pure-desktop-orpc-messageport.md) · [ADR-0007 环境变量与 Agent-Native CLI/MCP](adr/0007-env-schema-uds-and-agent-native-cli-mcp.md) · [ADR-0008 中心控制面与客户端 Agent](adr/0008-cloud-control-plane-client-agent.md) |
| 看论文与基准产物 | [论文工程](paper/README.md) · [基准产物](artifacts/bench/) |
| 查文献、参考文献与团队科研资料 | [文献库](literature/)（`_去重清单.md` 记录内容重复的硬链接组） |
| 找旧版真实数据锚点与语料 | [数据归档](data/README.md) · [语料说明](data/legacy-corpus/README.md) |
| 查旧版配置（collector 兼容回退会读） | [legacy-configs](legacy-configs/) |
| 追溯旧版设计与语义 | [旧版归档](legacy/README.md)：[Python 时代](legacy/python/) · [架构稿 v0](legacy/architecture-v0/) · [Flutter 时代](legacy/flutter/) |

## 目录结构

```text
docs/
├── INDEX.md                      # 本页
├── architecture/                 # 定稿架构与设计规范
│   ├── README.md                 # 架构文档导读
│   ├── final-design.md
│   ├── harness-redesign.md
│   ├── cloud-control-plane.md     # 中心算力、远程 ACI、作业、离线与客户端瘦身
│   ├── research-compute-architecture.md # 科研第一性原理、中心 GPU、湖仓图谱与跨网 ACI
│   ├── harness-context.md         # 研究状态、证据包、上下文缓存与预测评测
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
├── paper/                        # 论文工程（LaTeX/Word/表格宏）与复现脚本
├── artifacts/                    # 基准跑批产物（论文数字的来源）
├── literature/                   # 文献库、参考文献、团队科研资料（第三方，不入库）
├── data/                         # 旧版数据归档
│   └── legacy-corpus/            # 知识库语料、裁判样本、合成夹具
├── legacy-configs/               # 旧版 YAML 配置（collector 兼容回退读取）
├── legacy/                       # 旧版设计与文档归档（只读）
│   ├── python/                   # legacy/python 分支 docs/ 全量导出
│   ├── architecture-v0/          # 更早的架构稿、ADR、旧版 Python 契约
│   ├── flutter/                  # Flutter 时代设计基线、ADR、研究域设计
│   ├── flutter-skills/           # Flutter 时代的 agent skills
│   └── flutter-remember/         # Flutter 阶段的会话记忆
└── archive/                      # 本地内部资料（已忽略，不随 Git 分发）
    ├── papers/                   # 论文与框架稿
    ├── prd/                      # 各版本 PRD
    ├── meetings/                 # 组会汇报与一次性审计材料
    └── slides/                   # 汇报投影导出的单页图
```

## 代码目录内的文档

- [contracts/README.md](../contracts/README.md)：JSON-RPC 2.0 契约总纲，改协议先改这里。
- [services/kernel/README.md](../services/kernel/README.md)：Rust 内核的参数、工具与方法清单。
- [services/collector/README.md](../services/collector/README.md)：Go 采集器的配置读取顺序与新鲜度规则。
- [configs/prompts/README.md](../configs/prompts/README.md)：角色 Prompt 的占位符与修改方式。
- [formal/README.md](../formal/README.md)：Quint/TLA+ 形式化规范、TLC 检查与 trace 对账入口；反例见 [REPORT.md](../formal/REPORT.md)。

## 维护约定

- 新文档先判断归属：设计决策进 `architecture/`，操作步骤进 `guides/`，一次性内部材料进本地 `archive/`；不要在正式导航中链接已忽略的本地文件。
- 移动文件时同步改引用。合并前跑一次 `grep -rn "docs/" --include='*.md'` 检查残留。
- 界面截图统一放 `assets/screenshots/`，文件名用 `feat-<space>.png`；同页明暗两版加 `-dark` 后缀。
- 归档材料不修改内容，只补一句来源与时间的说明；`docs/archive/` 不提交。
