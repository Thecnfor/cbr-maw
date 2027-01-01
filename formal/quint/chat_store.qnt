/// 前端对话状态机形式化模型（zustand chat store）。
/// 对应实现：apps/desktop/src/renderer/store/chat.ts、chat-reconcile.ts、chat-history.ts
/// 以及 AiDock.tsx / AgentStage.tsx 的轮询副作用。
module chat_store {
  type Phase = Idle | Thinking | Tool | Answering | Retry | Waiting | Stopped | Failed | Done

  var running: bool
  var attached: bool
  var phase: Phase
  /// optimisticUserId != null
  var optimistic: bool
  /// 草稿/引用/就绪附件非空
  var draft: bool
  var pendingAction: bool
  /// lastEventAt 超过 8s 且本轮 attached 尚未失效
  var stale: bool
  /// beginRunEpoch 计数（run() 与 startInvestigation 启动时递增）
  var epoch: int
  /// 当前活动流的 epoch
  var streamEpoch: int
  /// reconcile 终态对账在途
  var reconcilePending: bool
  var reconcileEpoch: int
  /// startInvestigation finally 中的 sessionsGet 回填在途
  var reloadPending: bool
  var reloadEpoch: int
  // 影子：可观测缺陷
  var draftLost: bool
  var staleClobber: bool

  action init = all {
    running' = false,
    attached' = false,
    phase' = Idle,
    optimistic' = false,
    draft' = false,
    pendingAction' = false,
    stale' = false,
    epoch' = 0,
    streamEpoch' = 0,
    reconcilePending' = false,
    reconcileEpoch' = 0,
    reloadPending' = false,
    reloadEpoch' = 0,
    draftLost' = false,
    staleClobber' = false,
  }

