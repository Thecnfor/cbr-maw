/// R0–R5 论文轨道形式化模型。
/// 对应实现：packages/core/src/agents/paper-graph.ts、paper-state.ts、orchestrator.ts
/// 溯源见 formal/REPORT.md。
module paper_graph {
  type Role = Regulator | Institution | Investor
  type Policy = Off | OnConflictOrError | EveryStage
  type Stage =
    | Mi
    | Memory
    | R0Dispatch
    | R0Roles
    | R0Gate
    | SuspendedR0
    | R1
    | R2
    | R3
    | R4
    | HitlGate
    | SuspendedR4
    | RegFeedback
    | R5
    | MemoryWriteback
    | Done

  pure val roles: Set[Role] = Set(Regulator, Institution, Investor)
  pure val postR0Stages: Set[Stage] =
    Set(R1, R2, R3, R4, HitlGate, SuspendedR4, RegFeedback, R5, MemoryWriteback, Done)

  var stage: Stage
  var pendingRoles: Set[Role]
  var hasCard: Role -> bool
  var failed: Set[Role]
  var skipped: Set[Role]
  /// 图状态通道 recheckRoles。
  var recheck: Set[Role]
  var policy: Policy
  var conflictsUnresolved: bool
  var limitations: int
  /// 影子变量：HITL request_recheck 请求且尚未真正重跑的角色。
  var pendingRecheck: Set[Role]
  /// 影子变量：R0 失败重试（retry_node）且尚未真正重跑的角色。
  var pendingRetry: Set[Role]

  action initWith(p: Policy, c: bool): bool = all {
    stage' = Mi,
    pendingRoles' = Set(),
    hasCard' = roles.mapBy(r => false),
    failed' = Set(),
    skipped' = Set(),
    recheck' = Set(),
    policy' = p,
    conflictsUnresolved' = c,
    limitations' = 0,
    pendingRecheck' = Set(),
    pendingRetry' = Set(),
  }

  action init = {
    nondet p = Set(Off, OnConflictOrError, EveryStage).oneOf()
    nondet c = Set(true, false).oneOf()
    initWith(p, c)
  }

  /// 环境输入：r4 后是否存在高严重度未决分歧。
  action envConflicts(c: bool): bool = all {
    stage' = stage,
    pendingRoles' = pendingRoles,
    hasCard' = hasCard,
    failed' = failed,
    skipped' = skipped,
    recheck' = recheck,
    policy' = policy,
    conflictsUnresolved' = c,
    limitations' = limitations,
    pendingRecheck' = pendingRecheck,
    pendingRetry' = pendingRetry,
  }

