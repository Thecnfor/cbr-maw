import type { AgentMessage } from '@cbr-maw/contracts';
import { ChatQuoteSchema } from '@cbr-maw/contracts';
import { os } from '@orpc/server';
import { z } from 'zod';
import { newAgentMessageId } from '../../agent/run-manager.js';
import {
  generateAgentSuggestions,
  resolveResearchUnit,
  runAgentDream,
  searchAgentMemory,
  streamAgentChat,
  streamSessionInvestigation,
} from '../../index.js';
import type { CoreRpcContext } from '../router-context.js';

const base = os.$context<CoreRpcContext>();

export const agentRouter = base.router({
  sessionsList: base.handler(({ context }) => context.runtime.sessions.list()),
  sessionsCreate: base
    .input(z.object({ title: z.string().optional() }).optional())
    .handler(({ input, context }) => context.runtime.sessions.create(input?.title)),
  sessionsGet: base.input(z.object({ id: z.string() })).handler(({ input, context }) => {
    const session = context.runtime.sessions.get(input.id);
    if (!session) throw new Error('未找到该会话');
    const seen = context.runtime.sessions.markSeen(input.id) ?? session;
    return {
      session: seen,
      messages: context.runtime.sessions.activeMessages(input.id),
      versions: context.runtime.sessions.versions(input.id),
      events: context.runtime.sessions.events(input.id),
    };
  }),
  sessionsUpdate: base
    .input(z.object({ id: z.string(), title: z.string().optional(), pinned: z.boolean().optional() }))
    .handler(({ input, context }) => {
      const session = context.runtime.sessions.update(input.id, {
        title: input.title,
        pinned: input.pinned,
      });
      if (!session) throw new Error('未找到该会话');
      return { session };
    }),
  sessionsDelete: base
    .input(z.object({ id: z.string() }))
    .handler(({ input, context }) => ({ ok: context.runtime.sessions.remove(input.id) })),
  sessionsBranch: base
    .input(z.object({ id: z.string(), message_id: z.string() }))
    .handler(({ input, context }) => {
      const session = context.runtime.sessions.setLeaf(input.id, input.message_id);
      if (!session) throw new Error('未找到该会话');
      return {
        session,
        messages: context.runtime.sessions.activeMessages(input.id),
        versions: context.runtime.sessions.versions(input.id),
      };
    }),
  runsList: base
    .input(z.object({ sessionId: z.string().optional() }).optional())
    .handler(({ input, context }) => ({
      runs: context.runtime.runManager.listSnapshots(input?.sessionId),
    })),
  runStop: base
    .input(z.object({ runId: z.string() }))
    .handler(({ input, context }) => ({ ok: context.runtime.runManager.stopRun(input.runId) })),
  sessionStop: base
    .input(z.object({ sessionId: z.string() }))
    .handler(({ input, context }) => ({ ok: context.runtime.runManager.stopSessionRun(input.sessionId) })),
  interject: base
    .input(z.object({ sessionId: z.string(), text: z.string() }))
    .handler(({ input, context }) => {
      const { runtime } = context;
      const text = input.text.trim();
      if (!text) return { ok: false as const, error: '插话内容为空' };
      const runId = runtime.runManager.sessionRun.get(input.sessionId);
      const run = runId ? runtime.runManager.runs.get(runId) : undefined;
      if (!run) return { ok: false as const, error: '当前没有进行中的对话' };
      const session = runtime.sessions.get(input.sessionId);
      const message: AgentMessage = {
        id: newAgentMessageId(),
        session_id: input.sessionId,
        role: 'user',
        content: text,
        created_at: new Date().toISOString(),
        citations: [],
        tools: [],
        surface_ids: [],
        parts: [],
        parent_id: session?.leaf_message_id ?? run.assistantParentId,
        stop_reason: 'done',
      };
      runtime.sessions.append(message);
      // 后续 assistant 消息挂到插话之后，保证活动分支线性连续。
      run.assistantParentId = message.id;
      runtime.runManager.emit(run, 'user_interjection', { message });
      runtime.runManager.pushInterjection(run, text);
      return { ok: true as const, message };
    }),
  runtime: base.handler(({ context }) => ({
    harness: 'builtin' as const,
    ready: true,
    error: null,
    model: context.runtime.slotRouter.getConfig().model,
    active_sessions: context.runtime.sessions.list().length,
  })),
  researchUnitGet: base.input(z.object({ id: z.string() })).handler(({ input, context }) => {
    const session = context.runtime.sessions.get(input.id);
    if (!session) throw new Error('未找到该会话');
    return { unit: resolveResearchUnit({ session, dataHome: context.runtime.dataHome }) };
  }),
  researchUnitUpdate: base
    .input(
      z.object({
        id: z.string(),
        as_of: z.string().optional(),
        pit_strict: z.boolean().optional(),
        recall_scope: z.enum(['session', 'domain', 'global']).optional(),
        scope: z
          .object({
            kind: z.enum(['domain', 'asset', 'region', 'topic']).optional(),
            subjects: z.array(z.string()).optional(),
            tags: z.array(z.string()).optional(),
          })
          .optional(),
        situation_snapshot_ref: z.string().nullable().optional(),
      }),
    )
    .handler(({ input, context }) => {
      const existing = context.runtime.sessions.get(input.id);
      if (!existing) throw new Error('未找到该会话');
      const nextScope = input.scope
        ? {
            kind: input.scope.kind ?? existing.scope?.kind ?? 'domain',
            subjects: input.scope.subjects ?? existing.scope?.subjects ?? [],
            tags: input.scope.tags ?? existing.scope?.tags ?? [],
          }
        : undefined;
      const updated = context.runtime.sessions.updateResearchUnit(input.id, {
        ...(input.as_of !== undefined ? { as_of: input.as_of } : {}),
        ...(input.pit_strict !== undefined ? { pit_strict: input.pit_strict } : {}),
        ...(input.recall_scope !== undefined ? { recall_scope: input.recall_scope } : {}),
        ...(nextScope !== undefined ? { scope: nextScope } : {}),
        ...(input.situation_snapshot_ref !== undefined
          ? { situation_snapshot_ref: input.situation_snapshot_ref }
          : {}),
      });
      if (!updated) throw new Error('更新研究单元失败');
      return {
        session: updated,
        unit: resolveResearchUnit({ session: updated, dataHome: context.runtime.dataHome }),
      };
    }),
  memory: base
    .input(z.object({ q: z.string().optional(), as_of: z.string().optional(), top_k: z.number().optional() }))
    .handler(({ input, context }) =>
      searchAgentMemory(context.runtime, {
        query: input.q,
        asOf: input.as_of,
        topK: input.top_k,
      }),
    ),
  dream: base
    .input(
      z.object({
        as_of: z.string().optional(),
        lookback_days: z.number().optional(),
        horizon: z.number().optional(),
        session_id: z.string().optional(),
      }),
    )
    .handler(({ input, context }) => runAgentDream(context.runtime, input)),
  suggestions: base
    .input(
      z.object({
        asOf: z.string().optional(),
        pageContext: z
          .object({
            space: z.string().optional(),
            title: z.string().optional(),
            facts: z
              .array(z.object({ label: z.string().optional(), value: z.string().optional() }))
              .optional(),
          })
          .optional(),
        contextCard: z.unknown().optional(),
      }),
    )
    .handler(({ input, context }) =>
      generateAgentSuggestions(context.runtime, {
        asOf: input.asOf,
        pageContext: input.pageContext,
        contextCard: input.contextCard as Parameters<typeof generateAgentSuggestions>[1]['contextCard'],
      }),
    ),
  action: base
    .input(
      z.object({
        sessionId: z.string(),
        requestId: z.string(),
        decision: z.enum(['approve', 'reject']),
        confirmed: z.boolean().optional(),
        result: z.string().optional(),
      }),
    )
    .handler(({ input, context }) => {
      const res = context.runtime.runManager.resolveAction(context.runtime.sessions, input);
      if (!res.ok) return { ok: false, error: res.error };
      return { ok: true };
    }),
  chat: base
    .input(
      z.object({
        sessionId: z.string().optional(),
        question: z.string(),
        contextCard: z.unknown().optional(),
        asOf: z.string().optional(),
        pageContext: z
          .object({
            space: z.string().optional(),
            title: z.string().optional(),
            facts: z
              .array(z.object({ label: z.string().optional(), value: z.string().optional() }))
              .optional(),
          })
          .optional(),
        viewContext: z.unknown().optional(),
        history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() })).optional(),
        reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
        attachments: z
          .array(
            z.object({
              id: z.string(),
              name: z.string(),
              kind: z.enum(['tabular', 'text', 'document', 'image', 'archive', 'ebook', 'unknown']),
              size: z.number().default(0),
              hint: z.string().optional(),
            }),
          )
          .optional(),
        quotes: z.array(ChatQuoteSchema).max(12).optional(),
        editOf: z.string().optional(),
        regenerateOf: z.string().optional(),
      }),
    )
    .handler(async function* ({ input, context, signal }) {
      for await (const ev of streamAgentChat(context.runtime, {
        ...input,
        contextCard: input.contextCard as Parameters<typeof streamAgentChat>[1]['contextCard'],
        viewContext: input.viewContext as Parameters<typeof streamAgentChat>[1]['viewContext'],
        abortSignal: signal,
      })) {
        yield ev;
      }
    }),
  investigate: base
    .input(
      z.object({
        sessionId: z.string(),
        asOf: z.string().optional(),
        mode: z.enum(['single', 'independent', 'collaborative']).optional(),
        weakEvidence: z.boolean().optional(),
        scope: z.string().optional(),
        note: z.string().optional(),
      }),
    )
    .handler(async function* ({ input, context, signal }) {
      for await (const ev of streamSessionInvestigation(context.runtime, {
        ...input,
        abortSignal: signal,
      })) {
        yield ev;
      }
    }),
});
