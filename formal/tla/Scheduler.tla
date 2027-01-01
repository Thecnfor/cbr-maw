---------------------------- MODULE Scheduler ----------------------------
(***************************************************************************)
(* 监控调度 busy 串行化：冷却/日上限/token 预算闸门。                      *)
(* 对应实现：packages/core/src/monitor/scheduler.ts                        *)
(***************************************************************************)
EXTENDS Integers, TLC

MaxRunsPerDay == 2
DailyTokenBudget == 300
EstTokensPerRun == 200
CooldownMinutes == 60

VARIABLES day, runsToday, tokensToday, lastFullRunAt, now, inFlight,
          busy, nextJob, capExceeded, budgetExceeded

vars == <<day, runsToday, tokensToday, lastFullRunAt, now, inFlight,
          busy, nextJob, capExceeded, budgetExceeded>>

Init ==
  /\ day = 1
  /\ runsToday = 0
  /\ tokensToday = 0
  /\ lastFullRunAt = -1
  /\ now = 0
  /\ inFlight = {}
  /\ busy = FALSE
  /\ nextJob = 1
  /\ capExceeded = FALSE
  /\ budgetExceeded = FALSE

CanDecideFullRun ==
  /\ lastFullRunAt < 0 \/ now - lastFullRunAt >= CooldownMinutes
  /\ runsToday < MaxRunsPerDay
  /\ tokensToday + EstTokensPerRun <= DailyTokenBudget

Tick ==
  /\ now < 130
  /\ now' \in {now, now + 1, now + 61}
  /\ UNCHANGED <<day, runsToday, tokensToday, lastFullRunAt, inFlight,
                  busy, nextJob, capExceeded, budgetExceeded>>

Trigger ==
  /\ IF ~busy /\ CanDecideFullRun
     THEN /\ inFlight' = inFlight \cup {nextJob}
          /\ nextJob' = IF nextJob < 3 THEN nextJob + 1 ELSE nextJob
          /\ busy' = TRUE
     ELSE /\ inFlight' = inFlight
          /\ nextJob' = nextJob
          /\ busy' = busy
  /\ UNCHANGED <<day, runsToday, tokensToday, lastFullRunAt, now,
                  capExceeded, budgetExceeded>>

Finish(j) ==
  /\ j \in inFlight
  /\ runsToday' = runsToday + 1
  /\ tokensToday' = tokensToday + EstTokensPerRun
  /\ lastFullRunAt' = now
  /\ inFlight' = inFlight \ {j}
  /\ busy' = FALSE
  /\ capExceeded' = (capExceeded \/ (runsToday + 1 > MaxRunsPerDay))
  /\ budgetExceeded' = (budgetExceeded \/ (tokensToday + EstTokensPerRun > DailyTokenBudget))
  /\ UNCHANGED <<day, now, nextJob>>

CrossDay ==
  /\ day < 2
  /\ now < 130
  /\ day' = day + 1
  /\ runsToday' = 0
  /\ tokensToday' = 0
  /\ now' = now + 1
  /\ UNCHANGED <<lastFullRunAt, inFlight, busy, nextJob, capExceeded, budgetExceeded>>

Next ==
  \/ Tick
  \/ Trigger
  \/ \E j \in inFlight : Finish(j)
  \/ CrossDay

Spec == Init /\ [][Next]_vars

(* ---------- 应恒成立的安全性质 ---------- *)
CountersMonotonic == runsToday >= 0 /\ tokensToday >= 0

(* ---------- 应恒成立：busy 串行化后不突破上限/预算 ---------- *)
DailyCapRespected == ~capExceeded
DailyBudgetRespected == ~budgetExceeded
SingleInFlight == inFlight = {} \/ \E j \in inFlight : inFlight = {j}

====
