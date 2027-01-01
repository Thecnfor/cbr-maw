/// 真实实现 trace 校验：每条事件必须对应 paper_graph 规范中的合法转移。
/// 由 formal/scripts/trace_validate.mjs 生成 run 序列调用 applyEvent。
module trace_paper {
  import paper_graph.* from "./paper_graph"

  def parseRole(s: str): Role =
    if (s == "regulator") Regulator
    else if (s == "institution") Institution
    else Investor

  def parsePolicy(s: str): Policy =
    if (s == "on_conflict_or_error") OnConflictOrError
    else if (s == "every_stage") EveryStage
    else Off

  def needHitlGate: bool =
    policy == EveryStage or (policy == OnConflictOrError and conflictsUnresolved)

  action impossible = all {
    false,
    stage' = stage,
    pendingRoles' = pendingRoles,
    hasCard' = hasCard,
    failed' = failed,
    skipped' = skipped,
    recheck' = recheck,
    policy' = policy,
    conflictsUnresolved' = conflictsUnresolved,
    limitations' = limitations,
    pendingRecheck' = pendingRecheck,
    pendingRetry' = pendingRetry,
  }

  /// 逐事件套用规范转移；每个分支都带规范 step 中的守卫。
  action applyEvent(kind: str, arg: str): bool = {
    if (kind == "init") initWith(parsePolicy(arg), false)
    else if (kind == "mi") all { stage == Mi, stepMi }
    else if (kind == "memory") all { stage == Memory, stepMemory }
    else if (kind == "r0_dispatch") all { stage == R0Dispatch, r0Dispatch }
    else if (kind == "role_noop") all {
      stage == R0Roles,
      pendingRoles.contains(parseRole(arg)),
      roleWouldNoop(parseRole(arg)),
      roleNoop(parseRole(arg)),
    }
    else if (kind == "role_ok") all {
      stage == R0Roles,
      pendingRoles.contains(parseRole(arg)),
      not(roleWouldNoop(parseRole(arg))),
      roleSucceeds(parseRole(arg)),
    }
    else if (kind == "role_fail") all {
      stage == R0Roles,
      pendingRoles.contains(parseRole(arg)),
      not(roleWouldNoop(parseRole(arg))),
      roleFails(parseRole(arg)),
    }
    else if (kind == "r0_gate_pass") all {
      stage == R0Roles,
      pendingRoles.size() == 0,
      failed.size() == 0,
      r0GatePass,
    }
    else if (kind == "r0_gate_off_skip") all {
      stage == R0Roles,
      pendingRoles.size() == 0,
      failed.size() > 0,
      policy == Off,
      r0GateOffSkip,
    }
    else if (kind == "r0_gate_skip") all {
      stage == R0Roles,
      pendingRoles.size() == 0,
      failed.size() > 0,
      policy != Off,
      r0GateSuspend.then(resumeR0Skip),
    }
    else if (kind == "r0_gate_retry") all {
      stage == R0Roles,
      pendingRoles.size() == 0,
      failed.size() > 0,
      policy != Off,
      r0GateSuspend.then(resumeR0Retry),
    }
    else if (kind == "r1") all { stage == R1, r1 }
    else if (kind == "r2") all { stage == R2, r2 }
    else if (kind == "r3") all { stage == R3, r3 }
    else if (kind == "r4") all { stage == R4, r4 }
    else if (kind == "env_conflicts") all { stage == HitlGate, envConflicts(arg == "1") }
    else if (kind == "hitl_gate_pass") all { stage == HitlGate, not(needHitlGate), hitlGatePass }
    else if (kind == "hitl_gate_resume") all {
      stage == HitlGate,
      needHitlGate,
      hitlGateSuspend.then(resumeR4Resume),
    }
    else if (kind == "hitl_gate_adopt") all {
      stage == HitlGate,
      needHitlGate,
      hitlGateSuspend.then(resumeR4Adopt),
    }
    else if (kind == "hitl_gate_recheck") all {
      stage == HitlGate,
      needHitlGate,
      hitlGateSuspend.then(resumeR4Recheck(parseRole(arg))),
    }
    else if (kind == "reg_feedback") all { stage == RegFeedback, regFeedback }
    else if (kind == "r5") all { stage == R5, r5 }
    else if (kind == "memory_writeback") all { stage == MemoryWriteback, memoryWriteback }
    else impossible
  }

  action checkInvariants = all {
    assert(invFailedCleared),
    assert(invRecheckChannelScopedToR0),
    assert(invRecheckExecuted),
    stage' = stage, pendingRoles' = pendingRoles, hasCard' = hasCard, failed' = failed,
    skipped' = skipped, recheck' = recheck, policy' = policy,
    conflictsUnresolved' = conflictsUnresolved, limitations' = limitations,
    pendingRecheck' = pendingRecheck, pendingRetry' = pendingRetry,
  }
}
