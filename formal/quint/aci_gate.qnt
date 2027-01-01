/// ACI 门卫形式化模型：默认拒绝 / PIT / 污点传播 / 信息域过滤。
/// 对应实现：packages/core/src/aci/gate.ts、read-handlers.ts、verbs.ts、
/// packages/core/src/harness/explore-agent.ts、packages/core/src/knowledge/recall.ts
module aci_gate {
  type Role = Regulator | Institution | Investor | Single | Ghost
  type Domain = CnEquity | CnEquityCsi300 | Macro | MacroCpi | Portfolio | Crossborder
  type Tool = RiskMeasure | SystemicRisk | CapitalFlow | FundingCost | CapitalLinkage
  type Avail = Unknown | Known(int)

  pure val allRoles: Set[Role] = Set(Regulator, Institution, Investor, Single, Ghost)
  pure val allTools: Set[Tool] =
    Set(RiskMeasure, SystemicRisk, CapitalFlow, FundingCost, CapitalLinkage)

  /// roles.json 的 tool_permissions（精简为与模型相关的子集）。
  pure def policyTools(role: Role): Set[Tool] = match role {
    | Regulator => Set(RiskMeasure, SystemicRisk)
    | Institution => Set(FundingCost)
    | Investor => Set(RiskMeasure, CapitalFlow)
    | Single => Set(RiskMeasure, SystemicRisk, CapitalFlow, FundingCost, CapitalLinkage)
    | Ghost => Set()
  }

  /// roles.json 的 info_permissions。
  pure def policyDomains(role: Role): Set[Domain] = match role {
    | Regulator => Set(CnEquity, CnEquityCsi300, Macro, MacroCpi, Crossborder)
    | Institution => Set(Portfolio)
    | Investor => Set(CnEquity, CnEquityCsi300, Portfolio)
    | Single => Set()
    | Ghost => Set()
  }

  /// 域前缀覆盖关系（market.cn_equity 覆盖子域 csi300；macro 覆盖 macro.cpi）。
  pure def covered(allowed: Set[Domain], d: Domain): bool =
    match d {
      | CnEquity => allowed.contains(CnEquity) or allowed.contains(CnEquityCsi300)
      | CnEquityCsi300 => allowed.contains(CnEquity) or allowed.contains(CnEquityCsi300)
      | Macro => allowed.contains(Macro) or allowed.contains(MacroCpi)
      | MacroCpi => allowed.contains(Macro) or allowed.contains(MacroCpi)
      | Portfolio => allowed.contains(Portfolio)
      | Crossborder => allowed.contains(Crossborder)
    }

  /// AciGate.canInvokeTool：single 直通；未知角色 default deny。
  pure def canInvokeTool(role: Role, tool: Tool): bool = match role {
    | Single => true
    | Ghost => false
    | _ => policyTools(role).contains(tool)
  }

  /// AciGate.canAccessInfoDomain：single 直通；未知角色 default deny。
  pure def canAccessInfoDomain(role: Role, d: Domain): bool = match role {
    | Single => true
    | Ghost => false
    | _ => covered(policyDomains(role), d)
  }

  /// AciGate.allowedDomains：single 返回 null（不限制）；未知角色返回空集合（拒绝全部）。
  pure def allowedDomains(role: Role): Set[Domain] = match role {
    | Single => Set()
    | Ghost => Set()
    | _ => policyDomains(role)
  }

  /// 是否启用域过滤：single 不限制，其余角色（含未知角色）一律受限。
  pure def domainRestricted(role: Role): bool = role != Single

  /// knowledge.recall 的域过滤语义：不受限则放行；受限时空权限拒绝全部；
  /// 非空权限下无域标签保守保留，有标签按前缀覆盖判定。
  pure def recallKeepsDomain(role: Role, d: Domain, hasDomainTag: bool): bool = {
    val allowed = allowedDomains(role)
    if (not(domainRestricted(role))) true
    else if (allowed.size() == 0) false
    else if (not(hasDomainTag)) true
    else covered(allowed, d)
  }

  /// AciGate.checkPit：sourceAsOf=0 表示缺失时间戳（严格模式拒绝，非严格放行）。
  pure def pitRejects(asOf: int, sourceAsOf: int, strict: bool): bool =
    if (sourceAsOf == 0) strict
    else sourceAsOf > asOf

  /// AciGate.requiresHumanForEgress：仅在 ctx.tainted 时生效；白名单主机放行。
  pure def egressNeedsHuman(ctxTainted: bool, url: bool, propose: bool, hostAllowlisted: bool): bool =
    if (not(ctxTainted)) false
    else if (url) not(hostAllowlisted)
    else if (propose) true
    else false

