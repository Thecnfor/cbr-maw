import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentCitation,
  AgentMessage,
  AgentSession,
  AgentToolTrace,
  PendingAction,
} from '@cbr-maw/contracts';
import { AblationFlagsSchema } from '@cbr-maw/contracts';
import type { HumanBridge, VerbDeps } from '../aci/verbs.js';
import { getCbrEnv } from '../config/env.js';
import { loadHarnessConfig } from '../config/harness-config.js';
import { runExploreTurn } from '../harness/explore-agent.js';
import { resolveResearchUnit } from '../harness/session.js';

import type { CoreRuntime } from '../runtime/context.js';
import {
  type AgentChatInput,
  type AgentStreamPacket,
  attachmentTurnPrompt,
  collectCitations,
  createEmptyRun,
  loadRolesAndGate,
  messagePromptContent,
  quotePromptLines,
  resolveTurnContext,
  streamRunEvents,
  summarizeToolOutput,
  toolLabel,
  turnQuestion,
} from './chat-helpers.js';
import { type ActiveAgentRun, newAgentMessageId } from './run-manager.js';
import { createSessionStageRunner } from './stage-runner.js';
import { createWorkbenchRunner } from './workbench-runner.js';

export type { AgentChatInput, AgentStreamPacket };

export async function* streamAgentChat(
  runtime: CoreRuntime,
  input: AgentChatInput,
): AsyncGenerator<AgentStreamPacket> {
  const questionInput = (input.question ?? '').trim();
  const existing = input.sessionId ? runtime.sessions.get(input.sessionId) : null;
  const active = existing ?? runtime.sessions.create(questionInput.slice(0, 28) || '新会话');
  await runtime.runManager.stopSessionRunAndWait(active.id);

  const all = runtime.sessions.messages(active.id);
  const findById = (id?: string | null) => (id ? (all.find((m) => m.id === id) ?? null) : null);
  const regenerating = findById(input.regenerateOf);
  const editing = findById(input.editOf);

  let question = questionInput;
  let userMessage: AgentMessage;
  let assistantParentId: string | null;
  const regeneratingUser = regenerating?.role === 'assistant' ? findById(regenerating.parent_id) : null;
  const sourceUser = editing?.role === 'user' ? editing : regeneratingUser;
  const { attachments: turnAttachments, quotes: turnQuotes } = resolveTurnContext(input, sourceUser);
  if (regenerating && regenerating.role === 'assistant') {
    const parent = findById(regenerating.parent_id);
    question = (parent?.content ?? questionInput).trim() || questionInput;
    userMessage =
      parent ??
      ({
        id: `u_${regenerating.id}`,
        session_id: active.id,
        role: 'user',
        content: question,
        created_at: new Date().toISOString(),
        citations: [],
        tools: [],
        surface_ids: [],
        parts: [],
        parent_id: regenerating.parent_id,
        stop_reason: 'done',
      } satisfies AgentMessage);
    assistantParentId = regenerating.parent_id;
  } else if (editing && editing.role === 'user') {
    userMessage = {
      id: newAgentMessageId(),
      session_id: active.id,
      role: 'user',
      content: question,
      created_at: new Date().toISOString(),
      citations: [],
      tools: [],
      surface_ids: [],
      parts: [],
      parent_id: editing.parent_id,
      stop_reason: 'done',
      attachments: turnAttachments,
      quotes: turnQuotes,
    };
    runtime.sessions.append(userMessage);
    assistantParentId = userMessage.id;
  } else {
    if (!question && turnAttachments.length === 0 && turnQuotes.length === 0) {
      yield { event: 'error', data: { message: '缺少问题内容' } };
      return;
    }
    const parent = runtime.sessions.get(active.id)?.leaf_message_id ?? all[all.length - 1]?.id ?? null;
    userMessage = {
      id: newAgentMessageId(),
      session_id: active.id,
      role: 'user',
      content: question,
      created_at: new Date().toISOString(),
      citations: [],
      tools: [],
      surface_ids: [],
      parts: [],
      parent_id: parent,
      stop_reason: 'done',
      attachments: turnAttachments,
      quotes: turnQuotes,
    };
    runtime.sessions.append(userMessage);
    assistantParentId = userMessage.id;
  }

  const run = createEmptyRun(runtime, {
    sessionId: active.id,
    userMessage,
    phase: 'thinking',
    statusText: '思考中',
    assistantParentId,
  });

  const asOfIso = input.asOf ?? active.as_of ?? new Date().toISOString();
  const contextNote =
    [
      input.pageContext?.title,
      input.contextCard ? `run_${input.contextCard.run_id.slice(-8)}` : '',
      `时点 ${asOfIso.slice(0, 10)}`,
    ]
      .filter(Boolean)
      .join('；') || `时点 ${asOfIso.slice(0, 10)}`;

  const execute = async () => {
    const started = run.startedAt;
    const traces = new Map<string, AgentToolTrace>();
    const traceOrder: string[] = [];
    const citations: AgentCitation[] = [];
    const citationIds = new Set<string>();
    let currentStep = 0;
    let stepStartedAt = 0;
    let toolSeq = 0;
    let totalTokens = 0;
    const timers: Array<{
      heartbeat: ReturnType<typeof setInterval>;
      timer: ReturnType<typeof setTimeout>;
      requestId: string;
    }> = [];

    let lastPhaseAt = 0;
    const setPhase = (phase: ActiveAgentRun['phase'], text: string) => {
      if (run.phase === phase && run.statusText === text) return;
      const now = Date.now();
      if (run.phase === 'answering' && phase === 'thinking' && now - lastPhaseAt < 800) {
        return;
      }
      lastPhaseAt = now;
      run.phase = phase;
      run.statusText = text;
      runtime.runManager.emit(run, 'phase', { phase, text });
    };

    const appendPartText = (kind: 'text' | 'reasoning', delta: string, step: number) => {
      if (kind === 'text') run.content += delta;
      const last = run.parts[run.parts.length - 1];
      if (last && last.type === kind) {
        last.text += delta;
      } else {
        run.parts.push({ type: kind, step, text: delta });
      }
    };

    const upsertTracePart = (trace: AgentToolTrace, step: number) => {
      const idx = run.parts.findIndex((p) => p.type === 'tool' && p.trace.id === trace.id);
      if (idx >= 0) run.parts[idx] = { type: 'tool', step, trace };
      else run.parts.push({ type: 'tool', step, trace });
    };

    const finalizeStep = (step: number) => {
      if (step <= 0 || stepStartedAt <= 0) return;
      const durationMs = Math.max(0, Date.now() - stepStartedAt);
      const startPart = [...run.parts].reverse().find((p) => p.type === 'step-start' && p.step === step);
      if (startPart && startPart.type === 'step-start') {
        startPart.duration_ms = durationMs;
      }
      runtime.runManager.emit(run, 'step_end', { step, duration_ms: durationMs });
      stepStartedAt = 0;
    };

    const persist = (stopReason: AgentMessage['stop_reason']): AgentMessage => {
      const assistant: AgentMessage = {
        id: run.assistantId,
        session_id: active.id,
        role: 'assistant',
        content: run.content,
        created_at: new Date().toISOString(),
        citations: citations.slice(0, 8),
        tools: traceOrder.map((id) => traces.get(id)!).filter(Boolean),
        usage: {
          tool_calls: traceOrder.length,
          recall_hits: citations.length,
          memory_writes: 0,
          latency_ms: Date.now() - started,
          total_tokens: totalTokens,
        },
        surface_ids: [],
        parts: run.parts,
        context_note: contextNote,
        parent_id: run.assistantParentId,
        stop_reason: stopReason,
      };
      runtime.sessions.append(assistant);
      return assistant;
    };

    try {
      const unit = resolveResearchUnit({ session: active, dataHome: runtime.dataHome });
      const { model } = await runtime.slotRouter.resolveLanguageModel('strict_tool_call');
      const { registry, gate } = loadRolesAndGate(runtime);

      const humanBridge: HumanBridge = {
        request: async (req) => {
          const requestId = `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
          const pending: PendingAction = {
            request_id: requestId,
            session_id: active.id,
            run_id: run.runId,
            action_id: req.action_id ?? requestId,
            label: req.action_preview || req.reason,
            risk: req.risk_level,
            reason: req.reason,
            action_preview: req.action_preview,
            status: 'pending',
            created_at: new Date().toISOString(),
          };
          run.pendingAction = pending;
          runtime.sessions.setPendingAction(active.id, pending);
          setPhase('waiting', `等待确认：${pending.label}`);
          runtime.runManager.emit(run, 'action_request', pending);

          return new Promise((resolve) => {
            const cleanup = () => {
              clearInterval(heartbeat);
              clearTimeout(timer);
              run.controller.signal.removeEventListener('abort', onAbort);
              runtime.runManager.pendingActions.delete(requestId);
              run.pendingAction = null;
              runtime.sessions.setPendingAction(active.id, null);
            };
            const expire = (reason: string) => {
              cleanup();
              pending.status = 'expired';
              pending.result = reason;
              runtime.runManager.emit(run, 'action_resolved', {
                request_id: requestId,
                status: 'expired',
                result: reason,
              });
              resolve({ decision: 'rejected', result: reason });
            };
            const onAbort = () => expire('已中止');
            const heartbeat = setInterval(() => {
              runtime.runManager.emit(run, 'phase', {
                phase: 'waiting',
                text: `等待确认：${pending.label}`,
              });
            }, 15_000);
            const timer = setTimeout(() => expire('确认超时'), 180_000);
            timers.push({ heartbeat, timer, requestId });
            runtime.runManager.pendingActions.set(requestId, {
              pending,
              resolve: (resolution) => {
                cleanup();
                runtime.runManager.emit(run, 'action_resolved', {
                  request_id: requestId,
                  status: resolution.decision,
                  result: resolution.result ?? null,
                });
                resolve(resolution);
              },
            });
            if (run.controller.signal.aborted) onAbort();
            else run.controller.signal.addEventListener('abort', onAbort, { once: true });
          });
        },
      };

      const investigationRunner: VerbDeps['investigationRunner'] = async (req) => {
        runtime.runManager.emit(run, 'investigation_start', { as_of: req.asOf, mode: req.mode });
        const card = await runtime.orchestrator.run({
          asOf: req.asOf,
          flags: AblationFlagsSchema.parse({ mode: req.mode, weak_evidence: req.weakEvidence }),
          abortSignal: run.controller.signal,
          onEvent: async (ev) => runtime.runManager.emit(run, 'run_event', ev),
          onSnapshot: async (snap) => runtime.runManager.emit(run, 'stage_snapshot', { snapshot: snap }),
          onRoleStream: async (ev) => runtime.runManager.emit(run, 'role_stream', ev),
          onTopology: (patch) => {
            try {
              const topoDir = path.join(runtime.dataHome, 'traces');
              fs.mkdirSync(topoDir, { recursive: true });
              fs.appendFileSync(
                path.join(topoDir, `${patch.run_id}.topology.jsonl`),
                `${JSON.stringify(patch)}\n`,
                'utf8',
              );
            } catch {
              /* 拓扑留痕失败不阻断流程 */
            }
            runtime.runManager.emit(run, 'topology_patch', patch);
          },
        });
        const status = run.controller.signal.aborted ? 'stopped' : 'done';
        runtime.runManager.emit(run, 'investigation_done', {
          run_id: card.run_id,
          card,
          status,
        });
        return {
          run_id: card.run_id,
          status,
          card,
          summary: card.headline,
        };
      };

      const factsLine =
        input.pageContext?.facts && input.pageContext.facts.length > 0
          ? `当前研判实时态势：${input.pageContext.facts.map((f) => `${f.label}=${f.value}`).join('；')}`
          : '';
      const sessionMessages = runtime.sessions.activeMessages(active.id);
      const attachmentContext = attachmentTurnPrompt({
        messages: sessionMessages,
        currentMessageId: userMessage.id,
        attachments: turnAttachments,
      });
      const receiptMap = attachmentContext.receipts;
      const historicalAttachments = attachmentContext.historical;
      const attachmentsLine = attachmentContext.prompt;
      const quotesLine = quotePromptLines(turnQuotes);
      const contextLines = [
        input.viewContext ? `当前页面：${input.viewContext.title ?? input.viewContext.space}` : '',
        factsLine,
        input.contextCard
          ? `关联决策卡：${input.contextCard.run_id}（${input.contextCard.risk_level}）${input.contextCard.headline}`
          : '',
        attachmentsLine,
        quotesLine,
        turnQuestion(question, turnQuotes, turnAttachments),
      ]
        .filter(Boolean)
        .join('\n');

      const sessionHistory =
        input.history && input.history.length > 0
          ? input.history
          : runtime.sessions
              .activeMessages(active.id)
              .filter((m) => m.id !== userMessage.id && messagePromptContent(m).length > 0)
              .slice(-8)
              .map((m) => ({
                role: m.role as 'user' | 'assistant',
                content: messagePromptContent(m).slice(0, 6000),
              }));

      const out = await runExploreTurn(
        {
          model,
          kernel: runtime.kernel.raw,
          collector: runtime.collector.raw,
          dataHome: runtime.dataHome,
          attachments: [
            ...turnAttachments.map((file) => ({ ...file, scope: 'turn' as const })),
            ...historicalAttachments.map((file) => ({ ...file, scope: 'session' as const })),
          ].map((file) => ({ ...file, receipt: receiptMap.get(file.id) ?? null })),
          sessions: runtime.sessions,
          resolveEnv: async () => {
            const base = getCbrEnv();
            const storedKey = await runtime.secrets.get('DEEPSEEK_API_KEY');
            const fallbackKey = storedKey ?? (await runtime.secrets.get('CBR_API_KEY'));
            return fallbackKey ? { ...base, DEEPSEEK_API_KEY: fallbackKey } : base;
          },
          osint: runtime.osint,
          gate,
          registry,
          threads: runtime.threads,
          repoRoot: runtime.repoRoot,
          decisionPort: runtime.decisionPort,
          humanBridge,
          investigationRunner,
          stageRunner: createSessionStageRunner(runtime, run),
          workbenchRunner: createWorkbenchRunner(runtime),
          // 工作台对话必须用对话提示词；缺省会回落到 summarize，把摘要 JSON 直接吐进对话。
          promptId: 'copilot_chat',
          reasoningEffort:
            input.reasoningEffort ?? loadHarnessConfig(runtime.repoRoot).explore.default_reasoning_effort,
        },
        {
          unit,
          roleId: 'single',
          question: contextLines,
          history: sessionHistory,
          abortSignal: run.controller.signal,
          onStepStart: async (step) => {
            finalizeStep(currentStep);
            currentStep = step;
            stepStartedAt = Date.now();
            run.parts.push({ type: 'step-start', step });
            setPhase('thinking', '思考中');
            runtime.runManager.emit(run, 'step_start', { step });
          },
          onTextDelta: async (delta, step) => {
            appendPartText('text', delta, step);
            run.retry = null;
            setPhase('answering', '生成回答');
            runtime.runManager.emit(run, 'text_delta', { delta, step });
          },
          onReasoningDelta: async (delta, step) => {
            appendPartText('reasoning', delta, step);
            if (run.phase !== 'answering') {
              setPhase('thinking', '思考中');
            }
            runtime.runManager.emit(run, 'reasoning_delta', { delta, step });
          },
          onToolStart: async ({ id, name, input: toolInput }) => {
            const traceId = id || `t_${++toolSeq}`;
            const trace: AgentToolTrace = {
              id: traceId,
              name,
              label: toolLabel(name),
              status: 'running',
              latency_ms: 0,
              summary: '执行中…',
              detail: { input: toolInput },
            };
            if (!traces.has(traceId)) traceOrder.push(traceId);
            traces.set(traceId, trace);
            upsertTracePart(trace, currentStep);
            setPhase('tool', `正在调用${trace.label}`);
            runtime.runManager.emit(run, 'tool', { ...trace, step: currentStep });
          },
          onToolEnd: async ({ id, name, output, ok, durationMs }) => {
            const traceId = id || `t_${++toolSeq}`;
            const previous = traces.get(traceId);
            const summary = summarizeToolOutput(output);
            const trace: AgentToolTrace = {
              id: traceId,
              name,
              label: toolLabel(name),
              status: ok ? 'ok' : 'error',
              latency_ms: Math.max(0, Math.round(durationMs)),
              summary,
              detail: { input: previous?.detail?.input, output },
            };
            if (!previous) traceOrder.push(traceId);
            traces.set(traceId, trace);
            upsertTracePart(trace, currentStep);
            setPhase('thinking', '思考中');
            runtime.runManager.emit(run, 'tool', { ...trace, step: currentStep });
            runtime.sessions.appendEvent({
              ts: new Date().toISOString(),
              session_id: active.id,
              kind: 'tool',
              name,
              status: trace.status === 'running' ? 'ok' : trace.status,
              latency_ms: trace.latency_ms,
              detail: trace.detail,
            });
            if (ok) {
              for (const citation of collectCitations(output)) {
                if (citationIds.has(citation.id)) continue;
                citationIds.add(citation.id);
                citations.push(citation);
                if (citations.length >= 8) break;
              }
            }
          },
          onRetry: async (progress) => {
            for (const [id, trace] of traces) {
              if (trace.status !== 'running') continue;
              const skipped: AgentToolTrace = {
                ...trace,
                status: 'skipped',
                summary: '连接中断，已随重试中止',
              };
              traces.set(id, skipped);
              upsertTracePart(skipped, currentStep);
              runtime.runManager.emit(run, 'tool', { ...skipped, step: currentStep });
            }
            run.retry = progress;
            setPhase('retry', `网关波动，第 ${progress.attempt}/${progress.maxAttempts} 次重试`);
            runtime.runManager.emit(run, 'retry', {
              attempt: progress.attempt,
              max_attempts: progress.maxAttempts,
              delay_ms: progress.delayMs,
              reason: progress.reason,
            });
          },
        },
      );

      totalTokens = out.usage.totalTokens;
      finalizeStep(currentStep);
      if (!run.content.trim() && out.toolCalls.length === 0) {
        throw new Error('模型返回了空回答，请重试或检查模型网关。');
      }
      const assistant = persist('done');
      runtime.sessions.appendEvent({
        ts: new Date().toISOString(),
        session_id: active.id,
        kind: 'message',
        name: 'assistant.reply',
        status: 'ok',
        latency_ms: assistant.usage?.latency_ms,
        detail: {
          runtime: 'ai-sdk',
          tools: traceOrder.length,
          citations: citations.length,
          ui_template: out.uiTemplate,
          stop: out.stop,
        },
      });
      runtime.sessions.setRunStatus(active.id, 'done', { unread: true });
      run.phase = 'done';
      run.statusText = '已完成';
      run.retry = null;
      runtime.runManager.emit(run, 'done', { message: assistant, session: runtime.sessions.get(active.id) });
    } catch (err) {
      const aborted = run.controller.signal.aborted;
      const message = err instanceof Error ? err.message : String(err);
      const stopReason = aborted ? 'stopped' : 'failed';
      persist(stopReason);
      runtime.sessions.appendEvent({
        ts: new Date().toISOString(),
        session_id: active.id,
        kind: 'error',
        name: 'assistant.reply',
        status: 'error',
        latency_ms: Date.now() - started,
        detail: { message: aborted ? 'stopped' : message },
      });
      runtime.sessions.setRunStatus(active.id, stopReason, { unread: true });
      run.phase = stopReason;
      run.statusText = aborted ? '已停止' : '生成失败';
      run.retry = null;
      if (aborted) {
        runtime.runManager.emit(run, 'stopped', {
          message: '已停止',
          session: runtime.sessions.get(active.id),
        });
      } else {
        run.error = message;
        runtime.runManager.emit(run, 'error', { message, session: runtime.sessions.get(active.id) });
      }
    } finally {
      for (const t of timers) {
        clearInterval(t.heartbeat);
        clearTimeout(t.timer);
        runtime.runManager.pendingActions.delete(t.requestId);
      }
      run.pendingAction = null;
      runtime.sessions.setPendingAction(active.id, null);
      runtime.runManager.runs.delete(run.runId);
      if (runtime.runManager.sessionRun.get(active.id) === run.runId) {
        runtime.runManager.sessionRun.delete(active.id);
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
        session: runtime.sessions.get(active.id) as AgentSession,
        run_id: run.runId,
        assistant_id: run.assistantId,
        user_message: userMessage,
      },
    },
    input.abortSignal,
  );
}
