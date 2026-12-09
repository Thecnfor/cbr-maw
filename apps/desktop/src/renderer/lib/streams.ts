import type {
  A2uiMessage,
  AgentMessage,
  AgentSession,
  AgentToolTrace,
  AnalysisMode,
  ChatAttachment,
  ChatQuote,
  DecisionCard,
  InterruptPayload,
  PendingAction,
  RoleStreamEvent,
  RunEvent,
  StageSnapshot,
  TopologyPatchEvent,
  ViewContext,
} from '@cbr-maw/contracts';
import { useUiStore } from '../store/ui.js';
import { orpcClient } from './orpc.js';
import type { ChatRetryProgress, ChatSessionEvent } from './types.js';

export function downloadTextFile(
  filename: string,
  content: string,
  contentType = 'text/plain;charset=utf-8',
) {
  const blob = new Blob([content], { type: contentType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function streamAgentInvestigation(params: {
  sessionId: string;
  asOf: string;
  mode: AnalysisMode | string;
  weakEvidence?: boolean;
  scope?: string;
  note?: string;
  signal?: AbortSignal;
  onSession?: (event: ChatSessionEvent) => void;
  onEvent?: (ev: RunEvent) => void;
  onSnapshot?: (snap: StageSnapshot) => void;
  onRoleStream?: (ev: RoleStreamEvent) => void;
  onStart?: () => void;
  onBlockDone?: (payload: {
    blockId: string;
    runId: string;
    card: DecisionCard | null;
    status: string;
  }) => void;
  onFinished?: (payload: { message?: AgentMessage; session?: AgentSession }) => void;
  onStopped?: () => void;
  onError?: (msg: string) => void;
}) {
  try {
    const iter = await orpcClient.agent.investigate(
      {
        sessionId: params.sessionId,
        asOf: params.asOf,
        mode: params.mode as AnalysisMode,
        weakEvidence: params.weakEvidence ?? false,
        scope: params.scope,
        note: params.note,
      },
      { signal: params.signal },
    );
    for await (const pkt of iter) {
      const parsed = (pkt.data ?? {}) as Record<string, unknown>;
      if (pkt.event === 'session') params.onSession?.(parsed as unknown as ChatSessionEvent);
      else if (pkt.event === 'investigation_start') params.onStart?.();
      else if (pkt.event === 'run_event') params.onEvent?.(parsed as unknown as RunEvent);
      else if (pkt.event === 'stage_snapshot') {
        params.onSnapshot?.(parsed.snapshot as unknown as StageSnapshot);
      } else if (pkt.event === 'role_stream') {
        params.onRoleStream?.({
          run_id: String(parsed.run_id ?? ''),
          stage: 'R0',
          role: parsed.role as RoleStreamEvent['role'],
          field: parsed.field as RoleStreamEvent['field'],
          delta: String(parsed.delta ?? ''),
          ts: String(parsed.ts ?? ''),
        });
      } else if (pkt.event === 'investigation_done') {
        params.onBlockDone?.({
          blockId: String(parsed.block_id ?? ''),
          runId: String(parsed.run_id ?? ''),
          card: (parsed.card as DecisionCard | null) ?? null,
          status: String(parsed.status ?? 'done'),
        });
      } else if (pkt.event === 'done') {
        params.onFinished?.(parsed as unknown as { message?: AgentMessage; session?: AgentSession });
      } else if (pkt.event === 'stopped') params.onStopped?.();
      else if (pkt.event === 'error') params.onError?.(String(parsed.message ?? '研判失败'));
    }
  } catch (err) {
    if (params.signal?.aborted) params.onStopped?.();
    else params.onError?.(err instanceof Error ? err.message : String(err));
  }
}

export async function streamAgentChat(params: {
  sessionId?: string;
  question: string;
  contextCard?: DecisionCard | null;
  asOf?: string;
  pageContext?: {
    space: string;
    title: string;
    facts: Array<{ label: string; value: string }>;
  };
  viewContext?: ViewContext;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  editOf?: string;
  regenerateOf?: string;
  attachments?: ChatAttachment[];
  quotes?: ChatQuote[];
  signal?: AbortSignal;
  onSession: (event: ChatSessionEvent) => void;
  onPhase?: (phase: string, text: string) => void;
  onStepStart: (step: number) => void;
  onStepEnd: (step: number, durationMs: number) => void;
  onTool: (t: AgentToolTrace, step: number) => void;
  onDelta: (d: string, step: number) => void;
  onReasoning: (d: string, step: number) => void;
  onA2ui: (m: A2uiMessage) => void;
  onActionRequest?: (pending: PendingAction) => void;
  onActionResolved?: (event: { request_id: string; status: string; result: string | null }) => void;
  onDone: (payload: { message: AgentMessage; session: AgentSession }) => void;
  onStopped?: (payload: { message: string; session?: AgentSession }) => void;
  onError: (msg: string) => void;
  onRetry?: (progress: ChatRetryProgress | null) => void;
  onInvestigationStart?: () => void;
  onRunEvent?: (ev: RunEvent) => void;
  onStageSnapshot?: (snap: StageSnapshot) => void;
  onRoleStream?: (ev: RoleStreamEvent) => void;
  onTopologyPatch?: (patch: TopologyPatchEvent) => void;
  onInvestigationDone?: (payload: { runId: string; card: DecisionCard | null; status: string }) => void;
  onInterjection?: (message: AgentMessage) => void;
}) {
  try {
    const iter = await orpcClient.agent.chat(
      {
        sessionId: params.sessionId,
        question: params.question,
        contextCard: params.contextCard,
        asOf: params.asOf,
        pageContext: params.pageContext,
        viewContext: params.viewContext,
        history: params.history,
        reasoningEffort: useUiStore.getState().reasoningEffort,
        editOf: params.editOf,
        regenerateOf: params.regenerateOf,
        attachments: params.attachments,
        quotes: params.quotes,
      },
      { signal: params.signal },
    );
    for await (const pkt of iter) {
      const parsed = (pkt.data ?? {}) as Record<string, unknown>;
      if (pkt.event === 'session') params.onSession(parsed as unknown as ChatSessionEvent);
      else if (pkt.event === 'phase') params.onPhase?.(String(parsed.phase ?? ''), String(parsed.text ?? ''));
      else if (pkt.event === 'step_start') params.onStepStart(Number(parsed.step ?? 0));
      else if (pkt.event === 'step_end') {
        params.onStepEnd(Number(parsed.step ?? 0), Number(parsed.duration_ms ?? 0));
      } else if (pkt.event === 'tool') {
        params.onTool(parsed as unknown as AgentToolTrace, Number(parsed.step ?? 0));
      } else if (pkt.event === 'text_delta') {
        params.onRetry?.(null);
        params.onDelta(String(parsed.delta ?? ''), Number(parsed.step ?? 0));
      } else if (pkt.event === 'reasoning_delta') {
        params.onReasoning(String(parsed.delta ?? ''), Number(parsed.step ?? 0));
      } else if (pkt.event === 'retry') {
        params.onRetry?.(parsed as unknown as ChatRetryProgress);
      } else if (pkt.event === 'a2ui') {
        params.onA2ui(parsed as unknown as A2uiMessage);
      } else if (pkt.event === 'action_request') {
        params.onActionRequest?.(parsed as unknown as PendingAction);
      } else if (pkt.event === 'action_resolved') {
        params.onActionResolved?.(
          parsed as unknown as { request_id: string; status: string; result: string | null },
        );
      } else if (pkt.event === 'investigation_start') {
        params.onInvestigationStart?.();
      } else if (pkt.event === 'run_event') {
        params.onRunEvent?.(parsed as unknown as RunEvent);
      } else if (pkt.event === 'stage_snapshot') {
        params.onStageSnapshot?.(parsed.snapshot as unknown as StageSnapshot);
      } else if (pkt.event === 'role_stream') {
        params.onRoleStream?.(parsed as unknown as RoleStreamEvent);
      } else if (pkt.event === 'topology_patch') {
        params.onTopologyPatch?.(parsed as unknown as TopologyPatchEvent);
      } else if (pkt.event === 'investigation_done') {
        params.onInvestigationDone?.({
          runId: String(parsed.run_id ?? ''),
          card: (parsed.card as DecisionCard | null) ?? null,
          status: String(parsed.status ?? 'done'),
        });
      } else if (pkt.event === 'user_interjection') {
        params.onInterjection?.(parsed.message as AgentMessage);
      } else if (pkt.event === 'done') {
        params.onDone(parsed as unknown as { message: AgentMessage; session: AgentSession });
      } else if (pkt.event === 'stopped') {
        params.onStopped?.(parsed as unknown as { message: string; session?: AgentSession });
      } else if (pkt.event === 'error') {
        params.onError(String(parsed.message ?? '对话失败'));
      }
    }
  } catch (err) {
    if (params.signal?.aborted) {
      params.onStopped?.({ message: '已停止' });
    } else {
      params.onError(err instanceof Error ? err.message : String(err));
    }
  }
}

export async function consumeInvestigationStream(params: {
  stream: AsyncIterable<{ event: string; data: unknown }>;
  signal?: AbortSignal;
  onEvent?: (ev: RunEvent) => void;
  onSnapshot?: (snap: StageSnapshot) => void;
  onRoleStream?: (ev: RoleStreamEvent) => void;
  onTopologyPatch?: (patch: TopologyPatchEvent) => void;
  onInterrupt?: (intr: InterruptPayload) => void;
  onCard?: (card: DecisionCard) => void;
  onError?: (msg: string, stopped: boolean) => void;
}) {
  try {
    for await (const pkt of params.stream) {
      if (pkt.event === 'run_event') params.onEvent?.(pkt.data as RunEvent);
      else if (pkt.event === 'stage_snapshot') params.onSnapshot?.(pkt.data as StageSnapshot);
      else if (pkt.event === 'role_stream') params.onRoleStream?.(pkt.data as RoleStreamEvent);
      else if (pkt.event === 'topology_patch') params.onTopologyPatch?.(pkt.data as TopologyPatchEvent);
      else if (pkt.event === 'interrupt') params.onInterrupt?.(pkt.data as InterruptPayload);
      else if (pkt.event === 'decision_card') params.onCard?.(pkt.data as DecisionCard);
      else if (pkt.event === 'error') {
        const d = pkt.data as { message?: string; stopped?: boolean };
        params.onError?.(d.message ?? '研判失败', Boolean(d.stopped));
      }
    }
  } catch (err) {
    if (params.signal?.aborted) params.onError?.('已停止，断点已保存可恢复', true);
    else params.onError?.(err instanceof Error ? err.message : String(err), false);
  }
}
