import type { InterruptAction, RoleId, SuspendedRunSummary, TopologyNode } from '@cbr-maw/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { askAssistant, sendAssistant } from '../../lib/askAssistant';
import { stageLabel } from '../../lib/labels';
import { orpcClient } from '../../lib/orpc';
import { refreshInvestigations } from '../../lib/queryClient';
import { consumeInvestigationStream } from '../../lib/streams';
import { useAgentSessionStore } from '../../store/agentSession';
import { useCaseStore } from '../../store/case';
import { useChatStore } from '../../store/chat';
import { useRunStore } from '../../store/run';

export function useInvestigationRunner(opts: {
  setTab: (tab: 'brief' | 'process') => void;
  setRunError: (err: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const abortRef = useRef<AbortController | null>(null);

  const { asOf, analysisMode, currentCard, setCurrentCard } = useCaseStore();
  const {
    activeThreadId,
    activeRunId,
    pendingInterrupt,
    ablationFlags,
    setIsRunning,
    clearRunEvents,
    pushRunEvent,
    pushSnapshot,
    pushRoleStream,
    applyTopologyPatch,
    setPendingInterrupt,
    setActiveThread,
    setComparisonCard,
  } = useRunStore();

  const runInteractiveStream = async (
    streamFactory: (signal: AbortSignal) => Promise<AsyncIterable<{ event: string; data: unknown }>>,
    streamOpts?: { asComparison?: boolean; resetEvents?: boolean; threadId?: string },
  ) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    opts.setRunError(null);
    setPendingInterrupt(null);
    if (streamOpts?.resetEvents) clearRunEvents();
    if (streamOpts?.threadId) setActiveThread(streamOpts.threadId);
    setIsRunning(true);
    opts.setTab('process');

    try {
      const stream = await streamFactory(ctrl.signal);
      await consumeInvestigationStream({
        stream,
        signal: ctrl.signal,
        onEvent: (ev) => {
          pushRunEvent(ev);
          if (ev.run_id) setActiveThread(streamOpts?.threadId ?? activeThreadId, ev.run_id);
        },
        onSnapshot: pushSnapshot,
        onRoleStream: pushRoleStream,
        onTopologyPatch: applyTopologyPatch,
        onInterrupt: (intr) => {
          setPendingInterrupt(intr);
          setActiveThread(intr.thread_id, intr.run_id);
          void queryClient.invalidateQueries({ queryKey: ['suspended-runs'] });
        },
        onCard: (card) => {
          if (streamOpts?.asComparison) setComparisonCard(card);
          else setCurrentCard(card);
          refreshInvestigations();
          setIsRunning(false, true);
          void queryClient.invalidateQueries({ queryKey: ['suspended-runs'] });
        },
        onError: (msg) => {
          opts.setRunError(msg);
          void queryClient.invalidateQueries({ queryKey: ['suspended-runs'] });
        },
      });
    } finally {
      setIsRunning(false);
    }
  };

  const handleStart = async () => {
    opts.setRunError(null);
    useCaseStore.getState().setCurrentCard(null);
    clearRunEvents();
    useRunStore.getState().setIsRunning(true);
    opts.setTab('process');
    const modeZh =
      analysisMode === 'collaborative' ? '协同' : analysisMode === 'independent' ? '独立对照' : '单助手';
    await sendAssistant(`请对 ${asOf.slice(0, 10)} 进行${modeZh}研判。`);
  };

  const handleStop = () => {
    abortRef.current?.abort();
    const sid = useAgentSessionStore.getState().activeSessionId;
    if (sid) void useChatStore.getState().stop(sid);
  };

  const handleResumeInterrupt = async (
    action: InterruptAction,
    resumeOpts?: { note?: string; targetRole?: RoleId },
  ) => {
    if (!pendingInterrupt) return;
    await runInteractiveStream(
      (signal) =>
        orpcClient.investigations.resume(
          {
            asOf,
            mode: analysisMode,
            flags: { ...ablationFlags, mode: analysisMode },
            command: {
              thread_id: pendingInterrupt.thread_id,
              interrupt_id: pendingInterrupt.interrupt_id,
              action,
              target_role: resumeOpts?.targetRole,
              note: resumeOpts?.note,
            },
          },
          { signal },
        ),
      { threadId: pendingInterrupt.thread_id },
    );
  };

  const handleResumeSuspended = async (run: SuspendedRunSummary) => {
    await runInteractiveStream(
      (signal) =>
        orpcClient.investigations.resume(
          {
            asOf: run.as_of,
            mode: run.mode,
            flags: { ...ablationFlags, mode: run.mode },
            command: {
              thread_id: run.thread_id,
              interrupt_id: run.interrupt?.interrupt_id,
              action: 'resume',
            },
          },
          { signal },
        ),
      { threadId: run.thread_id },
    );
  };

  const handleSteer = async (instruction: string, targetRole?: RoleId) => {
    const threadId = activeThreadId ?? currentCard?.run_id;
    const runId = activeRunId ?? currentCard?.run_id ?? threadId;
    if (!threadId || !runId) return;
    await orpcClient.investigations.steer({
      runId,
      threadId,
      targetRole,
      instruction,
    });
  };

  const handleBranchNode = (node: TopologyNode) => {
    if (!activeThreadId) {
      opts.setRunError('该历史记录无法从此步重跑，请重新发起研判。');
      return;
    }
    void runInteractiveStream(
      (signal) =>
        orpcClient.investigations.branch(
          {
            sourceThreadId: activeThreadId,
            upToCheckpointId: node.checkpoint_id,
            asOf,
            mode: analysisMode,
            flags: { ...ablationFlags, mode: analysisMode },
          },
          { signal },
        ),
      { asComparison: Boolean(currentCard), resetEvents: true },
    );
  };

  const handleAskNode = (node: TopologyNode) => {
    void askAssistant(
      `关于「${node.label}」这一步（${node.subtitle || stageLabel(node.stage, '状态未知')}），请展开说明判断依据和风险。`,
    );
  };

  return {
    handleStart,
    handleStop,
    handleResumeInterrupt,
    handleResumeSuspended,
    handleSteer,
    handleBranchNode,
    handleAskNode,
  };
}