  action setDraft = all {
    running' = running,
    attached' = attached,
    phase' = phase,
    optimistic' = optimistic,
    draft' = true,
    pendingAction' = pendingAction,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// send()：running=true 时被 run() 提前返回丢弃，草稿/引用/附件保留。
  action sendWhileRunning = all {
    running' = running,
    attached' = attached,
    phase' = phase,
    optimistic' = optimistic,
    draft' = draft,
    pendingAction' = pendingAction,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// run() 正常启动：beginRunEpoch 递增，清空草稿，进入流式。
  action sendIdle = all {
    running' = true,
    attached' = true,
    phase' = Thinking,
    optimistic' = true,
    draft' = false,
    pendingAction' = false,
    stale' = false,
    epoch' = epoch + 1,
    streamEpoch' = epoch + 1,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// 流事件（session/phase/delta/tool...）：touch() 置 attached=true 并刷新 lastEventAt。
  action streamEvent = all {
    running' = running,
    attached' = attached,
    phase' = phase,
    optimistic' = false,
    draft' = draft,
    pendingAction' = pendingAction,
    stale' = false,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  action actionRequest = all {
    running' = running,
    attached' = attached,
    phase' = Waiting,
    optimistic' = optimistic,
    draft' = draft,
    pendingAction' = true,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// onDone / onStopped / onError：触发异步 reconcile（携带启动时 epoch）。
  action terminalEvent = all {
    running' = running,
    attached' = attached,
    phase' = Idle,
    optimistic' = optimistic,
    draft' = draft,
    pendingAction' = pendingAction,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = true,
    reconcileEpoch' = epoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// reconcileChatRun 完成：epoch 过期则 no-op，否则收敛到 idle。
  action reconcileResolve = all {
    running' = if (reconcileEpoch == epoch) false else running,
    attached' = if (reconcileEpoch == epoch) false else attached,
    phase' = if (reconcileEpoch == epoch) Idle else phase,
    optimistic' = if (reconcileEpoch == epoch) false else optimistic,
    draft' = draft,
    pendingAction' = if (reconcileEpoch == epoch) false else pendingAction,
    stale' = if (reconcileEpoch == epoch) false else stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = false,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// 并发终态对账（onDone 与 streamEnd/syncRun 双触发）在已收敛后的幂等重放。
  action reconcileRepeat = all {
    running' = running,
    attached' = attached,
    phase' = phase,
    optimistic' = optimistic,
    draft' = draft,
    pendingAction' = pendingAction,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// 静默看门狗：running && attached && stale → attached=false（等待人工确认同样适用）。
  action watchdog = all {
    running' = running,
    attached' = false,
    phase' = phase,
    optimistic' = optimistic,
    draft' = draft,
    pendingAction' = pendingAction,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// AiDock/AgentStage 轮询 syncRun：服务端 run 仍在 → adoptRun。
  action pollAdoptRun = all {
    running' = true,
    attached' = false,
    phase' = phase,
    optimistic' = false,
    draft' = draft,
    pendingAction' = pendingAction,
    stale' = false,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// 轮询 syncRun：服务端无 run → reconcile 终态收敛。
  action pollNoRun = all {
    running' = running,
    attached' = attached,
    phase' = phase,
    optimistic' = optimistic,
    draft' = draft,
    pendingAction' = pendingAction,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = true,
    reconcileEpoch' = epoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// 流在没有终态事件时结束：置 attached=false 并 syncRun。
  action streamEnd = all {
    running' = running,
    attached' = false,
    phase' = phase,
    optimistic' = optimistic,
    draft' = draft,
    pendingAction' = pendingAction,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// startInvestigation 启动：beginRunEpoch 递增 epoch。
  action investigationStart = all {
    running' = true,
    attached' = true,
    phase' = Tool,
    optimistic' = false,
    draft' = false,
    pendingAction' = false,
    stale' = false,
    epoch' = epoch + 1,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// startInvestigation finally：先置 running=false 并清 pendingAction，再异步 sessionsGet 回填。
  action investigationFinish = all {
    running' = false,
    attached' = false,
    phase' = Idle,
    optimistic' = false,
    draft' = draft,
    pendingAction' = false,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = true,
    reloadEpoch' = epoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// finally 的 sessionsGet 返回且 epoch 未过期：应用回填。
  action reloadResolve = all {
    running' = running,
    attached' = attached,
    phase' = phase,
    optimistic' = optimistic,
    draft' = draft,
    pendingAction' = pendingAction,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = false,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  /// finally 的 sessionsGet 返回但 epoch 已过期：丢弃回填，不覆盖新 run。
  action reloadDiscard = all {
    running' = running,
    attached' = attached,
    phase' = phase,
    optimistic' = optimistic,
    draft' = draft,
    pendingAction' = pendingAction,
    stale' = stale,
    epoch' = epoch,
    streamEpoch' = streamEpoch,
    reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch,
    reloadPending' = false,
    reloadEpoch' = reloadEpoch,
    draftLost' = draftLost,
    staleClobber' = staleClobber,
  }

  action step = any {
    setDraft,
    all { running, sendWhileRunning },
    all { not(running), sendIdle },
    all { running and attached, streamEvent },
    all { running and attached and not(pendingAction), actionRequest },
    all { running and attached, terminalEvent },
    all { reconcilePending, reconcileResolve },
    all { not(reconcilePending) and not(running) and not(attached), reconcileRepeat },
    all { running and attached and stale, watchdog },
    all { running and not(attached), pollAdoptRun },
    all { running and not(attached), pollNoRun },
    all { running, streamEnd },
    all { not(running), investigationStart },
    all { running, investigationFinish },
    all { reloadPending and reloadEpoch == epoch, reloadResolve },
    all { reloadPending and reloadEpoch != epoch, reloadDiscard },
  }

  // ---------- 应恒成立的安全性质 ----------

  /// 乐观用户消息只允许在活动 run 期间存在。
  val invNoOrphanOptimistic = optimistic implies running

  /// attached 只属于活动 run。
  val invAttachedImpliesRunning = attached implies running

  // ---------- 修复后应恒成立的性质 ----------

  /// 空闲（非 running 且无在途对账）时不得残留 pendingAction。
  val invPendingActionClearedOnIdle = (not(running) and not(reconcilePending)) implies not(pendingAction)

  /// running 时再次发送不得吞掉草稿。
  val invDraftPreservedOnRejectedSend = not(draftLost)

  /// 新 run 启动后，旧 investigation 的异步回填不得覆盖消息。
  val invReloadDoesNotClobberNewRun = not(staleClobber)

  // ---------- 场景测试 ----------

  run sendWhileRunningKeepsDraftTest = {
    init
    .then(setDraft)
    .then(sendIdle)
    .then(setDraft)
    .then(sendWhileRunning)
    .then(all {
      assert(not(draftLost)),
      assert(running),
      assert(draft),
      running' = running, attached' = attached, phase' = phase, optimistic' = optimistic, draft' = draft,
      pendingAction' = pendingAction, stale' = stale, epoch' = epoch, streamEpoch' = streamEpoch,
      reconcilePending' = reconcilePending, reconcileEpoch' = reconcileEpoch,
      reloadPending' = reloadPending, reloadEpoch' = reloadEpoch,
      draftLost' = draftLost, staleClobber' = staleClobber,
    })
  }

  run investigationReloadDiscardsStaleTest = {
    init
    .then(investigationStart)
    .then(investigationFinish)
    .then(sendIdle)
    .then(reloadDiscard)
    .then(all {
      assert(not(staleClobber)),
      assert(running),
      assert(optimistic),
      assert(not(reloadPending)),
      running' = running, attached' = attached, phase' = phase, optimistic' = optimistic, draft' = draft,
      pendingAction' = pendingAction, stale' = stale, epoch' = epoch, streamEpoch' = streamEpoch,
      reconcilePending' = reconcilePending, reconcileEpoch' = reconcileEpoch,
      reloadPending' = reloadPending, reloadEpoch' = reloadEpoch,
      draftLost' = draftLost, staleClobber' = staleClobber,
    })
  }

  /// 正常终态：事件 → 对账收敛，乐观消息与 pendingAction 清空。
  run normalTerminalConvergesTest = {
    init
    .then(sendIdle)
    .then(streamEvent)
    .then(terminalEvent)
    .then(reconcileResolve)
    .then(all {
      assert(not(running)),
      assert(not(attached)),
      assert(not(optimistic)),
      assert(not(pendingAction)),
      assert(not(staleClobber)),
      assert(not(draftLost)),
      running' = running, attached' = attached, phase' = phase, optimistic' = optimistic, draft' = draft,
      pendingAction' = pendingAction, stale' = stale, epoch' = epoch, streamEpoch' = streamEpoch,
      reconcilePending' = reconcilePending, reconcileEpoch' = reconcileEpoch,
      reloadPending' = reloadPending, reloadEpoch' = reloadEpoch,
      draftLost' = draftLost, staleClobber' = staleClobber,
    })
  }
}
