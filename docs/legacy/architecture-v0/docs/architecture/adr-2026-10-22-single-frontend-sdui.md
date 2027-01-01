# ADR-023：单前端 SDUI 模板与逻辑微应用

- 日期：2026-10-22 · 状态：✅ 采纳
- 背景：每个产品单独设计前端页面导致重复造轮子；CBR-MAW 现有 `web-next` 把领域类型硬编码在前端，与后端能力演进脱节。
- 决策：
  1. 前端 = 一个 Next.js BFF 服务 + App Shell + catalog 渲染器；路由与内容由后端 manifest / page spec 驱动。
  2. 后端按逻辑微应用组织（`src/cbr/apps/*`），manifest 带可拆契约；物理拆分仅在组织边界需要时进行。
  3. 模板独立为 `xrak/dashboard-kit` 四包（ui/shell/protocol/renderer），产品以包依赖消费。
  4. 协议为两层：AppManifest（骨架）+ PageSpec（视图）；动作只允许 manifest 白名单中的具名 action。
  5. 线格式：manifest / page 端点在序列化时使用 `response_model_exclude_none=True`，可选字段缺省即省略而非输出 `null`，与 protocol zod 的 `.optional()` 契约一致。
  6. 运行时协议校验：BFF 对上游 manifest / page spec 做 zod 校验（`apps/web/lib/protocol-guard.ts`），失败抛 `ProtocolError`；global-error 提示「前端版本过旧」，防止前端静默消费不兼容协议。
  7. 上游状态语义：BFF 保留上游 HTTP 状态（`UpstreamError` + `toFailure`），只有 5xx 才标记 `meta.degraded=true`；404/422 不再被错误降级为「服务不可用」。
  8. 流式白名单：`/api/stream/*` 仅转发 manifest 中 `kind="stream"` 且 `target` 精确匹配的动作，并要求上游 `Content-Type` 为 `text/event-stream`。
  9. 刷新绕过缓存：`refresh` 动作以一次性 `refresh=<timestamp>` 查询参数导航；BFF 对带 `refresh` 的 page 请求使用 `cache: "no-store"` 并转发 `refresh` 给后端决策生成，确保真正重算。
- 结果：新增页面/区块不需要前端发版；设计语言单一真源；跨产品复用同一套 Shell 与组件。
- 参考：`docs/superpowers/specs/2026-10-22-dashboard-kit-sdui-design.md`。