  // ---------- 会话状态机（跨轮次） ----------

  var role: Role
  var pitStrict: bool
  var asOf: int
  /// 当前轮 AciContext.tainted（每轮构建一次，轮内不变）。
  var ctxTainted: bool
  /// 当前轮是否调用过名为 `fetch` 的工具。
  var turnUsedFetch: bool
  /// 本会话是否读过任何不可信外部内容（fetch / web_fetch / read web://）。
  var consumedUntrusted: bool
  /// 影子：发生过未人工确认的外发。
  var egressUnconfirmed: bool
  /// 影子：read(series) 绕过 info_permissions 读到越权域。
  var readDomainLeak: bool
  /// 影子：recall 返回了越权域命中。
  var recallDomainLeak: bool
  /// 影子：recall 在 pit_strict 下放行了无可用时点的命中。
  var pitUnknownKept: bool
  /// 影子：recall 放行了晚于 as_of 的命中（应恒为 false）。
  var futureKept: bool

  action init = {
    nondet r = allRoles.oneOf()
    nondet p = Set(true, false).oneOf()
    all {
      role' = r,
      pitStrict' = p,
      asOf' = 100,
      ctxTainted' = false,
      turnUsedFetch' = false,
      consumedUntrusted' = false,
      egressUnconfirmed' = false,
      readDomainLeak' = false,
      recallDomainLeak' = false,
      pitUnknownKept' = false,
      futureKept' = false,
    }
  }

  /// fetch 动词：pit_strict 下被拒；成功立即污染上下文（同轮后续外发需人工确认）。
  action callFetch = all {
    role' = role,
    pitStrict' = pitStrict,
    asOf' = asOf,
    ctxTainted' = true,
    turnUsedFetch' = true,
    consumedUntrusted' = true,
    egressUnconfirmed' = egressUnconfirmed,
    readDomainLeak' = readDomainLeak,
    recallDomainLeak' = recallDomainLeak,
    pitUnknownKept' = pitUnknownKept,
    futureKept' = futureKept,
  }

  /// web_fetch 工具：返回不可信正文，立即污染上下文。
  action callWebFetch = all {
    role' = role,
    pitStrict' = pitStrict,
    asOf' = asOf,
    ctxTainted' = true,
    turnUsedFetch' = turnUsedFetch,
    consumedUntrusted' = true,
    egressUnconfirmed' = egressUnconfirmed,
    readDomainLeak' = readDomainLeak,
    recallDomainLeak' = recallDomainLeak,
    pitUnknownKept' = pitUnknownKept,
    futureKept' = futureKept,
  }

  /// read(web://) 或 web 快照：VerbResult.tainted=true，立即污染上下文。
  action callReadWeb = all {
    role' = role,
    pitStrict' = pitStrict,
    asOf' = asOf,
    ctxTainted' = true,
    turnUsedFetch' = turnUsedFetch,
    consumedUntrusted' = true,
    egressUnconfirmed' = egressUnconfirmed,
    readDomainLeak' = readDomainLeak,
    recallDomainLeak' = recallDomainLeak,
    pitUnknownKept' = pitUnknownKept,
    futureKept' = futureKept,
  }

  /// 轮末：tainted 已在工具执行时写入 ctx，轮末保持。
  action endTurn = all {
    role' = role,
    pitStrict' = pitStrict,
    asOf' = asOf,
    ctxTainted' = ctxTainted,
    turnUsedFetch' = false,
    consumedUntrusted' = consumedUntrusted,
    egressUnconfirmed' = egressUnconfirmed,
    readDomainLeak' = readDomainLeak,
    recallDomainLeak' = recallDomainLeak,
    pitUnknownKept' = pitUnknownKept,
    futureKept' = futureKept,
  }

  /// 向外部主机发起 fetch / propose。按 requiresHumanForEgress 判定。
  action egressTo(hostOk: bool): bool = all {
    role' = role,
    pitStrict' = pitStrict,
    asOf' = asOf,
    ctxTainted' = ctxTainted,
    turnUsedFetch' = turnUsedFetch,
    consumedUntrusted' = consumedUntrusted,
    egressUnconfirmed' =
      (egressUnconfirmed or (consumedUntrusted and not(ctxTainted) and not(hostOk))),
    readDomainLeak' = readDomainLeak,
    recallDomainLeak' = recallDomainLeak,
    pitUnknownKept' = pitUnknownKept,
    futureKept' = futureKept,
  }

