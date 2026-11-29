# ADR-012：去 Material 化 Shadcn 桌面设计系统与 Agent 优先五空间重构

- 日期：2026-11-28 · 状态：✅ 采纳 · 决策人：Lead / 产品负责人
- 相关：[00-设计基线.md](../00-设计基线.md) · [06-设计系统与美学规范.md](../06-设计系统与美学规范.md) · [07-交互与响应式规范.md](../07-交互与响应式规范.md) · [12-v1架构与工程收口清单.md](../12-v1架构与工程收口清单.md)

## 背景

v1 MVP 已跑通三进程内核、权限门卫与全仓门禁，但前端存在四类结构性问题：
1. **信息架构偏传统后台**：侧栏堆叠 13 个平级页面，且仅 4 个主分支挂载在 `AppShell` 内，切入其余 9 页会丢失导航与顶栏；核心「对话式研判」未被置于工作台中心。
2. **动态 UI 未真实上屏**：`SurfaceBridge`（`package:genui`）已建成，但研判页仍在手绘聊天气泡与静态卡片。
3. **双源 UI 与旧状态管理并存**：`packages/design_system` 与 `apps/desktop/lib/app/widgets/`、`lib/app/theme/` 并存；状态仍停留在手写 `AppState` + `AppStateScope`，未迁入 `flutter_riverpod` + MVVM。
4. **Material 3 视觉违和**：`material_ui` 默认圆角与交互惯性难以呈现 Linear / Apple Minimal 工业级金融控制台质感。

## 决策

1. **彻底去 Material 化**：`packages/design_system` 与 `packages/a2ui_catalog` 彻底移除 `material_ui`，全面采用纯 `package:flutter/widgets.dart` 的 `shadcn_flutter`（`^0.0.55`）作为 UI 底座；`apps/desktop` 根应用改为 `ShadcnApp.router`。
2. **A2UI 布局容器自研**：替换 `genui` 内置 `BasicCatalogItems.column/row/card/list/tabs`（其内部强依赖 `flutter/material.dart`），保留其 `dataSchema` 与线格式兼容性，以纯 Widget / `shadcn_flutter` 实现对应容器。
3. **无边框一体顶栏与融合美学**：采用 `window_manager` 自定义 44dp 无边框一体顶栏（Windows/Linux 右侧原生比例三键、macOS 左侧交通灯留白），融合 Zinc 三层中性灰阶、1px hairline 描边、WCAG 2.2 AA 实算对比度与 `google_fonts`（Inter tabular figures + JetBrains Mono）。
4. **Agent-First 五空间信息架构**：启动默认进入 `/investigation`（研判工作台），左侧可折叠导航收拢为「研判 / 态势 / 证据与风险 / 数据与记忆 / 系统」5 个一级空间，全路由共享同一响应式外壳，旧深链全部保留 redirect 兼容。
5. **官方 MVVM + Riverpod 3 分层**：彻底迁入 `flutter_riverpod`（`ProviderScope` + `Notifier`/`AsyncNotifier` `view_models/` + 纯展示 `views/`），保留 `core/`、`data/`、`agents/` 稳定内核不动。
6. **可视化与表格栈**：`fl_chart` + `graphic` + `shadcn_flutter` `ResizableTable` + 基于 `package:markdown` AST 的纯 Widget `CbrMarkdown`。

## 后果

### 正面
- 视觉与交互质感对齐 Linear / Apple Minimal / Shadcn 工业级桌面控制台，彻底消除 Material 3 违和感。
- 研判结论全量走 `genui` `Surface` 实时渲染，实现真正的 Agent-Native 工作台。
- 清零 `docs/12` 中 P1-3（Riverpod 迁移）与 P1-5（双源 UI 副本）遗留债。

### 负面 / 必须接受
- `packages/a2ui_catalog` 需自行维护 5 个基础布局容器的纯 Widget 实现。
- 分两阶段推进：阶段一先完成底座、外壳、研判工作台与首次启动向导；阶段二完成其余 4 个空间迁移后彻底删除 `apps/desktop` 中的 `material_ui` 与旧页面。

## 被否决的方案

| 方案 | 否决理由 |
|---|---|
| 继续使用 `material_ui` + `flex_color_scheme` | 无法彻底摆脱 Material 3 视觉与交互惯性 |
| `forui` / `shadcn_ui` 混用 Material 桥接 | 仍保留 `MaterialApp` 祖先或缺少 `ResizableTable` 等桌面重型组件 |
| `fluent_ui` | 偏 WinUI 3 原生风格，与既定 Linear / Apple Minimal 美学不符 |

## 关联决策
- [ADR-002：动态 UI 采用 A2UI](ADR-002-动态UI采用A2UI.md)
- [ADR-005：目标平台与分发](ADR-005-目标平台与分发.md)
