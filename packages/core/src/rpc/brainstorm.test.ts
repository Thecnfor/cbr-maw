import { call } from '@orpc/server';
import { expect, it } from 'vitest';
import { BrainstormSandbox } from '../collab/brainstorm.js';
import type { CoreRuntime } from '../runtime/context.js';
import { appRouter } from './router.js';

it('群聊发言返回可恢复的完整线程和实际预算状态', async () => {
  const brainstorm = new BrainstormSandbox();
  const thread = brainstorm.open({
    topic: '测试',
    scope: { kind: 'domain', subjects: [], tags: [] },
    as_of: '2025-01-01',
    pit_strict: true,
    max_turns: 1,
  });
  const context = { runtime: { brainstorm } as CoreRuntime };
  const res = await call(appRouter.collab.brainstormPost, {
    threadId: thread.id, role: 'proposer', source_session: 'session', content: '发言',
  }, { context });
  expect(res.thread).toMatchObject({
    id: thread.id, turns: 1, status: 'closed', messages: [{ content: '发言' }],
  });
  expect(res.thread?.tokens_used).toBeGreaterThan(0);
});
