-------------------------- MODULE ChatLifecycle --------------------------
(***************************************************************************)
(* 前端对话状态机：流式/取消/看门狗/轮询/终态对账/调查回填竞态。            *)
(* 对应实现：apps/desktop/src/renderer/store/chat.ts、chat-reconcile.ts    *)
(***************************************************************************)
EXTENDS Naturals, TLC

VARIABLES running, kind, attached, stale, pendingAction, optimistic, draft,
          draftLost, serverAlive, epoch, reconcilePending, reconcileEpoch,
          reloadPending, reloadEpoch, staleClobber

vars == <<running, kind, attached, stale, pendingAction, optimistic, draft,
          draftLost, serverAlive, epoch, reconcilePending, reconcileEpoch,
          reloadPending, reloadEpoch, staleClobber>>

Init ==
  /\ running = FALSE
  /\ kind = "None"
  /\ attached = FALSE
  /\ stale = FALSE
  /\ pendingAction = FALSE
  /\ optimistic = FALSE
  /\ draft = FALSE
  /\ draftLost = FALSE
  /\ serverAlive = TRUE
  /\ epoch = 0
  /\ reconcilePending = FALSE
  /\ reconcileEpoch = 0
  /\ reloadPending = FALSE
  /\ reloadEpoch = 0
  /\ staleClobber = FALSE

SetDraft ==
  /\ draft' = TRUE
  /\ UNCHANGED <<kind, running, attached, stale, pendingAction, optimistic,
                  draftLost, serverAlive, epoch, reconcilePending,
                  reconcileEpoch, reloadPending, reloadEpoch, staleClobber>>

SendWhileRunning ==
  /\ running
  /\ draft' = draft
  /\ draftLost' = draftLost
  /\ UNCHANGED <<kind, running, attached, stale, pendingAction, optimistic,
                  serverAlive, epoch, reconcilePending, reconcileEpoch,
                  reloadPending, reloadEpoch, staleClobber>>

SendIdle ==
  /\ ~running
  /\ running' = TRUE
  /\ attached' = TRUE
  /\ optimistic' = TRUE
  /\ draft' = FALSE
  /\ stale' = FALSE
  /\ pendingAction' = FALSE
  /\ epoch' = IF epoch < 2 THEN epoch + 1 ELSE epoch
  /\ kind' = "Chat"
  /\ UNCHANGED <<draftLost, serverAlive, reconcilePending, reconcileEpoch,
                  reloadPending, reloadEpoch, staleClobber>>

StreamEvent ==
  /\ running /\ attached /\ serverAlive
  /\ stale' = FALSE
  /\ optimistic' = FALSE
  /\ UNCHANGED <<kind, running, attached, pendingAction, draft, draftLost,
                  serverAlive, epoch, reconcilePending, reconcileEpoch,
                  reloadPending, reloadEpoch, staleClobber>>

ActionRequest ==
  /\ running /\ attached /\ serverAlive /\ ~pendingAction
  /\ pendingAction' = TRUE
  /\ UNCHANGED <<kind, running, attached, stale, optimistic, draft, draftLost,
                  serverAlive, epoch, reconcilePending, reconcileEpoch,
                  reloadPending, reloadEpoch, staleClobber>>

TerminalEvent ==
  /\ running /\ attached /\ serverAlive
  /\ reconcilePending' = TRUE
  /\ reconcileEpoch' = epoch
  /\ UNCHANGED <<kind, running, attached, stale, pendingAction, optimistic, draft,
                  draftLost, serverAlive, epoch, reloadPending, reloadEpoch,
                  staleClobber>>

ReconcileResolve ==
  /\ reconcilePending
  /\ IF reconcileEpoch = epoch
     THEN /\ running' = FALSE
          /\ attached' = FALSE
          /\ optimistic' = FALSE
          /\ pendingAction' = FALSE
          /\ stale' = FALSE
     ELSE /\ UNCHANGED <<kind, running, attached, optimistic, pendingAction, stale>>
  /\ reconcilePending' = FALSE
  /\ UNCHANGED <<kind, draft, draftLost, serverAlive, epoch, reconcileEpoch,
                  reloadPending, reloadEpoch, staleClobber>>

MarkStale ==
  /\ running /\ attached
  /\ stale' = TRUE
  /\ UNCHANGED <<kind, running, attached, pendingAction, optimistic, draft,
                  draftLost, serverAlive, epoch, reconcilePending,
                  reconcileEpoch, reloadPending, reloadEpoch, staleClobber>>

