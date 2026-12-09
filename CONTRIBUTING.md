# 贡献指南

代理与本仓库的硬约束见 [AGENTS.md](AGENTS.md)，本文件只讲人类协作者的流程。

## 提 issue 前

先在 `main` 上复现一次。`pnpm install && pnpm dev` 是标准复现路径，缺 sidecar 二进制会导致启动直接退出，见 [排障](docs/guides/troubleshooting.md)。

报问题时给出：操作系统、Node/pnpm/Rust/Go 版本、复现步骤、完整报错，以及是否使用桌面端。

## 本地开发

```bash
pnpm install
pnpm typecheck
pnpm check
pnpm test
```

四个命令都必须通过才能提 PR。`pnpm knip` 只用于发现未使用导出，不作为阻断项。

## 代码约定

- **TypeScript**：严格模式，公共 API 显式标注返回类型。Node 侧 tsconfig 显式声明 `"types": ["node"]`，Web 侧用 `"types": ["vite/client"]`（TypeScript 7 不再自动加载 `@types/*`）。
- **格式化与 lint**：Biome 统一处理，不要手动调格式，也不要引入 ESLint/Prettier。
- **前端**：先读 [DESIGN.md](DESIGN.md)。业务页禁止直接引用 `radix-ui` 或 `ui/*`，组件一律从 `@cbr-maw/design-system` 取；禁止写 hex 颜色与 `text-[13px]` 这类任意值，用 `var(--…)` 与六档字号工具类。
- **样式来源**：`apps/web/src/index.css` 必须用 `@source` 登记三个 UI 包，否则包内工具类不生成 CSS。
- **契约优先**：改 JSON-RPC 方法、字段或错误码，先改 `contracts/README.md`，再改 Schema，最后改三语言实现，并跑 `pnpm verify:contracts`。
- **数值纪律**：LLM 不产数值。缺失数据显式失败，不填 0、不填均值、不插值。
- **测试**：Vitest 5 默认不排除 `dist`，各包 test 脚本保留 `--exclude '**/dist/**'`。

## 提交

提交信息用 `type(scope): 摘要` 形式，`type` 取 `feat` / `fix` / `refactor` / `docs` / `chore` / `test`。摘要说明做了什么，正文说明为什么。一次提交只做一件事。

## PR

- 标题与提交信息保持同一风格。
- 描述里写清动机、改动范围和验证方式。
- UI 改动附截图，明暗两版都要。
- 涉及契约、数据口径或发布流程的改动，同步更新 `docs/` 下对应文档。
- 等 CI 全绿再请求评审。

## 发布

由维护者执行，流程见 [发布指南](docs/guides/release.md)。
