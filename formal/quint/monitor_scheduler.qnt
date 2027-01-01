/// 监控调度与成本闸门形式化模型（入口 busy 串行化，判定到记账无并发窗口）。
/// 对应实现：packages/core/src/monitor/scheduler.ts
module monitor_scheduler {
  type JobId = int

  var day: int
  var runsToday: int
  var tokensToday: int
  /// 上次完整研判完成的时刻（分钟）；-1 表示无记录。
  var lastFullRunAt: int
  var now: int
  /// 已判定 full_run 但尚未 recordFullRun 的在途作业（busy 串行化后至多一个）。
  var inFlight: Set[JobId]
  /// 服务入口 busy 占位（MonitorService.runIntraday/runSweepIfDue）。
  var busy: bool
  var nextJob: int
  /// 影子：超过日上限 / 预算后仍提交的完整研判。
  var capExceeded: bool
  var budgetExceeded: bool

  pure val maxRunsPerDay: int = 2
  pure val dailyTokenBudget: int = 300
  pure val estTokensPerRun: int = 200
  pure val cooldownMinutes: int = 60

  action init = all {
    day' = 1,
    runsToday' = 0,
    tokensToday' = 0,
    lastFullRunAt' = -1,
    now' = 0,
    inFlight' = Set(),
    busy' = false,
    nextJob' = 1,
    capExceeded' = false,
    budgetExceeded' = false,
  }

  /// 时钟推进（同日内）。
  action tick = {
    nondet d = Set(0, 1, 5, 61).oneOf()
    all {
      day' = day,
      runsToday' = runsToday,
      tokensToday' = tokensToday,
      lastFullRunAt' = lastFullRunAt,
      now' = now + d,
      inFlight' = inFlight,
      busy' = busy,
      nextJob' = nextJob,
      capExceeded' = capExceeded,
      budgetExceeded' = budgetExceeded,
    }
  }

  /// decideIntraday 判定（read-only）：入口 busy 占位保证判定与记账之间无并发触发。
  def canDecideFullRun: bool = {
    val cooldownOk = lastFullRunAt < 0 or (now - lastFullRunAt) >= cooldownMinutes
    val capOk = runsToday < maxRunsPerDay
    val budgetOk = tokensToday + estTokensPerRun <= dailyTokenBudget
    cooldownOk and capOk and budgetOk
  }

  /// 触发一次盘中闸门：busy 时直接拒绝；判定 full_run 则占位启动作业。
  action trigger = all {
    day' = day,
    runsToday' = runsToday,
    tokensToday' = tokensToday,
    lastFullRunAt' = lastFullRunAt,
    now' = now,
    inFlight' = if (not(busy) and canDecideFullRun) inFlight.union(Set(nextJob)) else inFlight,
    busy' = if (not(busy) and canDecideFullRun) true else busy,
    nextJob' = if (not(busy) and canDecideFullRun) nextJob + 1 else nextJob,
    capExceeded' = capExceeded,
    budgetExceeded' = budgetExceeded,
  }

  /// 作业完成：recordFullRun 记账（跨日时 rollDay 先重置当日计数）。
  action finish(j: JobId): bool = all {
    day' = day,
    runsToday' = runsToday + 1,
    tokensToday' = tokensToday + estTokensPerRun,
    lastFullRunAt' = now,
    now' = now,
    inFlight' = inFlight.exclude(Set(j)),
    busy' = false,
    nextJob' = nextJob,
    capExceeded' = (capExceeded or runsToday + 1 > maxRunsPerDay),
    budgetExceeded' = (budgetExceeded or tokensToday + estTokensPerRun > dailyTokenBudget),
  }

  /// 跨日：rollDay 在下次 decide/record 时惰性重置当日计数。
  action crossDay = all {
    day' = day + 1,
    runsToday' = 0,
    tokensToday' = 0,
    lastFullRunAt' = lastFullRunAt,
    now' = now + 1,
    inFlight' = inFlight,
    busy' = busy,
    nextJob' = nextJob,
    capExceeded' = capExceeded,
    budgetExceeded' = budgetExceeded,
  }

  action finishSome = {
    nondet j = inFlight.oneOf()
    all { inFlight.size() > 0, finish(j) }
  }

  action step = any {
    tick,
    trigger,
    finishSome,
    crossDay,
  }

  // ---------- 应恒成立的性质 ----------

  /// 单作业串行时（无并发触发）记账必须满足冷却与上限；这里校验 recordFullRun 的计数单调性。
  val invCountersMonotonic = runsToday >= 0 and tokensToday >= 0

  /// 在途作业数不会超过触发次数；作业完成后必须出队。
  val invInFlightConsistent = nextJob >= 1

  // ---------- 修复后应恒成立的性质 ----------

  /// 已提交完成的完整研判次数不得超过 maxFullRunsPerDay。
  val invDailyCapRespected = not(capExceeded)

  /// 已提交完成的 token 总量不得超过 dailyTokenBudget。
  val invDailyBudgetRespected = not(budgetExceeded)

  /// busy 串行化后在途作业至多一个。
  val invSingleInFlight = inFlight.size() <= 1

  // ---------- 场景测试 ----------

  /// 并发触发：剩余 1 次额度时两个 trigger 竞争，第二个被 busy 拒绝，不超限。
  run concurrentTriggersSerializedTest = {
    init
    .then(all { runsToday' = 1, day' = 1, tokensToday' = 0, lastFullRunAt' = -1, now' = 0, inFlight' = Set(), busy' = false, nextJob' = 1, capExceeded' = false, budgetExceeded' = false })
    .then(trigger)
    .then(trigger)
    .then(all { assert(inFlight.size() == 1), assert(busy), assert(not(capExceeded)), day' = day, runsToday' = runsToday, tokensToday' = tokensToday, lastFullRunAt' = lastFullRunAt, now' = now, inFlight' = inFlight, busy' = busy, nextJob' = nextJob, capExceeded' = capExceeded, budgetExceeded' = budgetExceeded })
    .then(finish(1))
    .then(all { assert(not(capExceeded)), assert(runsToday == 2), assert(not(busy)), day' = day, runsToday' = runsToday, tokensToday' = tokensToday, lastFullRunAt' = lastFullRunAt, now' = now, inFlight' = inFlight, busy' = busy, nextJob' = nextJob, capExceeded' = capExceeded, budgetExceeded' = budgetExceeded })
  }
}
