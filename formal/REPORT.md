# 形式化测试与漏洞挖掘报告

范围：后端 R0–R5 轨道、ACI 门卫与权限边界、前端对话状态机、并发调度与存储。
工具：Quint 0.35.1（可执行规范 + 随机模拟 + Apalache 有界验证）、TLA+/TLC 1.8.0（穷举安全/活性）。
复现：`pnpm formal:check`（43 项全过）；`pnpm formal:verify`（23 项全过）；`pnpm formal:trace`（12/12）。

状态：F1–F12 共 12 项已全部修复；原 `probe*` 探针已迁为 `inv*` 不变量，反例回放测试已翻转为断言正确行为，trace 夹具已按修复后实现重新收集。

## 发现与修复清单

| ID | 子系统 | 严重度 | 问题 | 修复 | 验证（不变量 / 测试 / trace） |
| --- | --- | --- | --- | --- | --- |
| F1 | R0–R5 | 高 | HITL `request_recheck` 空转：点名补查不重跑目标角色 | `r0_dispatch` 保留 `recheckRoles` 给角色节点消费，`r0_gate` 清空；重跑覆盖降级跳过 | `invRecheckExecuted`、`invRecheckChannelScopedToR0`、TLC `PaperGraph_hold_recheck`、`repro.test.ts`、trace `paper_recheck` |
| F2 | ACI 污点 | 高 | 同轮 fetch 后不生效；`web_fetch`/`web_search`/`read(web)` 不置 tainted | 工具执行时立即写可变 `ctx.tainted`；`fetch`/`web_*`/VerbResult.tainted 全部纳入；轮末直接读 `ctx.tainted` | `invUntrustedEgressNeedsHuman`、`repro.test.ts`（工具集层） |
| F3 | ACI 权限 | 高 | 未知角色 recall 不过滤；`read(series)` 不校验 `info_permissions` | `allowedDomains` 区分 `single`(null) 与未知角色(空=拒绝全部)；`recall` 空权限拒绝；`read(series)` 调 `canAccessInfoDomain`（前缀匹配） | `invRecallRespectsInfoPermissions`、`invReadRespectsInfoPermissions`、`repro.test.ts` |
| F4 | ACI PIT | 中 | `pit_strict` 下缺失可用时点被放行 | `recall.pitOk` 严格模式缺时点剔除；`gate.checkPit(null)` 严格模式拒绝 | `invPitStrictRejectsUnknown`、`repro.test.ts` |
| F5 | 监控调度 | 高 | check-then-act 竞态：并发触发突破日上限与预算 | `MonitorService` 入口 `busy` 占位串行化判定与记账（覆盖 sweep/intraday） | `invDailyCapRespected`、`invDailyBudgetRespected`、`invSingleInFlight`、TLC `Scheduler_hold`、`repro.test.ts` |
| F6 | 监控调度 | 中 | 5pp 阈值浮点误差：`0.35-0.30 < 0.05` 漏升级 | 千分比整数比较（`Math.round(p*1000)` 差 ≥ 50） | `repro.test.ts` |
| F7 | 并发 run | 高 | 等待人工确认时 abort 不释放，1500ms 超时后新旧 run 重叠 | humanBridge 监听 `run.controller.signal` 立即清理并 reject；`stopSessionRunAndWait` 等待旧 run 真正 `done` | `invSingleActiveRunPerSession`、`invAbortWaitingRunReleases`、TLC `RunManager_hold`、`repro.test.ts` |
| F8 | 前端对话 | 中 | running 时再次发送先清草稿/引用再被丢弃 | `send`/`editUser` 仅在非 running 时 `composerAfterSend` | `invDraftPreservedOnRejectedSend`、TLC `ChatLifecycle_hold`、`chat-formal-repro.test.ts`、trace `chat_send_while_running` |
| F9 | 前端对话 | 中 | investigation 回填无 epoch 守卫，覆盖新 run 乐观消息 | `startInvestigation` 调用 `beginRunEpoch`，回填前 `isStaleRunEpoch` 过期则丢弃并记 `reload_discarded` | `invReloadDoesNotClobberNewRun`、TLC `ChatLifecycle_hold`、`chat-formal-repro.test.ts`、trace `chat_investigation_clobber` |
| F10 | 前端对话 | 中 | 等待人工确认期间连接静默活性卡死 | 看门狗不再排除 `pendingAction`；`syncRun` 查询失败时对 running 收敛 | TLC `ChatLifecycle_live`（活性通过）、`ChatLifecycle_hold` |
| F11 | 前端对话 | 低 | investigation 结束不清理残留 `pendingAction` | finally 收敛时重置 `pendingAction: null` | `invPendingActionClearedOnIdle`、`chat-formal-repro.test.ts` |
| F12 | 存储 | 低 | ThreadStore 写锁表条目释放后永不删除 | `withLock` 比较并删除链尾 `tail` | `invLockEntriesReleased`、`repro.test.ts` |

