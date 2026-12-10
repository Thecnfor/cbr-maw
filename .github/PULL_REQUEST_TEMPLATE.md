<!--
PR 标题使用 type(scope): 摘要，例如 fix(kernel): 空分位数显式失败。
日常 PR 指向 develop；main 只接收 release/* 或 hotfix/*。
-->

## 关联 issue

<!-- 使用 Fixes #123 自动关闭；仅关联不关闭用 Refs #123。 -->
Fixes #

<!-- 无 issue 的琐碎改动改用一行：No-Issue: 原因。agent 不得使用 No-Issue。 -->

## 概述

<!-- 一句话说明行为变化，以及为什么需要这个改动。 -->

## 改动范围

<!-- 列出模块；明确契约、数据口径、权限、环境变量、依赖或发布流程是否变化。 -->

## 验证

<!-- 填写实际执行的命令与结果。不要只保留空复选框。UI 改动附明暗截图或录屏。 -->

## 回归证据

<!-- fix 必填：修复前哪个测试/复现失败，修复后如何通过。其他类型可写 N/A。 -->

## 检查项

- [ ] `pnpm typecheck` 通过
- [ ] `pnpm check` 通过
- [ ] `pnpm test` 与改动范围对应的原生测试通过
- [ ] 涉及契约时 `pnpm contracts:sync && pnpm verify:contracts` 通过
- [ ] 涉及 Prompt 时 `pnpm prompts:lint && pnpm prompts:test` 通过
- [ ] 涉及版本时 `pnpm version:sync` 已执行
- [ ] 涉及文档、术语或架构决策时已同步对应真源
- [ ] UI 改动已附明暗截图或录屏，并检查空态、加载态和窄屏
