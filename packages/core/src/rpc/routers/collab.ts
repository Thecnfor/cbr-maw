import { os } from '@orpc/server';
import { z } from 'zod';
import { consolidate, resolveResearchUnit } from '../../index.js';
import type { CoreRpcContext } from '../router-context.js';

const base = os.$context<CoreRpcContext>();

export const collabRouter = base.router({
  inboxList: base
    .input(
      z
        .object({
          status: z.enum(['candidate', 'promoted', 'conflict_kept', 'rejected']).optional(),
          target: z.enum(['blackboard', 'wiki', 'skill']).optional(),
        })
        .optional(),
    )
    .handler(({ input, context }) => ({
      proposals: context.runtime.inbox.list(input),
    })),
  inboxTriage: base
    .input(
      z.object({
        id: z.string(),
        decision: z.enum(['approved', 'rejected']).optional(),
        note: z.string().optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      if (!input.decision) {
        const proposal = await context.runtime.inbox.triage(input.id);
        if (!proposal) throw new Error('提案不存在');
        return proposal;
      }
      return input.decision === 'approved'
        ? context.runtime.inbox.approve([input.id], input.note ?? 'local-user')
        : context.runtime.inbox.reject([input.id], input.note ?? 'local-user');
    }),
  inboxAction: base
    .input(
      z.object({
        action: z.enum(['approve', 'reject', 'rollback']),
        ids: z.array(z.string()),
        actor: z.string().optional(),
      }),
    )
    .handler(({ input, context }) => {
      const actor = input.actor ?? 'local-user';
      const changed =
        input.action === 'approve'
          ? context.runtime.inbox.approve(input.ids, actor)
          : input.action === 'rollback'
            ? context.runtime.inbox.rollback(input.ids, actor)
            : context.runtime.inbox.reject(input.ids, actor);
      return { changed };
    }),
  consolidate: base
    .input(
      z.object({
        session_id: z.string(),
        role: z.string().optional(),
        triage: z.boolean().optional(),
        candidates: z
          .array(
            z.object({
              target: z.enum(['blackboard', 'wiki', 'skill']).optional(),
              kind: z.string().optional(),
              content: z.string(),
              evidence_uris: z.array(z.string()).optional(),
              max_source_as_of: z.string().optional(),
            }),
          )
          .optional(),
      }),
    )
    .handler(async ({ input, context }) => {
      const session = context.runtime.sessions.get(input.session_id);
      if (!session) throw new Error('缺少有效会话');
      const unit = resolveResearchUnit({ session, dataHome: context.runtime.dataHome });
      const candidates = (input.candidates ?? [])
        .filter((x) => x.content.trim().length > 0)
        .map((x) => ({
          target: (x.target ?? 'wiki') as 'blackboard' | 'wiki' | 'skill',
          kind: x.kind ?? 'note',
          content: x.content,
          evidence_uris: x.evidence_uris ?? [],
          max_source_as_of: x.max_source_as_of ?? unit.asOf,
        }));
      return consolidate(
        { inbox: context.runtime.inbox, triage: input.triage ?? true },
        {
          session_id: unit.sessionId,
          role: input.role ?? 'single',
          scope: unit.scope,
          as_of: unit.asOf,
          pit_strict: unit.pitStrict,
          candidates,
        },
      );
    }),
  brainstormOpen: base
    .input(
      z.object({
        session_id: z.string(),
        topic: z.string().optional(),
        max_turns: z.number().optional(),
        max_tokens: z.number().optional(),
      }),
    )
    .handler(({ input, context }) => {
      const session = context.runtime.sessions.get(input.session_id);
      if (!session) throw new Error('缺少有效会话');
      const unit = resolveResearchUnit({ session, dataHome: context.runtime.dataHome });
      const thread = context.runtime.brainstorm.open({
        topic: (input.topic ?? '头脑风暴').slice(0, 120),
        scope: unit.scope,
        as_of: unit.asOf,
        pit_strict: unit.pitStrict,
        max_turns: input.max_turns,
        max_tokens: input.max_tokens,
      });
      return { thread };
    }),
  brainstormPost: base
    .input(
      z.object({
        threadId: z.string(),
        role: z.enum(['proposer', 'challenger', 'devils_advocate', 'moderator']),
        source_session: z.string(),
        content: z.string(),
        evidence_uris: z.array(z.string()).optional(),
      }),
    )
    .handler(({ input, context }) => {
      const result = context.runtime.brainstorm.post(input.threadId, {
        role: input.role,
        source_session: input.source_session,
        content: input.content,
        evidence_uris: input.evidence_uris ?? [],
      });
      return { ...result, thread: context.runtime.brainstorm.get(input.threadId) };
    }),
  brainstormPromote: base
    .input(z.object({ threadId: z.string(), message_id: z.string(), role: z.string().optional() }))
    .handler(({ input, context }) =>
      context.runtime.brainstorm.promoteToProposal(input.threadId, input.message_id, {
        role: input.role ?? 'single',
      }),
    ),
});
