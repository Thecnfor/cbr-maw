import type { ChatAttachment, ChatQuote } from '@cbr-maw/contracts';
import { create } from 'zustand';
import {
  appendDelta,
  dedupeMessages,
  mergeFinalMessage,
  messagePromptContent,
  optimisticUserMessage,
  preserveReasoningAcrossHistory,
  setStepDuration,
  upsertToolPart,
} from '../features/ai/messageParts';
import { emitFormalTrace } from '../lib/formal-trace';
import { stageLabel } from '../lib/labels';
import { orpcClient } from '../lib/orpc';
import { refreshInvestigations } from '../lib/queryClient';
import { streamAgentChat, streamAgentInvestigation } from '../lib/streams';
import type { AgentRunSnapshot } from '../lib/types';
import { useCaseStore } from './case';
import {
  beginRunEpoch,
  clearSessionHistory,
  currentHistoryVersion,
  currentRunEpoch,
  isStaleHistoryVersion,
  isStaleRunEpoch,
  sharedSessionHistory,
} from './chat-history';
import { installChatWatchdog, reconcileChatRun } from './chat-reconcile';
import {
  blankChatSlice,
  type ChatPhase,
  type ChatRequestContext,
  type ChatSlice,
  type ChatState,
  composerAfterSend,
  type DraftAttachment,
  emptyInvestigationBlock,
  type InvestigationPart,
  mergeSnapshot,
  readyAttachmentMeta,
} from './chat-types';
import { useRunStore } from './run';

export type { ChatRequestContext, ChatSlice, DraftAttachment };

const controllers = new Map<string, AbortController>();

