# 文档索引

仓库文档分两层：根目录的 `README.md` 负责「是什么、怎么跑」，`docs/` 负责「为什么这么设计、怎么改、怎么发」。代码模块的契约与内部约定写在各自目录的 README 里，不进 `docs/`。

## 该看哪一篇

| 你的目的 | 去看 |
| --- | --- |
| 第一次跑起来 | [README 快速开始](../README.md#-快速开始) 与 [开发指南](guides/development.md) |
| 改 UI、加组件 | [前端设计规范](architecture/frontend-design-system.md) |
| 理解进程划分、R0–R5 与 A2UI | [终稿架构](architecture/final-design.md) |
| 理解会话、ACI、双轨 Harness、Copilot 与桌面端架构重构 | [Agent Harness 重构设计](architecture/harness-redesign.md) |
| 查 Phase 0 前的 6 个架构暗坑与 Phase 1A/1B 切分 | [Harness 评审修订](architecture/fix.md) |
| 打 tag、发版本、看产物命名 | [发布指南](guides/release.md) |
| 编译失败、端口占用、窗口打不开 | [排障](guides/troubleshooting.md) |
| 找历史论文、PRD、汇报投影 | [归档说明](archive/README.md) |

## 目录结构

```text
docs/
├── INDEX.md                      # 本页
├── architecture/                 # 定稿架构与设计规范
│   ├── README.md                 # 架构文档导读
│   ├── final-design.md
│   ├── harness-redesign.md       # §18 为实施进度（Phase 0–3）
│   ├── fix.md                    # Harness 评审修订
│   └── frontend-design-system.md
├── guides/                       # 开发、发布、排障
│   ├── development.md
│   ├── release.md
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
- 移动文件时同步改引用。合并前跑一次 `grep -rn "docs/" --include='*.md'` 检查残留旧路径。
- 界面截图统一放 `assets/screenshots/`，文件名用 `feat-<space>.png` 形式；同页明暗两版加 `-dark` 后缀。
- 归档材料不修改内容，只补一句来源与时间的说明。
