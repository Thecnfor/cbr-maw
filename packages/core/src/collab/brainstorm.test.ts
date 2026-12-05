import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BrainstormSandbox } from './brainstorm.js';
import { ProposalInbox } from './inbox.js';

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-bs-'));
}

const scope = { kind: 'domain' as const, subjects: [], tags: [] };

function setup(opts: { maxTurns?: number; maxTokens?: number } = {}) {
  const inbox = new ProposalInbox({ dataHome: tmpHome() });
  const sandbox = new BrainstormSandbox({ inbox, ...opts });
  const thread = sandbox.open({ topic: '流动性冲击', scope, as_of: '2020-03-20', pit_strict: true });
  return { inbox, sandbox, thread };
}

describe('brainstorm sandbox (read-shared / write-sandboxed)', () => {
  it('drops future-evidence context in strict mode while keeping past context', () => {
    const { sandbox, thread } = setup();
    const { accepted, dropped } = sandbox.shareContext(thread.id, [
      { session_id: 's1', role: 'regulator', summary: '过去结论', evidence_uris: ['ev://1'], max_source_as_of: '2020-03-01' },
      { session_id: 's2', role: 'investor', summary: '未来结论', evidence_uris: ['ev://2'], max_source_as_of: '2024-01-01' },
    ]);
    expect(accepted.map((c) => c.session_id)).toEqual(['s1']);
    expect(dropped).toBe(1);
  });

  it('marks every message as hypothesis and never auto-promotes', () => {
    const { sandbox, thread } = setup();
    const res = sandbox.post(thread.id, { role: 'proposer', source_session: 's1', content: '一个假设' });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.message.level).toBe('hypothesis');
  });

  it('enforces max-turn budget and closes the thread', () => {
    const { sandbox, thread } = setup({ maxTurns: 2 });
    expect(sandbox.post(thread.id, { role: 'proposer', source_session: 's1', content: 'a' }).ok).toBe(true);
    expect(sandbox.post(thread.id, { role: 'challenger', source_session: 's1', content: 'b' }).ok).toBe(true);
    // 达到 2 轮后线程关闭。
    const third = sandbox.post(thread.id, { role: 'proposer', source_session: 's1', content: 'c' });
    expect(third.ok).toBe(false);
    expect(sandbox.get(thread.id)?.status).toBe('closed');
  });

  it('requires evidence before promoting a sandbox message to a proposal', () => {
    const { sandbox, thread } = setup();
    const posted = sandbox.post(thread.id, { role: 'proposer', source_session: 's1', content: '无证据洞见' });
    if (!posted.ok) throw new Error('post failed');
    const res = sandbox.promoteToProposal(thread.id, posted.message.id, { role: 'regulator' });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toContain('证据');
  });

  it('promotes an evidence-backed message into the review inbox (not straight to blackboard)', () => {
    const { sandbox, thread, inbox } = setup();
    const posted = sandbox.post(thread.id, {
      role: 'proposer',
      source_session: 's1',
      content: '有证据的洞见',
      evidence_uris: ['ev://ev_1'],
    });
    if (!posted.ok) throw new Error('post failed');
    const res = sandbox.promoteToProposal(thread.id, posted.message.id, { role: 'regulator' });
    expect(res.ok).toBe(true);
    // 进入收件箱候选态，需人工批准才晋升。
    expect(inbox.list({ status: 'candidate' })).toHaveLength(1);
  });
});
