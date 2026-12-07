import type {
  AgentMessage,
  AgentSession,
  AnalysisMode,
  RoleStreamEvent,
  RunEvent,
  StageSnapshot,
} from '@cbr-maw/contracts';
import { AblationFlagsSchema } from '@cbr-maw/contracts';
import { InvestigationStoppedError } from '../agents/orchestrator.js';
import type { CoreRuntime } from '../runtime/context.js';
import { type AgentStreamPacket, createEmptyRun, streamRunEvents } from './chat-helpers.js';
import { newAgentMessageId } from './run-manager.js';

export async function* streamSessionInvestigation(
  runtime: CoreRuntime,
  input: {
    sessionId: string;
    asOf?: string;
    mode?: AnalysisMode;
    weakEvidence?: boolean;
    scope?: string;
    note?: string;
    abortSignal?: AbortSignal;
  },
): AsyncGenerator<AgentStreamPacket> {
  const session = runtime.sessions.get(input.sessionId);
  if (!session) {
    yield { event: 'error', data: { message: '未找到该会话' } };
    return;
  }
  await runtime.runManager.stopSessionRunAndWait(input.sessionId);

  const asOf = input.asOf ?? session.as_of ?? new Date().toISOString();
  const mode = input.mode ?? 'collaborative';
  const modeLabel =
    mode === 'independent' ? '三主体独立对照' : mode === 'single' ? '单智能体基准' : '三主体协同';
  const all = runtime.sessions.messages(input.sessionId);
  const parentId = session.leaf_message_id ?? all[all.length - 1]?.id ?? null;
  const userMessage: AgentMessage = {
    id: newAgentMessageId(),
    session_id: input.sessionId,
    role: 'user',
    content: `协同研判 ${asOf.slice(0, 10)} · ${modeLabel}`,
    created_at: new Date().toISOString(),
    citations: [],
    tools: [],
    surface_ids: [],
    parts: [],
    parent_id: parentId,
    stop_reason: 'done',
    hidden_user: true,
  };
  runtime.sessions.append(userMessage);

  const run = createEmptyRun(runtime, {
    sessionId: input.sessionId,
    userMessage,
    phase: 'thinking',
    statusText: '协同研判中',
    assistantParentId: parentId,
  });

  const execute = async () => {
    const blockId = `blk_${newAgentMessageId()}`;
    runtime.runManager.emit(run, 'investigation_start', { block_id: blockId });
    try {
      const card = await runtime.orchestrator.run({
        asOf,
        flags: AblationFlagsSchema.parse({ mode, weak_evidence: input.weakEvidence ?? false }),
        abortSignal: run.controller.signal,
        onEvent: async (ev: RunEvent) => runtime.runManager.emit(run, 'run_event', ev),
        onSnapshot: async (snap: StageSnapshot) =>
          runtime.runManager.emit(run, 'stage_snapshot', { snapshot: snap }),
        onRoleStream: async (ev: RoleStreamEvent) => runtime.runManager.emit(run, 'role_stream', ev),
      });
      const stopped = run.controller.signal.aborted;
      runtime.runManager.emit(run, 'investigation_done', {
        block_id: blockId,
        run_id: card.run_id,
        card,
        status: stopped ? 'stopped' : 'done',
      });
      const assistant: AgentMessage = {
        id: run.assistantId,
        session_id: input.sessionId,
        role: 'assistant',
        content: card.headline,
        created_at: new Date().toISOString(),
        citations: [{ id: `run://${card.run_id}`, kind: 'card', title: card.headline }],
        tools: [],
        usage: {
          tool_calls: card.role_cards.reduce((n, r) => n + r.tool_calls_count, 0),
          recall_hits: card.evidence.length,
          memory_writes: 0,
          latency_ms: card.total_latency_ms,
          total_tokens: card.total_tokens,
        },
        surface_ids: [],
        parts: run.parts,
        context_note: `协同研判 · 时点 ${asOf.slice(0, 10)} · ${modeLabel}`,
        parent_id: userMessage.id,
        stop_reason: stopped ? 'stopped' : 'done',
      };
      runtime.sessions.append(assistant);
      const status = stopped ? 'stopped' : 'done';
      runtime.sessions.setRunStatus(input.sessionId, status, { unread: true });
      run.phase = status;
      run.statusText = stopped ? '已停止' : '已完成';
      runtime.runManager.emit(run, status, {
        message: assistant,
        session: runtime.sessions.get(input.sessionId),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const stopped = err instanceof InvestigationStoppedError;
      const stopReason = stopped ? 'stopped' : 'failed';
      const assistant: AgentMessage = {
        id: run.assistantId,
        session_id: input.sessionId,
        role: 'assistant',
        content: stopped ? '研判已停止，阶段快照已保留。' : `协同研判失败：${message}`,
        created_at: new Date().toISOString(),
        citations: [],
        tools: [],
        surface_ids: [],
        parts: run.parts,
        parent_id: userMessage.id,
        stop_reason: stopReason,
      };
      runtime.sessions.append(assistant);
      runtime.sessions.setRunStatus(input.sessionId, stopReason, { unread: true });
      run.phase = stopReason;
      run.statusText = stopped ? '已停止' : '研判失败';
      runtime.runManager.emit(run, stopped ? 'stopped' : 'error', {
        message: stopped ? '已停止' : message,
        session: runtime.sessions.get(input.sessionId),
      });
    } finally {
      runtime.runManager.runs.delete(run.runId);
      if (runtime.runManager.sessionRun.get(input.sessionId) === run.runId) {
        runtime.runManager.sessionRun.delete(input.sessionId);
      }
      run.resolveDone();
    }
  };

  void execute();

  yield* streamRunEvents(
    run,
    {
      event: 'session',
      data: {
        session: runtime.sessions.get(input.sessionId) as AgentSession,
        run_id: run.runId,
        assistant_id: run.assistantId,
        user_message: userMessage,
      },
    },
    input.abortSignal,
  );
}