## 规范 ↔ 实现溯源

| 规范 | 实现 | 关键转移/不变量 |
| --- | --- | --- |
| `quint/paper_graph.qnt` | `packages/core/src/agents/paper-graph.ts`、`paper-state.ts`、`orchestrator.ts` | `r0Dispatch` 保留 recheck ↔ `r0_dispatch`；`roleWouldNoop` ↔ `runRole`；`r0Gate*` 清空 recheck ↔ `r0_gate`；`hitlGateSuspend/ResumeR4*` ↔ `hitl_gate` |
| `quint/aci_gate.qnt` | `packages/core/src/aci/gate.ts`、`read-handlers.ts`、`packages/core/src/harness/explore-toolset.ts`、`packages/core/src/knowledge/recall.ts` | `allowedDomains`/`domainRestricted`/`checkPit`/`requiresHumanForEgress` ↔ gate.ts；`recallKeepsDomain`/`pitOk` ↔ recall.ts；`markTainted` ↔ explore-toolset.ts；`read(series)` ↔ read-handlers.ts |
| `quint/chat_store.qnt` | `apps/desktop/src/renderer/store/chat.ts`、`chat-reconcile.ts`、`chat-history.ts` | `sendWhileRunning`/`sendIdle` ↔ `send`/`run`；`investigationStart/Finish`/`reloadResolve`/`reloadDiscard` ↔ `startInvestigation`；`reconcileResolve`/`reconcileRepeat` ↔ `reconcileChatRun`；`watchdog` ↔ `installChatWatchdog` |
| `quint/monitor_scheduler.qnt` | `packages/core/src/monitor/scheduler.ts`、`service.ts` | `busy`/`trigger` ↔ `runIntraday`/`runSweepIfDue` 入口占位；`finish` ↔ `recordFullRun`；`decideEscalation` |
| `quint/run_manager.qnt` | `packages/core/src/agent/run-manager.ts`、`chat-service.ts` | `startRun` ↔ `stopSessionRunAndWait` 等待 `done`；`abortWaiting` ↔ humanBridge abort 监听；`askHuman`/`resolveAction` ↔ `pendingActions` |
| `quint/thread_store.qnt` | `packages/core/src/harness/thread-store.ts` | `lockedAppend`/`lockedReadTruncate` ↔ `withLock` 锁表释放 |

TLC 额外覆盖：`tla/PaperGraph.tla`、`tla/ChatLifecycle.tla`（含活性 `LiveWaitingRunTerminates`）、`tla/Scheduler.tla`、`tla/RunManager.tla`。

## 模型观察（非缺陷）

- 终态对账双触发：`onDone` 与 `streamEnd→syncRun` 可并发 `reconcile`，已收敛后重放幂等；模型以 `reconcileRepeat` 显式吸收（chat_store.qnt）。
- `r0_gate` retry 能重跑失败角色是「失败角色无卡」的副产物；`recheckRoles` 通道修复后，点名补查与失败重试走同一条通道。

## 局限

- 消融开关（`enable_cross_validation` 等）关闭路径未建模；`flags` 默认开启。
- TLA 状态空间有界：epoch ≤ 2、日切换 1 次、now ≤ 130、run 数 ≤ 2、limitations < 2；Apalache 有界验证 `max-steps` 8–10。
- trace 夹具覆盖 paper_graph（3 场景）与 chat_store（3 场景）；scheduler/run-manager/thread-store 由 Quint/TLC/回放测试覆盖，未做 trace 对账。
- 未建模：RPC 路由 ACL、Electron 主/预加载隔离、OSINT 采集窗口、JSONL checkpointer 半行自愈（ThreadStore 仅建模锁表）。
- F10 活性修复由 TLC 活性证明 + 看门狗/同步收敛实现覆盖，未单独写 vitest 计时器回放。
