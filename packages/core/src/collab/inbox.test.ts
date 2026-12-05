import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProposalInbox } from './inbox.js';
import type { DecisionPort } from '../llm/decision-port.js';

const prov = { session_id: 's1', role: 'regulator', agent_id: 'a1', proposed_at: '2024-01-01T00:00:00Z' };

function baseInput(over: Record<string, unknown> = {}) {
  return {
    target: 'wiki' as const,
    kind: 'entity',
    payload: { text: '某主体跨境敞口上升' },
    evidence_uris: ['ev://ev_1'],
    as_of: '2020-03-20',
    pit_strict: true,
    max_source_as_of: '2020-03-01',
    provenance: prov,
    ...over,
  };
}

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-inbox-'));
}

describe('proposal inbox', () => {
  it('rejects proposals whose evidence is later than a strict session as_of', () => {
    const inbox = new ProposalInbox({ dataHome: tmpHome() });
    const res = inbox.submit(baseInput({ max_source_as_of: '2024-01-01' }) as never);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.kind).toBe('E_PIT_VIOLATION');
    expect(inbox.list()).toHaveLength(0);
  });

  it('accepts future evidence in live mode (pit_strict=false)', () => {
    const inbox = new ProposalInbox({ dataHome: tmpHome() });
    const res = inbox.submit(baseInput({ pit_strict: false, max_source_as_of: '2024-01-01' }) as never);
    expect(res.ok).toBe(true);
  });

  it('requires at least one evidence uri', () => {
    const inbox = new ProposalInbox({ dataHome: tmpHome() });
    const res = inbox.submit(baseInput({ evidence_uris: [] }) as never);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.kind).toBe('E_INVALID_PARAMS');
  });

  it('keeps proposals as candidate when no JEV port is available', async () => {
    const inbox = new ProposalInbox({ dataHome: tmpHome() });
    const res = inbox.submit(baseInput() as never);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const triaged = await inbox.triage(res.proposal.id);
    expect(triaged?.status).toBe('candidate');
    expect(triaged?.triage?.choice).toBe('need_human');
  });

  it('routes low-confidence JEV triage to need_human, never auto-promote', async () => {
    const port: DecisionPort = {
      model: 'fake',
      decide: async () => ({
        answers: { triage: { type: 'choice', choice: 'approve_candidate', probabilities: { approve_candidate: 0.3 } } },
        model: 'fake',
        cached: false,
        latencyMs: 1,
      }),
    };
    const inbox = new ProposalInbox({ dataHome: tmpHome(), port });
    const res = inbox.submit(baseInput() as never);
    if (!res.ok) throw new Error('submit failed');
    const triaged = await inbox.triage(res.proposal.id);
    expect(triaged?.triage?.choice).toBe('need_human');
    expect(triaged?.status).toBe('candidate');
  });

  it('supports batch approve / reject / rollback with audit trail', () => {
    const inbox = new ProposalInbox({ dataHome: tmpHome() });
    const a = inbox.submit(baseInput() as never);
    const b = inbox.submit(baseInput() as never);
    if (!a.ok || !b.ok) throw new Error('submit failed');
    const approved = inbox.approve([a.proposal.id, b.proposal.id], 'human');
    expect(approved.every((p) => p.status === 'promoted')).toBe(true);

    const rolled = inbox.rollback([a.proposal.id], 'human');
    expect(rolled[0].status).toBe('candidate');
    expect(rolled[0].audit.some((x) => x.action === 'status:candidate')).toBe(true);

    const rejected = inbox.reject([b.proposal.id], 'human');
    expect(rejected[0].status).toBe('rejected');
    expect(inbox.list({ status: 'promoted' })).toHaveLength(0);
  });
});
