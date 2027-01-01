/// 真实实现 trace 校验：前端对话状态机事件必须对应 chat_store 规范中的合法转移。
/// 由 formal/scripts/trace_validate.mjs 生成 run 序列调用 applyEvent。
module trace_chat {
  import chat_store.* from "./chat_store"

  action impossible = all {
    false,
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

  /// 逐事件套用规范转移；每个分支都带规范 step 中的守卫。
  action applyEvent(kind: str, _arg: str): bool = {
    if (kind == "init") init
    else if (kind == "set_draft") setDraft
    else if (kind == "send_while_running") all { running, sendWhileRunning }
    else if (kind == "send_idle") all { not(running), sendIdle }
    else if (kind == "stream_event") all { running and attached, streamEvent }
    else if (kind == "action_request") all { running and attached and not(pendingAction), actionRequest }
    else if (kind == "terminal_event") all { running and attached, terminalEvent }
    else if (kind == "reconcile_resolve") any {
      all { reconcilePending, reconcileResolve },
      all { not(reconcilePending) and not(running) and not(attached), reconcileRepeat },
    }
    else if (kind == "watchdog") all { running and attached and stale, watchdog }
    else if (kind == "poll_adopt") all { running and not(attached), pollAdoptRun }
    else if (kind == "poll_no_run") all { running and not(attached), pollNoRun }
    else if (kind == "stream_end") all { running, streamEnd }
    else if (kind == "investigation_start") all { not(running), investigationStart }
    else if (kind == "investigation_finish") all { running, investigationFinish }
    else if (kind == "reload_resolve") all { reloadPending and reloadEpoch == epoch, reloadResolve }
    else if (kind == "reload_discarded") all { reloadPending and reloadEpoch != epoch, reloadDiscard }
    else impossible
  }

  action checkInvariants = all {
    assert(invNoOrphanOptimistic),
    assert(invAttachedImpliesRunning),
    assert(invPendingActionClearedOnIdle),
    assert(invDraftPreservedOnRejectedSend),
    assert(invReloadDoesNotClobberNewRun),
    running' = running, attached' = attached, phase' = phase, optimistic' = optimistic,
    draft' = draft, pendingAction' = pendingAction, stale' = stale, epoch' = epoch,
    streamEpoch' = streamEpoch, reconcilePending' = reconcilePending,
    reconcileEpoch' = reconcileEpoch, reloadPending' = reloadPending,
    reloadEpoch' = reloadEpoch, draftLost' = draftLost, staleClobber' = staleClobber,
  }
}