function localId(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export const useChatStore = create<ChatState>((set, get) => {
  const update = (id: string, patch: (slice: ChatSlice) => Partial<ChatSlice>) =>
    set((state) => {
      const current = state.slices[id] ?? blankChatSlice(id);
      return { slices: { ...state.slices, [id]: { ...current, ...patch(current) } } };
    });

  const ensure = (id: string) => {
    const existing = get().slices[id];
    if (existing) return existing;
    const slice = blankChatSlice(id);
    set((state) => ({ slices: { ...state.slices, [id]: slice } }));
    return slice;
  };

  /** 收到任意真实流事件即证明连接仍有效，同时刷新静默看门狗计时。 */
  const touch = () => ({ attached: true as const, lastEventAt: Date.now() });

  /** 用服务端快照接管活动 run；只有确认无本地流时才由调用方使用。 */
  const adoptRun = (id: string, run: AgentRunSnapshot) =>
    update(id, (current) => ({
      running: true,
      attached: false,
      runId: run.run_id,
      assistantId: run.assistant_id,
      parts: run.parts ?? [],
      content: run.content ?? '',
      phase: run.phase as ChatPhase,
      statusText: run.status_text || '思考中',
      retry: run.retry ?? null,
      error: run.error ?? null,
      lastEventAt: Date.now(),
      pendingAction: run.pending_action ?? null,
      messages: dedupeMessages([...current.messages, run.user_message]),
      optimisticUserId: null,
    }));

  const reconcile = (id: string, checkRun = false, epoch = currentRunEpoch(id)) =>
    reconcileChatRun(id, checkRun, epoch, update, adoptRun);

  const run = async (
    id: string,
    text: string,
    ctx: ChatRequestContext,
    mode: 'send' | 'edit' | 'regen',
    ids?: { userId?: string; assistantId?: string },
    attachments: ChatAttachment[] = [],
    quotes: ChatQuote[] = [],
  ) => {
    const slice = ensure(id);
    if (slice.running) {
      emitFormalTrace('send_while_running');
      return;
    }

    const optimisticUser = optimisticUserMessage({
      id: localId('u'),
      sessionId: id,
      content: text,
      attachments,
      quotes,
    });

    update(id, (current) => {
      if (mode === 'regen' && ids?.assistantId) {
        const index = current.messages.findIndex((m) => m.id === ids.assistantId);
        return {
          messages: index >= 0 ? current.messages.slice(0, index) : current.messages,
          optimisticUserId: null,
        };
      }
      if (mode === 'edit' && ids?.userId) {
        const index = current.messages.findIndex((m) => m.id === ids.userId);
        const head = index >= 0 ? current.messages.slice(0, index) : current.messages;
        return {
          messages: [...head, optimisticUser],
          optimisticUserId: optimisticUser.id,
        };
      }
      return {
        messages: [...current.messages, optimisticUser],
        optimisticUserId: optimisticUser.id,
      };
    });
    update(id, () => ({
      running: true,
      attached: true,
      phase: 'thinking',
      statusText: mode === 'regen' ? '重新生成' : '思考中',
      retry: null,
      error: null,
      parts: [],
      content: '',
      assistantId: null,
      runId: null,
      stopReason: 'done',
      lastEventAt: Date.now(),
    }));
    emitFormalTrace('send_idle');

    const controller = new AbortController();
    controllers.set(id, controller);
    const epoch = beginRunEpoch(id);

    const history = get()
      .slices[id].messages.filter((m) => m.id !== optimisticUser.id && messagePromptContent(m))
      .slice(-8)
      .map((m) => ({ role: m.role, content: messagePromptContent(m) }));

    try {
      await streamAgentChat({
        sessionId: id,
        question: text,
        contextCard: ctx.contextCard,
        asOf: ctx.asOf,
        pageContext: ctx.pageContext,
        viewContext: ctx.viewContext,
        history,
        attachments: attachments.map((file) => ({
          id: file.id,
          name: file.name,
          kind: file.kind,
          size: file.size,
          hint: file.hint,
        })),
        quotes: quotes.map((quote) => ({
          id: quote.id,
          message_id: quote.message_id,
          role: quote.role,
          text: quote.text,
          source_title: quote.source_title,
        })),
        editOf: mode === 'edit' ? ids?.userId : undefined,
        regenerateOf: mode === 'regen' ? ids?.assistantId : undefined,
        signal: controller.signal,
        onSession: (event) => {
          emitFormalTrace('stream_event');
          update(id, (current) => {
            const temp = current.optimisticUserId;
            const messages = temp
              ? current.messages.map((m) => (m.id === temp ? event.user_message : m))
              : dedupeMessages([...current.messages, event.user_message]);
            return {
              ...touch(),
              messages: dedupeMessages(messages),
              optimisticUserId: null,
              runId: event.run_id,
              assistantId: event.assistant_id,
            };
          });
        },
        onPhase: (phase, statusText) => {
          emitFormalTrace('stream_event');
          update(id, () => ({ ...touch(), phase: phase as ChatPhase, statusText }));
        },
        onStepStart: (step) =>
          update(id, (current) => ({
            ...touch(),
            parts: [...current.parts, { type: 'step-start', step }],
          })),
        onStepEnd: (step, durationMs) =>
          update(id, (current) => ({
            ...touch(),
            parts: setStepDuration(current.parts, step, durationMs),
          })),
        onTool: (trace, step) =>
          update(id, (current) => ({ ...touch(), parts: upsertToolPart(current.parts, trace, step) })),
        onDelta: (delta, step) =>
          update(id, (current) => ({
            ...touch(),
            parts: appendDelta(current.parts, 'text', delta, step),
            content: current.content + delta,
          })),
        onReasoning: (delta, step) =>
          update(id, (current) => ({
            ...touch(),
            parts: appendDelta(current.parts, 'reasoning', delta, step),
          })),
        onRetry: (progress) =>
          update(id, () => ({
            ...touch(),
            retry: progress,
            phase: progress ? 'retry' : 'thinking',
            statusText: progress ? `重试中，第 ${progress.attempt}/${progress.max_attempts} 次` : '思考中',
          })),
        onA2ui: () => undefined,
        onActionRequest: (pending) => {
          emitFormalTrace('action_request');
          update(id, () => ({
            ...touch(),
            pendingAction: pending,
            phase: 'waiting',
            statusText: '等待确认',
          }));
        },
        onActionResolved: (event) =>
          update(id, (current) => ({
            ...touch(),
            pendingAction:
              current.pendingAction?.request_id === event.request_id ? null : current.pendingAction,
            phase: 'thinking',
            statusText: '继续生成',
          })),
        onInvestigationStart: () => {
          const rs = useRunStore.getState();
          rs.clearRunEvents();
          rs.setIsRunning(true);
        },
        onRunEvent: (ev) => useRunStore.getState().pushRunEvent(ev),
        onStageSnapshot: (snap) => useRunStore.getState().pushSnapshot(snap),
        onRoleStream: (ev) => useRunStore.getState().pushRoleStream(ev),
        onTopologyPatch: (patch) => useRunStore.getState().applyTopologyPatch(patch),
        onInvestigationDone: ({ card, status }) => {
          useRunStore.getState().setIsRunning(false, status === 'done' && !!card);
          if (card) refreshInvestigations();
          if (card) useCaseStore.getState().setCurrentCard(card);
        },
        onInterjection: (message) =>
          update(id, (current) => ({
            ...touch(),
            messages: dedupeMessages([...current.messages, message]),
          })),
        onDone: ({ message }) => {
          emitFormalTrace('terminal_event');
          useRunStore.getState().setIsRunning(false);
          update(id, (current) => ({
            messages: mergeFinalMessage(current.messages, message, current.parts),
          }));
          void reconcile(id, false, epoch);
        },
        onStopped: () => {
          emitFormalTrace('terminal_event');
          useRunStore.getState().setIsRunning(false);
          void reconcile(id, false, epoch);
        },
        onError: (message) => {
          emitFormalTrace('terminal_event');
          useRunStore.getState().setIsRunning(false);
          update(id, () => ({ error: message }));
          void reconcile(id, false, epoch);
        },
      });

      // 流在没有终态事件时结束（连接被中断等）：以服务端快照为准收敛，避免永远停在“生成中”。
      if (get().slices[id]?.running) {
        emitFormalTrace('stream_end');
        update(id, () => ({ attached: false }));
        await get().syncRun(id);
      }
    } catch {
      if (controller.signal.aborted) {
        await reconcile(id, false, epoch);
      } else {
        // 网络中断不等同于运行失败：先看服务端是否仍在跑，能接续就继续接续。
        await reconcile(id, true, epoch);
      }
    } finally {
      if (controllers.get(id) === controller) controllers.delete(id);
    }
  };

  return {
    slices: {},
    ensure,
    setDraft: (id, text) => {
      if (text.length > 0) emitFormalTrace('set_draft');
      update(id, () => ({ draft: text }));
    },
    addAttachments: (id, files) =>
      update(id, (current) => ({
        attachments: [
          ...current.attachments.filter((existing) => !files.some((f) => f.localId === existing.localId)),
          ...files,
        ],
      })),
    updateAttachment: (id, localId, patch) =>
      update(id, (current) => ({
        attachments: current.attachments.map((file) =>
          file.localId === localId ? { ...file, ...patch } : file,
        ),
      })),
    removeAttachment: (id, localId) =>
      update(id, (current) => ({
        attachments: current.attachments.filter((file) => file.localId !== localId),
      })),
    addQuotes: (id, quotes) =>
      update(id, (current) => {
        const existing = new Set(current.quotes.map((quote) => `${quote.message_id}:${quote.text}`));
        const next = quotes
          .filter((quote) => !existing.has(`${quote.message_id}:${quote.text}`))
          .map((quote) => ({ ...quote, id: localId('quote') }));
        return { quotes: [...current.quotes, ...next] };
      }),
    setQuotes: (id, quotes) => update(id, () => ({ quotes })),
    removeQuote: (id, quoteId) =>
      update(id, (current) => ({ quotes: current.quotes.filter((quote) => quote.id !== quoteId) })),
    clearError: (id) => update(id, () => ({ error: null })),
    load: async (id) => {
      ensure(id);
      const epoch = currentRunEpoch(id);
      const historyVersion = currentHistoryVersion(id);
      const request = sharedSessionHistory(id);
      try {
        const detail = await request;
        if (isStaleRunEpoch(id, epoch) || isStaleHistoryVersion(id, historyVersion)) return;
        update(id, (current) =>
          current.attached
            ? { versions: detail.versions, loaded: true }
            : {
                messages: preserveReasoningAcrossHistory(detail.messages, current.messages),
                versions: detail.versions,
                loaded: true,
              },
        );
      } catch {
        if (!isStaleRunEpoch(id, epoch)) update(id, () => ({ loaded: true }));
      } finally {
        clearSessionHistory(id, request);
      }
      // 刷新后/切回后接管仍在服务端运行的 run。
      await get().syncRun(id);
    },
    syncRun: async (id) => {
      const slice = get().slices[id];
      // 本进程有活跃 SSE 且最近仍有事件时以流为准；静默超过 8s 视为失效，改用快照 + 轮询。
      const fresh = slice?.attached && slice.running && Date.now() - (slice.lastEventAt || 0) < 8_000;
      if (fresh) return;
      let run: AgentRunSnapshot | undefined;
      try {
        const { runs: list } = await orpcClient.agent.runsList({ sessionId: id });
        run = list.find((item) => item.session_id === id);
      } catch {
        // 服务端失联且本地已无活跃流：按终态收敛，避免运行态永久卡死。
        if (get().slices[id]?.running) await reconcile(id);
        return;
      }
      if (!run) {
        if (get().slices[id]?.running) {
          emitFormalTrace('poll_no_run');
          await reconcile(id);
        }
        return;
      }
      emitFormalTrace('poll_adopt');
      adoptRun(id, run);
    },
    send: (id, text, ctx) => {
      const draft = get().slices[id];
      const attachments = readyAttachmentMeta(draft?.attachments ?? []);
      const quotes = draft?.quotes ?? [];
      // 运行中发送会被 run() 丢弃：此时不得先清草稿/附件/引用。
      if (!draft?.running) update(id, (current) => composerAfterSend(current));
      return run(id, text.trim(), ctx, 'send', undefined, attachments, quotes);
    },
    interject: async (id, text) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const slice = get().slices[id];
      if (!slice?.running) return;
      try {
        await orpcClient.agent.interject({ sessionId: id, text: trimmed });
      } catch {
        /* 插话失败保留用户草稿以外的输入，不打断本轮 */
      }
    },
    startInvestigation: async (id, params) => {
      const slice = get().slices[id] ?? ensure(id);
      if (slice.running) return;
      const epoch = beginRunEpoch(id);
      // 画布与对话共享同一事件源：run store 同步接收阶段快照与角色增量。
      const runStore = useRunStore.getState();
      runStore.clearRunEvents();
      runStore.setIsRunning(true);
      update(id, () => ({
        running: true,
        attached: true,
        phase: 'tool',
        statusText: '协同研判中',
        parts: [],
        content: '',
        retry: null,
        error: null,
        assistantId: null,
        runId: null,
        stopReason: 'done',
        lastEventAt: Date.now(),
      }));
      emitFormalTrace('investigation_start');

      const withBlock = (fn: (block: InvestigationPart) => InvestigationPart) =>
        update(id, (current) => {
          const parts = [...current.parts];
          const index = parts.findIndex((part) => part.type === 'investigation');
          const base =
            index >= 0 && parts[index]?.type === 'investigation'
              ? (parts[index] as InvestigationPart)
              : emptyInvestigationBlock();
          const next = fn({ ...base, snapshots: [...base.snapshots], streams: [...base.streams] });
          if (index >= 0) parts[index] = next;
          else parts.push(next);
          return { ...touch(), parts };
        });

      const controller = new AbortController();
      controllers.set(id, controller);
      try {
        await streamAgentInvestigation({
          sessionId: id,
          asOf: params.asOf,
          mode: params.mode,
          weakEvidence: params.weakEvidence,
          signal: controller.signal,
          onSession: (event) =>
            update(id, (current) => ({
              ...touch(),
              runId: event.run_id,
              assistantId: event.assistant_id,
              // 隐藏指令只用于回溯，不进入可见消息流。
              messages: event.user_message.hidden_user
                ? current.messages
                : dedupeMessages([...current.messages, event.user_message]),
            })),
          onStart: () => withBlock((block) => ({ ...block, status: 'running' })),
          onEvent: (ev) => useRunStore.getState().pushRunEvent(ev),
          onSnapshot: (snap) => {
            withBlock((block) => ({
              ...block,
              run_id: snap.run_id,
              status: 'running',
              snapshots: mergeSnapshot(block.snapshots, snap),
            }));
            useRunStore.getState().pushSnapshot(snap);
            const statusText = `${stageLabel(snap.stage)} · ${snap.summary ?? '处理中'}`;
            update(id, () => ({ ...touch(), statusText }));
          },
          onRoleStream: (ev) => {
            withBlock((block) => {
              const streams = block.streams.map((item) => ({ ...item }));
              const index = streams.findIndex((item) => item.role === ev.role && item.field === ev.field);
              if (index >= 0) streams[index].text += ev.delta;
              else streams.push({ role: ev.role, field: ev.field, text: ev.delta });
              return { ...block, streams };
            });
            useRunStore.getState().pushRoleStream(ev);
          },
          onBlockDone: ({ card, status, runId }) => {
            useRunStore.getState().setIsRunning(false, status === 'done' && !!card);
            if (card) refreshInvestigations();
            withBlock((block) => ({
              ...block,
              run_id: runId || block.run_id,
              card,
              status: status === 'stopped' ? 'stopped' : status === 'failed' ? 'failed' : 'done',
            }));
            update(id, () => ({
              ...touch(),
              phase: status === 'done' ? 'answering' : 'stopped',
              statusText: status === 'done' ? '研判完成' : '已停止',
            }));
          },
          onFinished: (payload) => {
            update(id, (current) => ({
              ...touch(),
              messages: payload.message
                ? dedupeMessages([...current.messages, payload.message])
                : current.messages,
            }));
          },
          onStopped: () => update(id, () => ({ ...touch(), phase: 'stopped' })),
          onError: (message) => update(id, () => ({ ...touch(), error: message })),
        });
      } catch (err) {
        if (!controller.signal.aborted) {
          update(id, () => ({ error: err instanceof Error ? err.message : String(err) }));
        }
      } finally {
        controllers.delete(id);
        useRunStore.getState().setIsRunning(false);
        if (!isStaleRunEpoch(id, epoch)) {
          update(id, (current) => ({
            running: false,
            attached: false,
            phase: current.error ? 'failed' : 'idle',
            statusText: '',
            stopReason: current.error ? 'failed' : 'done',
            pendingAction: null,
          }));
          emitFormalTrace('investigation_finish');
          try {
            const detail = await orpcClient.agent.sessionsGet({ id });
            if (isStaleRunEpoch(id, epoch)) {
              emitFormalTrace('reload_discarded');
            } else {
              update(id, () => ({ messages: detail.messages, versions: detail.versions, loaded: true }));
              emitFormalTrace('reload_resolve');
            }
          } catch {
            /* 保留本地流式内容，下次进入会话再同步 */
          }
        }
      }
    },
    editUser: (id, userId, text, ctx, quotes = []) => {
      const slice = get().slices[id];
      const attachments = readyAttachmentMeta(slice?.attachments ?? []);
      if (!slice?.running) update(id, (current) => composerAfterSend(current));
      return run(id, text.trim(), ctx, 'edit', { userId }, attachments, quotes);
    },
    regenerate: (id, assistantId, ctx) => run(id, '', ctx, 'regen', { assistantId }),
    stop: async (id) => {
      // 让服务端主动停止并落盘部分内容；SSE 收到 stopped 后自行收敛。
      await orpcClient.agent.sessionStop({ sessionId: id }).catch(() => undefined);
    },
    switchVersion: async (id, messageId) => {
      const res = await orpcClient.agent.sessionsBranch({ id, message_id: messageId });
      update(id, () => ({ messages: res.messages, versions: res.versions }));
    },
    appendNote: (id, content) =>
      update(id, (current) => ({
        messages: [
          ...current.messages,
          {
            id: localId('note'),
            session_id: id,
            role: 'assistant',
            content,
            created_at: new Date().toISOString(),
            citations: [],
            tools: [],
            surface_ids: [],
            parts: [],
            parent_id: null,
            stop_reason: 'done',
          },
        ],
      })),
    setPendingAction: (id, pendingAction) => update(id, () => ({ pendingAction })),
  };
});

installChatWatchdog(useChatStore);

/** 订阅某个会话的切片（未初始化时返回稳定的空切片）。 */
export function useChatSlice(sessionId: string | null): ChatSlice | null {
  return useChatStore((state) => (sessionId ? (state.slices[sessionId] ?? null) : null));
}
