import { describe, expect, it, vi } from 'vitest';
import { recordReflectionMemory } from './reflection-memory.js';

describe('recordReflectionMemory', () => {
  it('skips when both LLR and HLR summaries are empty', async () => {
    const request = vi.fn();
    const res = await recordReflectionMemory({ request } as never, {
      sessionId: 's1',
      runId: 'r1',
      role: 'regulator',
      asOf: '2026-12-07',
      pitStrict: false,
    });
    expect(res).toEqual({ memoryWritten: false, wikiWritten: false, skippedReason: 'empty_reflection' });
    expect(request).not.toHaveBeenCalled();
  });

  it('upserts both memory and wiki node with max_source_as_of', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true });
    const res = await recordReflectionMemory({ request } as never, {
      sessionId: 's1',
      runId: 'r1',
      role: 'regulator',
      asOf: '2026-12-07T00:00:00Z',
      pitStrict: false,
      llrSummary: '短端流动性收紧',
      hlrSummary: '需提前关注跨境资金撤离信号',
      evidenceUris: ['ev://ev_1'],
    });
    expect(res).toEqual({ memoryWritten: true, wikiWritten: true });
    expect(request).toHaveBeenCalledWith(
      'memory.upsert',
      expect.objectContaining({ namespace: 'role:regulator' }),
    );
    expect(request).toHaveBeenCalledWith(
      'wiki.upsert',
      expect.objectContaining({
        kind: 'reflection_lesson',
        max_source_as_of: '2026-12-07T00:00:00Z',
      }),
    );
  });
});
