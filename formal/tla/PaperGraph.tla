---------------------------- MODULE PaperGraph ----------------------------
(***************************************************************************)
(* R0-R5 论文轨道模型：HITL 中断/恢复、recheck 回边、失败降级。            *)
(* 对应实现：packages/core/src/agents/paper-graph.ts                      *)
(***************************************************************************)
EXTENDS Naturals, TLC

Roles == {"Regulator", "Institution", "Investor"}
Policies == {"Off", "OnConflictOrError", "EveryStage"}
PostR0 == {"R1", "R2", "R3", "R4", "HitlGate", "SuspendedR4", "RegFeedback", "R5", "MemoryWriteback", "Done"}
CmdSet == {"RetryNode", "SkipDegraded", "Resume", "AdoptOrOverride",
           "RecheckRegulator", "RecheckInstitution", "RecheckInvestor"}

VARIABLES stage, pendingRoles, hasCard, failed, skipped, recheck, policy,
          conflictsUnresolved, limitations, pendingRecheck, cmd

vars == <<stage, pendingRoles, hasCard, failed, skipped, recheck, policy,
          conflictsUnresolved, limitations, pendingRecheck, cmd>>

Init ==
  /\ stage = "Mi"
  /\ pendingRoles = {}
  /\ hasCard = [r \in Roles |-> FALSE]
  /\ failed = {}
  /\ skipped = {}
  /\ recheck = {}
  /\ policy \in Policies
  /\ conflictsUnresolved \in BOOLEAN
  /\ limitations = 0
  /\ pendingRecheck = {}
  /\ cmd = "Resume"

RoleWouldNoop(r) ==
  (r \in skipped /\ r \notin recheck) \/ (hasCard[r] /\ r \notin failed /\ r \notin recheck)

StepMi ==
  /\ stage = "Mi"
  /\ stage' = "Memory"
  /\ UNCHANGED <<pendingRoles, hasCard, failed, skipped, recheck, policy,
                  conflictsUnresolved, limitations, pendingRecheck, cmd>>

StepMemory ==
  /\ stage = "Memory"
  /\ stage' = "R0Dispatch"
  /\ UNCHANGED <<pendingRoles, hasCard, failed, skipped, recheck, policy,
                  conflictsUnresolved, limitations, pendingRecheck, cmd>>

R0Dispatch ==
  /\ stage = "R0Dispatch"
  /\ stage' = "R0Roles"
  /\ pendingRoles' = Roles
  /\ UNCHANGED <<hasCard, failed, skipped, recheck, policy, conflictsUnresolved,
                  limitations, pendingRecheck, cmd>>

RoleNoop(r) ==
  /\ r \in pendingRoles
  /\ RoleWouldNoop(r)
  /\ pendingRoles' = pendingRoles \ {r}
  /\ UNCHANGED <<stage, hasCard, failed, skipped, recheck, policy,
                  conflictsUnresolved, limitations, pendingRecheck, cmd>>

RoleSucceeds(r) ==
  /\ r \in pendingRoles
  /\ ~RoleWouldNoop(r)
  /\ pendingRoles' = pendingRoles \ {r}
  /\ hasCard' = [hasCard EXCEPT ![r] = TRUE]
  /\ failed' = failed \ {r}
  /\ skipped' = skipped \ {r}
  /\ pendingRecheck' = pendingRecheck \ {r}
  /\ UNCHANGED <<stage, recheck, policy, conflictsUnresolved, limitations, cmd>>

RoleFails(r) ==
  /\ r \in pendingRoles
  /\ ~RoleWouldNoop(r)
  /\ pendingRoles' = pendingRoles \ {r}
  /\ failed' = failed \cup {r}
  /\ skipped' = skipped \ {r}
  /\ pendingRecheck' = pendingRecheck \ {r}
  /\ UNCHANGED <<stage, hasCard, recheck, policy, conflictsUnresolved, limitations, cmd>>

R0GatePass ==
  /\ stage = "R0Roles"
  /\ pendingRoles = {}
  /\ failed = {}
  /\ stage' = "R1"
  /\ recheck' = {}
  /\ UNCHANGED <<pendingRoles, hasCard, failed, skipped, policy,
                  conflictsUnresolved, limitations, pendingRecheck, cmd>>

R0GateOffSkip ==
  /\ stage = "R0Roles"
  /\ pendingRoles = {}
  /\ failed /= {}
  /\ policy = "Off"
  /\ limitations < 2
  /\ stage' = "R1"
  /\ skipped' = skipped \cup failed
  /\ failed' = {}
  /\ recheck' = {}
  /\ limitations' = limitations + 1
  /\ UNCHANGED <<pendingRoles, hasCard, policy, conflictsUnresolved, pendingRecheck, cmd>>