Watchdog ==
  /\ running /\ attached /\ stale
  /\ attached' = FALSE
  /\ UNCHANGED <<kind, running, stale, pendingAction, optimistic, draft,
                  draftLost, serverAlive, epoch, reconcilePending,
                  reconcileEpoch, reloadPending, reloadEpoch, staleClobber>>

PollNoRun ==
  /\ running /\ ~attached
  /\ reconcilePending' = TRUE
  /\ reconcileEpoch' = epoch
  /\ UNCHANGED <<kind, running, attached, stale, pendingAction, optimistic, draft,
                  draftLost, serverAlive, epoch, reloadPending, reloadEpoch,
                  staleClobber>>

StopNoop ==
  /\ UNCHANGED vars

ServerDies ==
  /\ serverAlive' = FALSE
  /\ UNCHANGED <<kind, running, attached, stale, pendingAction, optimistic, draft,
                  draftLost, epoch, reconcilePending, reconcileEpoch,
                  reloadPending, reloadEpoch, staleClobber>>

InvestigationStart ==
  /\ ~running
  /\ running' = TRUE
  /\ attached' = TRUE
  /\ optimistic' = FALSE
  /\ draft' = FALSE
  /\ stale' = FALSE
  /\ kind' = "Investigation"
  /\ epoch' = IF epoch < 2 THEN epoch + 1 ELSE epoch
  /\ UNCHANGED <<pendingAction, draftLost, serverAlive,
                  reconcilePending, reconcileEpoch, reloadPending,
                  reloadEpoch, staleClobber>>

InvestigationFinish ==
  /\ running /\ kind = "Investigation"
  /\ running' = FALSE
  /\ attached' = FALSE
  /\ pendingAction' = FALSE
  /\ reloadPending' = TRUE
  /\ reloadEpoch' = epoch
  /\ UNCHANGED <<kind, stale, optimistic, draft, draftLost,
                  serverAlive, epoch, reconcilePending, reconcileEpoch,
                  staleClobber>>

ReloadResolve ==
  /\ reloadPending /\ reloadEpoch = epoch
  /\ reloadPending' = FALSE
  /\ UNCHANGED <<kind, running, attached, stale, pendingAction, optimistic, draft,
                  draftLost, serverAlive, epoch, reconcilePending,
                  reconcileEpoch, reloadEpoch, staleClobber>>

ReloadDiscard ==
  /\ reloadPending /\ reloadEpoch /= epoch
  /\ reloadPending' = FALSE
  /\ UNCHANGED <<kind, running, attached, stale, pendingAction, optimistic, draft,
                  draftLost, serverAlive, epoch, reconcilePending,
                  reconcileEpoch, reloadEpoch, staleClobber>>

HumanResolve ==
  /\ running /\ pendingAction
  /\ pendingAction' = FALSE
  /\ UNCHANGED <<kind, running, attached, stale, optimistic, draft, draftLost,
                  serverAlive, epoch, reconcilePending, reconcileEpoch,
                  reloadPending, reloadEpoch, staleClobber>>

Next ==
  \/ SetDraft
  \/ SendWhileRunning
  \/ SendIdle
  \/ StreamEvent
  \/ ActionRequest
  \/ TerminalEvent
  \/ ReconcileResolve
  \/ MarkStale
  \/ Watchdog
  \/ PollNoRun
  \/ StopNoop
  \/ ServerDies
  \/ InvestigationStart
  \/ InvestigationFinish
  \/ ReloadResolve
  \/ ReloadDiscard
  \/ HumanResolve

Spec == Init /\ [][Next]_vars
        /\ SF_vars(MarkStale) /\ SF_vars(Watchdog)
        /\ WF_vars(PollNoRun) /\ WF_vars(ReconcileResolve)

(* ---------- 应恒成立的安全性质 ---------- *)
NoOrphanOptimistic == optimistic => running
AttachedImpliesRunning == attached => running

(* ---------- 修复后应恒成立：草稿保留 / 不覆盖新 run / 空闲不残留 ---------- *)
DraftPreserved == ~draftLost
NoStaleClobber == ~staleClobber
PendingActionClearedOnIdle == (running = FALSE /\ reconcilePending = FALSE) => pendingAction = FALSE

(* ---------- 活性性质：等待人工确认期间连接静默也必须最终收敛 ---------- *)
LiveWaitingRunTerminates == (running /\ pendingAction) ~> ~running

====
