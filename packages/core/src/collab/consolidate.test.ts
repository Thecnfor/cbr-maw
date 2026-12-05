import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProposalInbox } from './inbox.js';
import { consolidate, looksConflicting, normalizeContent } from './consolidate.js';

function tmpHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-consol-'));
}

const scope = { kind: 'domain' as const, subjects: [], tags: [] };

function baseInput(over: Record<string, unknown> = {}) {
  return {
    session_id: 's1',
    role: 'regulator',
    scope,
    as_of: '2024-08-05',
    pit_strict: false,
    candidates: [
      {
        target: 'wiki' as const,
        kind: 'entity',
        content: '某跨境银行敞口上升',
        evidence_uris: ['ev://ev_1'],
        max_source_as_of: '2024-08-01',
      },
    ],
    ...over,
  };
}

describe('consolidate pipeline', () => {
  it('normalizes content for dedupe', () => {
    expect(normalizeContent('  Hello   World ')).toBe('hello world');
  });

  it('detects contradictory statements as potential conflicts', () => {
    expect(looksConflicting('跨境敞口上升 risk', '跨境敞口未上升 risk')).toBe(true);
    expect(looksConflicting('跨境敞口上升', '跨境敞口上升')).toBe(false);
  });

  it('submits candidates into the review inbox (never straight to knowledge)', async () => {
    const inbox = new ProposalInbox({ dataHome: tmpHome() });
    const res = await consolidate({ inbox }, baseInput() as never);
    expect(res.submitted).toBe(1);
    expect(inbox.list()).toHaveLength(1);
    expect(inbox.list()[0].status).toBe('candidate');
  });

  it('dedupes identical candidates already in the inbox', async () => {
    const inbox = new ProposalInbox({ dataHome: tmpHome() });
    await consolidate({ inbox }, baseInput() as never);
    const res = await consolidate({ inbox }, baseInput() as never);
    expect(res.submitted).toBe(0);
    expect(res.deduped).toBe(1);
    expect(inbox.list()).toHaveLength(1);
  });

  it('skips PIT-violating candidates in strict mode', async () => {
    const inbox = new ProposalInbox({ dataHome: tmpHome() });
    const res = await consolidate(
      { inbox },
      baseInput({
        pit_strict: true,
        as_of: '2020-03-20',
        candidates: [
          {
            target: 'wiki',
            kind: 'entity',
            content: '未来才有的信息',
            evidence_uris: ['ev://ev_9'],
            max_source_as_of: '2024-01-01',
          },
        ],
      }) as never,
    );
    expect(res.submitted).toBe(0);
    expect(res.skipped_pit).toBe(1);
    expect(inbox.list()).toHaveLength(0);
  });

  it('marks conflicting submissions while still keeping both', async () => {
    const inbox = new ProposalInbox({ dataHome: tmpHome() });
    await consolidate({ inbox }, baseInput() as never);
    const res = await consolidate(
      { inbox },
      baseInput({
        candidates: [
          {
            target: 'wiki',
            kind: 'entity',
            content: '某跨境银行敞口未上升',
            evidence_uris: ['ev://ev_2'],
            max_source_as_of: '2024-08-02',
          },
        ],
      }) as never,
    );
    expect(res.submitted).toBe(1);
    expect(res.conflicts).toBe(1);
    // 冲突并列保留：两条都在收件箱。
    expect(inbox.list()).toHaveLength(2);
  });
});