R0GateSuspend ==
  /\ stage = "R0Roles"
  /\ pendingRoles = {}
  /\ failed /= {}
  /\ policy /= "Off"
  /\ stage' = "SuspendedR0"
  /\ cmd' \in {"RetryNode", "SkipDegraded"}
  /\ recheck' = {}
  /\ UNCHANGED <<pendingRoles, hasCard, failed, skipped, policy,
                  conflictsUnresolved, limitations, pendingRecheck>>

ResumeR0Skip ==
  /\ stage = "SuspendedR0"
  /\ cmd = "SkipDegraded"
  /\ limitations < 2
  /\ stage' = "R1"
  /\ skipped' = skipped \cup failed
  /\ failed' = {}
  /\ recheck' = {}
  /\ limitations' = limitations + 1
  /\ UNCHANGED <<pendingRoles, hasCard, policy, conflictsUnresolved, pendingRecheck, cmd>>

ResumeR0Retry ==
  /\ stage = "SuspendedR0"
  /\ cmd /= "SkipDegraded"
  /\ stage' = "R0Dispatch"
  /\ recheck' = failed
  /\ failed' = {}
  /\ UNCHANGED <<pendingRoles, hasCard, skipped, policy, conflictsUnresolved, limitations, pendingRecheck, cmd>>

Advance(s, t) ==
  /\ stage = s
  /\ stage' = t
  /\ UNCHANGED <<pendingRoles, hasCard, failed, skipped, recheck, policy,
                  conflictsUnresolved, limitations, pendingRecheck, cmd>>

HitlGatePass ==
  /\ stage = "HitlGate"
  /\ ~(policy = "EveryStage" \/ (policy = "OnConflictOrError" /\ conflictsUnresolved))
  /\ stage' = "RegFeedback"
  /\ UNCHANGED <<pendingRoles, hasCard, failed, skipped, recheck, policy,
                  conflictsUnresolved, limitations, pendingRecheck, cmd>>

HitlGateSuspend ==
  /\ stage = "HitlGate"
  /\ (policy = "EveryStage" \/ (policy = "OnConflictOrError" /\ conflictsUnresolved))
  /\ stage' = "SuspendedR4"
  /\ cmd' \in CmdSet
  /\ UNCHANGED <<pendingRoles, hasCard, failed, skipped, recheck, policy,
                  conflictsUnresolved, limitations, pendingRecheck>>

ResumeR4 ==
  /\ stage = "SuspendedR4"
  /\ stage' = IF cmd \in {"RecheckRegulator", "RecheckInstitution", "RecheckInvestor"}
              THEN "R0Dispatch" ELSE "RegFeedback"
  /\ recheck' = CASE cmd = "RecheckRegulator" -> {"Regulator"}
                     [] cmd = "RecheckInstitution" -> {"Institution"}
                     [] cmd = "RecheckInvestor" -> {"Investor"}
                     [] OTHER -> {}
  /\ pendingRecheck' = CASE cmd = "RecheckRegulator" -> pendingRecheck \cup {"Regulator"}
                           [] cmd = "RecheckInstitution" -> pendingRecheck \cup {"Institution"}
                           [] cmd = "RecheckInvestor" -> pendingRecheck \cup {"Investor"}
                           [] OTHER -> pendingRecheck
  /\ conflictsUnresolved' = IF cmd = "AdoptOrOverride" THEN FALSE ELSE conflictsUnresolved
  /\ UNCHANGED <<pendingRoles, hasCard, failed, skipped, policy, limitations, cmd>>

Next ==
  \/ StepMi
  \/ StepMemory
  \/ R0Dispatch
  \/ \E r \in pendingRoles : RoleNoop(r) \/ RoleSucceeds(r) \/ RoleFails(r)
  \/ R0GatePass \/ R0GateOffSkip \/ R0GateSuspend
  \/ ResumeR0Skip \/ ResumeR0Retry
  \/ Advance("R1", "R2")
  \/ Advance("R2", "R3")
  \/ Advance("R3", "R4")
  \/ Advance("R4", "HitlGate")
  \/ HitlGatePass \/ HitlGateSuspend
  \/ ResumeR4
  \/ Advance("RegFeedback", "R5")
  \/ Advance("R5", "MemoryWriteback")
  \/ Advance("MemoryWriteback", "Done")

Spec == Init /\ [][Next]_vars

(* ---------- 应恒成立的安全性质 ---------- *)
FailedCleared == stage \in PostR0 => failed = {}

(* ---------- 应恒成立：request_recheck 必须真正重跑目标角色 ---------- *)
RecheckExecuted == stage \in PostR0 => pendingRecheck = {}

====
