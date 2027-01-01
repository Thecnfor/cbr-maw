---------------------------- MODULE RunManager ---------------------------
(***************************************************************************)
(* 会话 run 生命周期：stopSessionRunAndWait 等待收尾与等待人工确认的 abort。 *)
(* 对应实现：packages/core/src/agent/run-manager.ts、chat-service.ts        *)
(***************************************************************************)
EXTENDS Naturals, TLC

Phases == {"Running", "WaitingHuman", "Done"}

VARIABLES activeRun, nextRun, phase, aborted, pendingAction, zombieActive,
          overlap, abortStuck, outOfOrderPersist

vars == <<activeRun, nextRun, phase, aborted, pendingAction, zombieActive,
          overlap, abortStuck, outOfOrderPersist>>

Init ==
  /\ activeRun = 0
  /\ nextRun = 1
  /\ phase = "Done"
  /\ aborted = FALSE
  /\ pendingAction = FALSE
  /\ zombieActive = FALSE
  /\ overlap = FALSE
  /\ abortStuck = FALSE
  /\ outOfOrderPersist = FALSE

StartRun ==
  /\ nextRun <= 2
  /\ activeRun = 0
  /\ activeRun' = nextRun
  /\ nextRun' = nextRun + 1
  /\ phase' = "Running"
  /\ aborted' = FALSE
  /\ pendingAction' = FALSE
  /\ UNCHANGED <<zombieActive, overlap, abortStuck, outOfOrderPersist>>

AskHuman ==
  /\ activeRun /= 0 /\ phase = "Running"
  /\ phase' = "WaitingHuman"
  /\ pendingAction' = TRUE
  /\ UNCHANGED <<activeRun, nextRun, aborted, zombieActive, overlap,
                  abortStuck, outOfOrderPersist>>

ResolveAction ==
  /\ pendingAction
  /\ phase' = "Running"
  /\ pendingAction' = FALSE
  /\ UNCHANGED <<activeRun, nextRun, aborted, zombieActive, overlap,
                  abortStuck, outOfOrderPersist>>

AbortRun ==
  /\ activeRun /= 0
  /\ aborted' = TRUE
  /\ UNCHANGED <<activeRun, nextRun, phase, pendingAction, zombieActive,
                  overlap, abortStuck, outOfOrderPersist>>

AbortWaiting ==
  /\ activeRun /= 0 /\ phase = "WaitingHuman" /\ aborted
  /\ phase' = "Running"
  /\ pendingAction' = FALSE
  /\ UNCHANGED <<activeRun, nextRun, aborted, zombieActive, overlap,
                  abortStuck, outOfOrderPersist>>

HumanTimeout ==
  /\ activeRun /= 0 /\ phase = "WaitingHuman"
  /\ phase' = "Running"
  /\ pendingAction' = FALSE
  /\ UNCHANGED <<activeRun, nextRun, aborted, zombieActive, overlap,
                  abortStuck, outOfOrderPersist>>

FinishRun ==
  /\ activeRun /= 0
  /\ activeRun' = 0
  /\ phase' = "Done"
  /\ aborted' = FALSE
  /\ pendingAction' = FALSE
  /\ outOfOrderPersist' = (outOfOrderPersist \/ zombieActive)
  /\ UNCHANGED <<nextRun, zombieActive, overlap, abortStuck>>

Next ==
  \/ StartRun
  \/ AskHuman
  \/ ResolveAction
  \/ AbortRun
  \/ AbortWaiting
  \/ HumanTimeout
  \/ FinishRun

Spec == Init /\ [][Next]_vars

(* ---------- 应恒成立的安全性质 ---------- *)
PendingOnlyWhileWaiting == pendingAction => (activeRun /= 0 /\ phase = "WaitingHuman")

(* ---------- 应恒成立：单会话单活跃 run；等待中 abort 必须释放 ---------- *)
SingleActiveRunPerSession == ~overlap
AbortWaitingReleases == ~abortStuck

====