  action stepMi = all {
    stage' = Memory,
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

  action stepMemory = all {
    stage' = R0Dispatch,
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

  /// r0_dispatch 节点：保留 recheckRoles 给角色节点消费（paper-graph.ts r0_dispatch）。
  action r0Dispatch = all {
    stage' = R0Roles,
    pendingRoles' = roles,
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

  /// runRole 提前返回：已跳过，或已有卡且未失败且不在 recheck。
  def roleWouldNoop(r: Role): bool =
    (skipped.contains(r) and not(recheck.contains(r))) or
      (hasCard.get(r) and not(failed.contains(r)) and not(recheck.contains(r)))

  action roleNoop(r: Role): bool = all {
    stage' = stage,
    pendingRoles' = pendingRoles.exclude(Set(r)),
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

  action roleSucceeds(r: Role): bool = all {
    stage' = stage,
    pendingRoles' = pendingRoles.exclude(Set(r)),
    hasCard' = hasCard.set(r, true),
    failed' = failed.exclude(Set(r)),
    skipped' = skipped.exclude(Set(r)),
    recheck' = recheck,
    policy' = policy,
    conflictsUnresolved' = conflictsUnresolved,
    limitations' = limitations,
    pendingRecheck' = pendingRecheck.exclude(Set(r)),
    pendingRetry' = pendingRetry.exclude(Set(r)),
  }

  action roleFails(r: Role): bool = all {
    stage' = stage,
    pendingRoles' = pendingRoles.exclude(Set(r)),
    hasCard' = hasCard,
    failed' = failed.union(Set(r)),
    skipped' = skipped.exclude(Set(r)),
    recheck' = recheck,
    policy' = policy,
    conflictsUnresolved' = conflictsUnresolved,
    limitations' = limitations,
    pendingRecheck' = pendingRecheck.exclude(Set(r)),
    pendingRetry' = pendingRetry.exclude(Set(r)),
  }

  action r0GatePass = all {
    stage' = R1,
    pendingRoles' = pendingRoles,
    hasCard' = hasCard,
    failed' = failed,
    skipped' = skipped,
    recheck' = Set(),
    policy' = policy,
    conflictsUnresolved' = conflictsUnresolved,
    limitations' = limitations,
    pendingRecheck' = pendingRecheck,
    pendingRetry' = pendingRetry,
  }

  /// hitl_policy=off：失败主体静默降级为 skipped 并写入 limitation。
  action r0GateOffSkip = all {
    stage' = R1,
    pendingRoles' = pendingRoles,
    hasCard' = hasCard,
    failed' = Set(),
    skipped' = skipped.union(failed),
    recheck' = Set(),
    policy' = policy,
    conflictsUnresolved' = conflictsUnresolved,
    limitations' = limitations + 1,
    pendingRecheck' = pendingRecheck,
    pendingRetry' = pendingRetry,
  }

  /// hitl_policy!=off：挂起等待人工恢复指令。
  action r0GateSuspend = all {
    stage' = SuspendedR0,
    pendingRoles' = pendingRoles,
    hasCard' = hasCard,
    failed' = failed,
    skipped' = skipped,
    recheck' = Set(),
    policy' = policy,
    conflictsUnresolved' = conflictsUnresolved,
    limitations' = limitations,
    pendingRecheck' = pendingRecheck,
    pendingRetry' = pendingRetry,
  }

  action resumeR0Skip = all {
    stage' = R1,
    pendingRoles' = pendingRoles,
    hasCard' = hasCard,
    failed' = Set(),
    skipped' = skipped.union(failed),
    recheck' = recheck,
    policy' = policy,
    conflictsUnresolved' = conflictsUnresolved,
    limitations' = limitations + 1,
    pendingRecheck' = pendingRecheck,
    pendingRetry' = pendingRetry,
  }

  action resumeR0Retry = all {
    stage' = R0Dispatch,
    pendingRoles' = pendingRoles,
    hasCard' = hasCard,
    failed' = Set(),
    skipped' = skipped,
    recheck' = failed,
    policy' = policy,
    conflictsUnresolved' = conflictsUnresolved,
    limitations' = limitations,
    pendingRecheck' = pendingRecheck,
    pendingRetry' = pendingRetry.union(failed),
  }

  action r1 = all {
    stage' = R2,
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

  action r2 = all {
    stage' = R3,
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

  action r3 = all {
    stage' = R4,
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

  action r4 = all {
    stage' = HitlGate,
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

  action hitlGatePass = all {
    stage' = RegFeedback,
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

  action hitlGateSuspend = all {
    stage' = SuspendedR4,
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

  /// 人工恢复：继续（resume / override 等不改变冲突的路径）。
  action resumeR4Resume = all {
    stage' = RegFeedback,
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

  /// 人工恢复：采纳/覆盖，将未决冲突标记 resolved。
  action resumeR4Adopt = all {
    stage' = RegFeedback,
    pendingRoles' = pendingRoles,
    hasCard' = hasCard,
    failed' = failed,
    skipped' = skipped,
    recheck' = recheck,
    policy' = policy,
    conflictsUnresolved' = false,
    limitations' = limitations,
    pendingRecheck' = pendingRecheck,
    pendingRetry' = pendingRetry,
  }

  /// 人工恢复：点名补查，回边到 r0_dispatch。
  action resumeR4Recheck(r: Role): bool = all {
    stage' = R0Dispatch,
    pendingRoles' = pendingRoles,
    hasCard' = hasCard,
    failed' = failed,
    skipped' = skipped,
    recheck' = Set(r),
    policy' = policy,
    conflictsUnresolved' = conflictsUnresolved,
    limitations' = limitations,
    pendingRecheck' = pendingRecheck.union(Set(r)),
    pendingRetry' = pendingRetry,
  }

  action regFeedback = all {
    stage' = R5,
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

  action r5 = all {
    stage' = MemoryWriteback,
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

  action memoryWriteback = all {
    stage' = Done,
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

  action stepRole = {
    nondet r = pendingRoles.oneOf()
    any {
      all { roleWouldNoop(r), roleNoop(r) },
      all { not(roleWouldNoop(r)), roleSucceeds(r) },
      all { not(roleWouldNoop(r)), roleFails(r) },
    }
  }

  action step = any {
    all { stage == Mi, stepMi },
    all { stage == Memory, stepMemory },
    all { stage == R0Dispatch, r0Dispatch },
    all { stage == R0Roles, pendingRoles.size() > 0, stepRole },
    all { stage == R0Roles, pendingRoles.size() == 0, failed.size() == 0, r0GatePass },
    all { stage == R0Roles, pendingRoles.size() == 0, failed.size() > 0, policy == Off, r0GateOffSkip },
    all { stage == R0Roles, pendingRoles.size() == 0, failed.size() > 0, policy != Off, r0GateSuspend },
    all { stage == SuspendedR0, resumeR0Skip },
    all { stage == SuspendedR0, resumeR0Retry },
    all { stage == R1, r1 },
    all { stage == R2, r2 },
    all { stage == R3, r3 },
    all { stage == R4, r4 },
    all { stage == HitlGate, not(policy == EveryStage or (policy == OnConflictOrError and conflictsUnresolved)), hitlGatePass },
    all { stage == HitlGate, policy == EveryStage or (policy == OnConflictOrError and conflictsUnresolved), hitlGateSuspend },
    all {
      stage == SuspendedR4,
      any {
        resumeR4Resume,
        resumeR4Adopt,
        all { nondet r = roles.oneOf(); resumeR4Recheck(r) },
      },
    },
    all { stage == RegFeedback, regFeedback },
    all { stage == R5, r5 },
    all { stage == MemoryWriteback, memoryWriteback },
  }

  // ---------- 应恒成立的安全性质 ----------

  /// 离开 R0 区域后 failedRoles 必须已清空（失败只能转为 skipped 或 recheck）。
  val invFailedCleared = postR0Stages.contains(stage) implies failed.size() == 0

  /// recheck 通道只在 R0 区域（派单/角色执行/闸门）非空。
  val invRecheckChannelScopedToR0 =
    recheck.size() > 0 implies (stage == R0Dispatch or stage == R0Roles or stage == R0Gate)

  /// retry_node 后失败角色必须被真正重跑（pendingRetry 清空才能离开 R0）。
  val invRetryExecuted = postR0Stages.contains(stage) implies pendingRetry.size() == 0

  /// HITL request_recheck 请求的角色必须被真正重跑后才能进入 R1。
  val invRecheckExecuted = postR0Stages.contains(stage) implies pendingRecheck.size() == 0

  // ---------- 场景测试 ----------

  run skipDegradedOffTest = {
    initWith(Off, false)
    .then(stepMi)
    .then(stepMemory)
    .then(r0Dispatch)
    .then(roleSucceeds(Regulator))
    .then(roleFails(Institution))
    .then(roleSucceeds(Investor))
    .then(r0GateOffSkip)
    .then(all {
      assert(stage == R1),
      assert(skipped.contains(Institution)),
      assert(not(failed.contains(Institution))),
      assert(limitations == 1),
      stage' = stage, pendingRoles' = pendingRoles, hasCard' = hasCard, failed' = failed,
      skipped' = skipped, recheck' = recheck, policy' = policy,
      conflictsUnresolved' = conflictsUnresolved, limitations' = limitations,
      pendingRecheck' = pendingRecheck, pendingRetry' = pendingRetry,
    })
  }

  run hitlRetryTest = {
    initWith(OnConflictOrError, false)
    .then(r0Dispatch)
    .then(roleFails(Regulator))
    .then(roleSucceeds(Institution))
    .then(roleSucceeds(Investor))
    .then(r0GateSuspend)
    .then(resumeR0Retry)
    .then(r0Dispatch)
    .then(roleSucceeds(Regulator))
    .then(roleNoop(Institution))
    .then(roleNoop(Investor))
    .then(r0GatePass)
    .then(all {
      assert(stage == R1),
      assert(hasCard.get(Regulator)),
      assert(pendingRetry.size() == 0),
      stage' = stage, pendingRoles' = pendingRoles, hasCard' = hasCard, failed' = failed,
      skipped' = skipped, recheck' = recheck, policy' = policy,
      conflictsUnresolved' = conflictsUnresolved, limitations' = limitations,
      pendingRecheck' = pendingRecheck, pendingRetry' = pendingRetry,
    })
  }

  /// 修复验证：request_recheck 后已有卡角色必须重跑，pendingRecheck 清空。
  run requestRecheckRerunsTest = {
    initWith(OnConflictOrError, true)
    .then(r0Dispatch)
    .then(roleSucceeds(Regulator))
    .then(roleSucceeds(Institution))
    .then(roleSucceeds(Investor))
    .then(r0GatePass)
    .then(r1)
    .then(r2)
    .then(r3)
    .then(r4)
    .then(hitlGateSuspend)
    .then(resumeR4Recheck(Regulator))
    .then(r0Dispatch)
    .then(roleSucceeds(Regulator))
    .then(roleNoop(Institution))
    .then(roleNoop(Investor))
    .then(r0GatePass)
    .then(all {
      assert(stage == R1),
      assert(pendingRecheck.size() == 0),
      stage' = stage, pendingRoles' = pendingRoles, hasCard' = hasCard, failed' = failed,
      skipped' = skipped, recheck' = recheck, policy' = policy,
      conflictsUnresolved' = conflictsUnresolved, limitations' = limitations,
      pendingRecheck' = pendingRecheck, pendingRetry' = pendingRetry,
    })
  }
}