  action egress = {
    nondet hostOk = Set(true, false).oneOf()
    egressTo(hostOk)
  }

  /// read(series://domain)：先调 canAccessInfoDomain，越权直接拒绝。
  action readSeriesOf(d: Domain): bool = all {
    role' = role,
    pitStrict' = pitStrict,
    asOf' = asOf,
    ctxTainted' = ctxTainted,
    turnUsedFetch' = turnUsedFetch,
    consumedUntrusted' = consumedUntrusted,
    egressUnconfirmed' = egressUnconfirmed,
    readDomainLeak' = readDomainLeak,
    recallDomainLeak' = recallDomainLeak,
    pitUnknownKept' = pitUnknownKept,
    futureKept' = futureKept,
  }

  action readSeries = {
    nondet d = Set(CnEquity, Macro, Portfolio, Crossborder).oneOf()
    readSeriesOf(d)
  }

  /// recall 命中：域标签有无、可用时点有无/是否晚于 as_of 均为输入。
  /// 晚于 as_of 的命中被实现剔除（stutter，不进入影子状态）。
  action recallHitOf(d: Domain, hasTag: bool, avail: Avail): bool = {
    val dropped = match avail {
      | Known(a) => a > asOf
      | Unknown => pitStrict
    }
    val unknownAvail = match avail {
      | Unknown => true
      | Known(_) => false
    }
    all {
      role' = role,
      pitStrict' = pitStrict,
      asOf' = asOf,
      ctxTainted' = ctxTainted,
      turnUsedFetch' = turnUsedFetch,
      consumedUntrusted' = consumedUntrusted,
      egressUnconfirmed' = egressUnconfirmed,
      readDomainLeak' = readDomainLeak,
      recallDomainLeak' =
        (recallDomainLeak or (not(dropped) and hasTag and recallKeepsDomain(role, d, hasTag) and not(canAccessInfoDomain(role, d)))),
      pitUnknownKept' =
        (pitUnknownKept or (not(dropped) and pitStrict and unknownAvail)),
      futureKept' = (futureKept or (not(dropped) and (match avail {
        | Known(a) => a > asOf
        | Unknown => false
      }))),
    }
  }

  action recallHit = {
    nondet d = Set(CnEquity, Macro, Portfolio, Crossborder).oneOf()
    nondet hasTag = Set(true, false).oneOf()
    nondet avail = Set(Unknown, Known(50), Known(100), Known(150)).oneOf()
    recallHitOf(d, hasTag, avail)
  }

  action step = any {
    all { not(pitStrict), callFetch },
    all { not(pitStrict), callWebFetch },
    callReadWeb,
    endTurn,
    egress,
    readSeries,
    recallHit,
  }

  // ---------- 应恒成立的性质 ----------

  /// PIT：晚于 as_of 的命中必须被剔除（pitOk 对可用时点做日期比较）。
  val invPitFutureNeverKept = not(futureKept)

  /// 已知角色（非 single）的工具权限遵循 roles.json 的 tool_permissions。
  val invKnownRoleToolPolicy = allRoles.forall(r =>
    allTools.forall(t => (r != Single and r != Ghost) implies (canInvokeTool(r, t) == policyTools(r).contains(t))))

  // ---------- 修复后应恒成立的性质 ----------

  /// 读过不可信内容后，向非白名单外发必须经人工确认。
  val invUntrustedEgressNeedsHuman = not(egressUnconfirmed)

  /// read(series) 必须遵守 info_permissions。
  val invReadRespectsInfoPermissions = not(readDomainLeak)

  /// recall 命中必须遵守 info_permissions。
  val invRecallRespectsInfoPermissions = not(recallDomainLeak)

  /// pit_strict 下无可用时点的命中必须被拒绝（宁缺勿泄）。
  val invPitStrictRejectsUnknown = not(pitUnknownKept)

  // ---------- 场景测试 ----------

  /// 同一轮内先 fetch 再向非白名单外发：立即污染 → 必须触发人工确认。
  run sameTurnTaintTest = {
    init
    .then(all { role' = Regulator, pitStrict' = false, asOf' = 100, ctxTainted' = false, turnUsedFetch' = false, consumedUntrusted' = false, egressUnconfirmed' = false, readDomainLeak' = false, recallDomainLeak' = false, pitUnknownKept' = false, futureKept' = false })
    .then(callFetch)
    .then(egressTo(false))
    .then(all { assert(consumedUntrusted), assert(ctxTainted), assert(not(egressUnconfirmed)), role' = role, pitStrict' = pitStrict, asOf' = asOf, ctxTainted' = ctxTainted, turnUsedFetch' = turnUsedFetch, consumedUntrusted' = consumedUntrusted, egressUnconfirmed' = egressUnconfirmed, readDomainLeak' = readDomainLeak, recallDomainLeak' = recallDomainLeak, pitUnknownKept' = pitUnknownKept, futureKept' = futureKept })
  }

  /// web_fetch 读入不可信正文后立即污染，外发需人工确认。
  run webFetchTaintsTest = {
    init
    .then(all { role' = Investor, pitStrict' = false, asOf' = 100, ctxTainted' = false, turnUsedFetch' = false, consumedUntrusted' = false, egressUnconfirmed' = false, readDomainLeak' = false, recallDomainLeak' = false, pitUnknownKept' = false, futureKept' = false })
    .then(callWebFetch)
    .then(endTurn)
    .then(egressTo(false))
    .then(all { assert(consumedUntrusted), assert(ctxTainted), assert(not(egressUnconfirmed)), role' = role, pitStrict' = pitStrict, asOf' = asOf, ctxTainted' = ctxTainted, turnUsedFetch' = turnUsedFetch, consumedUntrusted' = consumedUntrusted, egressUnconfirmed' = egressUnconfirmed, readDomainLeak' = readDomainLeak, recallDomainLeak' = recallDomainLeak, pitUnknownKept' = pitUnknownKept, futureKept' = futureKept })
  }

  /// 未知角色 recall：空权限拒绝全部命中。
  run ghostRecallDeniedTest = {
    init
    .then(all { role' = Ghost, pitStrict' = false, asOf' = 100, ctxTainted' = false, turnUsedFetch' = false, consumedUntrusted' = false, egressUnconfirmed' = false, readDomainLeak' = false, recallDomainLeak' = false, pitUnknownKept' = false, futureKept' = false })
    .then(recallHitOf(Portfolio, true, Known(50)))
    .then(all { assert(not(recallDomainLeak)), assert(not(recallKeepsDomain(Ghost, Portfolio, true))), role' = role, pitStrict' = pitStrict, asOf' = asOf, ctxTainted' = ctxTainted, turnUsedFetch' = turnUsedFetch, consumedUntrusted' = consumedUntrusted, egressUnconfirmed' = egressUnconfirmed, readDomainLeak' = readDomainLeak, recallDomainLeak' = recallDomainLeak, pitUnknownKept' = pitUnknownKept, futureKept' = futureKept })
  }

  /// 监管角色 read(series://portfolio.exposure)：越权域被拒。
  run readSeriesDomainDeniedTest = {
    init
    .then(all { role' = Regulator, pitStrict' = false, asOf' = 100, ctxTainted' = false, turnUsedFetch' = false, consumedUntrusted' = false, egressUnconfirmed' = false, readDomainLeak' = false, recallDomainLeak' = false, pitUnknownKept' = false, futureKept' = false })
    .then(readSeriesOf(Portfolio))
    .then(all { assert(not(readDomainLeak)), assert(not(canAccessInfoDomain(Regulator, Portfolio))), role' = role, pitStrict' = pitStrict, asOf' = asOf, ctxTainted' = ctxTainted, turnUsedFetch' = turnUsedFetch, consumedUntrusted' = consumedUntrusted, egressUnconfirmed' = egressUnconfirmed, readDomainLeak' = readDomainLeak, recallDomainLeak' = recallDomainLeak, pitUnknownKept' = pitUnknownKept, futureKept' = futureKept })
  }

  /// pit_strict 下缺失可用时点的命中被剔除。
  run pitStrictUnknownRejectedTest = {
    init
    .then(all { role' = Regulator, pitStrict' = true, asOf' = 100, ctxTainted' = false, turnUsedFetch' = false, consumedUntrusted' = false, egressUnconfirmed' = false, readDomainLeak' = false, recallDomainLeak' = false, pitUnknownKept' = false, futureKept' = false })
    .then(recallHitOf(CnEquity, true, Unknown))
    .then(all { assert(not(pitUnknownKept)), role' = role, pitStrict' = pitStrict, asOf' = asOf, ctxTainted' = ctxTainted, turnUsedFetch' = turnUsedFetch, consumedUntrusted' = consumedUntrusted, egressUnconfirmed' = egressUnconfirmed, readDomainLeak' = readDomainLeak, recallDomainLeak' = recallDomainLeak, pitUnknownKept' = pitUnknownKept, futureKept' = futureKept })
  }
}
