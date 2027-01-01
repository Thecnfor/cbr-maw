# ADR-0001: 纯 Electron 桌面端与 oRPC over MessagePort 传输

- 状态：生效；桌面内部传输边界由 [ADR-0008](0008-cloud-control-plane-client-agent.md) 补充，允许客户端经认证访问中心服务

## 决策

1. CBR-MAW 仅作为纯 Electron 桌面应用交付与开发，不面向 Web 用户，不监听本地 HTTP 端口。
2. 渲染层与 `utilityProcess` 之间、以及 `Main` 与 `utilityProcess` 之间统一使用 `@orpc/server/message-port` 与 `@orpc/client/message-port` 通信，支持原生 `AsyncGenerator` 流式推送与二进制结构化克隆。
3. 使用 `electron-vite` 单命令驱动 `main`、`preload`、`utility`、`renderer` 的开发与构建。

## 约束

- 渲染层禁止出现裸 `fetch()` 调用业务接口。
- `Main` 进程只负责窗口、菜单、`safeStorage`、通知、`utilityProcess` 守护与安全域 B 生命周期；业务数据流不经过 `Main`。
