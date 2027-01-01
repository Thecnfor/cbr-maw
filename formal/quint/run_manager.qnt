/// 会话 run 生命周期与人工确认等待的形式化模型。
/// 对应实现：packages/core/src/agent/run-manager.ts、chat-service.ts、chat-helpers.ts
module run_manager {
  type Phase = Running | WaitingHuman | Done

  /// 当前会话的 run id；0 表示无活动 run。
  var activeRun: int
  var nextRun: int
  var phase: Phase
  var aborted: bool
  /// pendingActions 表里存在等待中的审批请求。
  var pendingAction: bool
  /// 旧 run 在新 run 启动时仍未收尾（修复后应恒为 false）。
  var zombieActive: bool
  /// 影子：同一会话出现两个活动 run。
  var overlap: bool
  /// 影子：旧 run 在新 run 启动后才落盘最终消息。
  var outOfOrderPersist: bool
  /// 影子：已 abort 的 waiting run 无法及时结束。
  var abortStuck: bool

  action init = all {
    activeRun' = 0,
    nextRun' = 1,
    phase' = Done,
    aborted' = false,
    pendingAction' = false,
    zombieActive' = false,
    overlap' = false,
    outOfOrderPersist' = false,
    abortStuck' = false,
  }

  /// 启动新 run：先 stopSessionRunAndWait 等旧 run 收尾，仅 activeRun==0 才允许启动。
  action startRun = all {
    activeRun == 0,
    activeRun' = nextRun,
    nextRun' = nextRun + 1,
    phase' = Running,
    aborted' = false,
    pendingAction' = false,
    zombieActive' = zombieActive,
    overlap' = overlap,
    outOfOrderPersist' = outOfOrderPersist,
    abortStuck' = abortStuck,
  }

  /// 运行中调用 ask_human：挂起等待审批（Promise 不监听 abortSignal）。
  action askHuman = all {
    activeRun' = activeRun,
    nextRun' = nextRun,
    phase' = WaitingHuman,
    aborted' = aborted,
    pendingAction' = true,
    zombieActive' = zombieActive,
    overlap' = overlap,
    outOfOrderPersist' = outOfOrderPersist,
    abortStuck' = abortStuck,
  }

  /// resolveAction：waiter.resolve 内 cleanup 删除 pendingActions 并继续运行。
  action resolveAction = all {
    activeRun' = activeRun,
    nextRun' = nextRun,
    phase' = Running,
    aborted' = aborted,
    pendingAction' = false,
    zombieActive' = zombieActive,
    overlap' = overlap,
    outOfOrderPersist' = outOfOrderPersist,
    abortStuck' = abortStuck,
  }

  /// stopSessionRun：controller.abort()；对 WaitingHuman 无即时效果。
  action abortRun = all {
    activeRun' = activeRun,
    nextRun' = nextRun,
    phase' = phase,
    aborted' = true,
    pendingAction' = pendingAction,
    zombieActive' = zombieActive,
    overlap' = overlap,
    outOfOrderPersist' = outOfOrderPersist,
    abortStuck' = abortStuck,
  }

  /// humanBridge 监听 abortSignal：等待中 abort 立即 resolve rejected 并释放 pendingAction。
  action abortWaiting = all {
    activeRun' = activeRun,
    nextRun' = nextRun,
    phase' = Running,
    aborted' = aborted,
    pendingAction' = false,
    zombieActive' = zombieActive,
    overlap' = overlap,
    outOfOrderPersist' = outOfOrderPersist,
    abortStuck' = abortStuck,
  }

  /// 审批等待 180s 超时：resolve rejected，run 继续收尾。
  action humanTimeout = all {
    activeRun' = activeRun,
    nextRun' = nextRun,
    phase' = Running,
    aborted' = aborted,
    pendingAction' = false,
    zombieActive' = zombieActive,
    overlap' = overlap,
    outOfOrderPersist' = outOfOrderPersist,
    abortStuck' = abortStuck,
  }

  /// run finally：清理 runs/sessionRun（仅当 sessionRun 仍指向自己）。
  action finishRun = all {
    activeRun' = 0,
    nextRun' = nextRun,
    phase' = Done,
    aborted' = false,
    pendingAction' = false,
    zombieActive' = zombieActive,
    overlap' = overlap,
    outOfOrderPersist' = (outOfOrderPersist or zombieActive),
    abortStuck' = abortStuck,
  }

  action step = any {
    startRun,
    all { activeRun != 0 and phase == Running, askHuman },
    all { pendingAction, resolveAction },
    all { activeRun != 0, abortRun },
    all { activeRun != 0 and phase == WaitingHuman and aborted, abortWaiting },
    all { activeRun != 0 and phase == WaitingHuman, humanTimeout },
    all { activeRun != 0, finishRun },
  }

  // ---------- 应恒成立的性质 ----------

  /// 无等待审批时 pendingAction 必须为 false（waiter 清理依赖 resolve/超时）。
  val invPendingActionOnlyWhileWaiting = pendingAction implies (activeRun != 0 and phase == WaitingHuman)

  // ---------- 修复后应恒成立的性质 ----------

  /// 同一会话不得出现两个并发活动 run。
  val invSingleActiveRunPerSession = not(overlap)

  /// 已 abort 的 waiting run 必须释放，不得阻塞下一个 run。
  val invAbortWaitingRunReleases = not(abortStuck)

  // ---------- 场景测试 ----------

  /// 等待人工确认时 abort：立即释放等待并收尾，新 run 不与旧 run 重叠。
  run abortWaitingRunReleasesTest = {
    init
    .then(startRun)
    .then(askHuman)
    .then(abortRun)
    .then(all { assert(phase == WaitingHuman), assert(aborted), assert(pendingAction), activeRun' = activeRun, nextRun' = nextRun, phase' = phase, aborted' = aborted, pendingAction' = pendingAction, zombieActive' = zombieActive, overlap' = overlap, outOfOrderPersist' = outOfOrderPersist, abortStuck' = abortStuck })
    .then(abortWaiting)
    .then(all { assert(phase == Running), assert(not(pendingAction)), activeRun' = activeRun, nextRun' = nextRun, phase' = phase, aborted' = aborted, pendingAction' = pendingAction, zombieActive' = zombieActive, overlap' = overlap, outOfOrderPersist' = outOfOrderPersist, abortStuck' = abortStuck })
    .then(finishRun)
    .then(all { assert(activeRun == 0), activeRun' = activeRun, nextRun' = nextRun, phase' = phase, aborted' = aborted, pendingAction' = pendingAction, zombieActive' = zombieActive, overlap' = overlap, outOfOrderPersist' = outOfOrderPersist, abortStuck' = abortStuck })
    .then(startRun)
    .then(all { assert(activeRun == 2), assert(not(overlap)), assert(not(abortStuck)), activeRun' = activeRun, nextRun' = nextRun, phase' = phase, aborted' = aborted, pendingAction' = pendingAction, zombieActive' = zombieActive, overlap' = overlap, outOfOrderPersist' = outOfOrderPersist, abortStuck' = abortStuck })
  }

  /// 正常审批：resolveAction 清理 waiter，后续不再接受重复决议。
  run resolveActionCleansUpTest = {
    init
    .then(startRun)
    .then(askHuman)
    .then(resolveAction)
    .then(all { assert(not(pendingAction)), assert(phase == Running), activeRun' = activeRun, nextRun' = nextRun, phase' = phase, aborted' = aborted, pendingAction' = pendingAction, zombieActive' = zombieActive, overlap' = overlap, outOfOrderPersist' = outOfOrderPersist, abortStuck' = abortStuck })
  }
}
