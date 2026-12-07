import { describe, expect, it } from 'vitest';
import { applyRelevanceFilter, buildEvidenceSummary, type ExploreAgentDeps } from './explore-agent.js';
import { shouldStopExploring } from '../llm/control-points.js';
import type { VerbResult } from '../aci/verbs.js';
import type { DecisionPort } from '../llm/decision-port.js';

function port(score: number): DecisionPort {
  return {
    model: 'fake',
    decide: async () => ({
      answers: { relevance: { type: 'score', score } } as never,
      model: 'fake',
      cached: false,
      latencyMs: 1,
    }),
  };
}

function deps(score: number | null, threshold = 0.5): ExploreAgentDeps {
  return {
    decisionPort: score === null ? undefined : port(score),
    relevanceThreshold: threshold,
  } as ExploreAgentDeps;
}

describe('explore agent control points', () => {
  it('compresses step tool outputs into a bounded evidence summary', () => {
    const steps = [
      { toolResults: [{ output: { ok: true, summary: 'a' } }] },
      { toolResults: [{ output: 'plain text' }, { output: null }] },
    ];
    const summary = buildEvidenceSummary(steps);
    expect(summary).toContain('a');
    expect(summary).toContain('plain text');
  });

  it('reports an empty summary instead of an empty string', () => {
    expect(buildEvidenceSummary([])).toBe('暂无工具证据。');
    expect(buildEvidenceSummary([{ toolResults: [] }])).toBe('暂无工具证据。');
  });

  it('keeps the envelope when the fetch already failed', async () => {
    const res: VerbResult = { payload: { ok: false, kind: 'E_NOT_FOUND', reason: 'r' } };
    const out = (await applyRelevanceFilter(deps(0.1), 'q', res)) as { ok: boolean };
    expect(out.ok).toBe(false);
  });

  it('keeps the envelope when there is no extractable body text', async () => {
    const res: VerbResult = { payload: { ok: true, handle: 'web://snap/1', summary: 'no body' } };
    const out = (await applyRelevanceFilter(deps(0.1), 'q', res)) as { ok: boolean; summary?: string };
    expect(out.ok).toBe(true);
    expect(out.summary).toBe('no body');
  });

  it('filters out low-relevance fetched bodies and marks them filtered', async () => {
    const res: VerbResult = {
      payload: { ok: true, handle: 'web://snap/1', as_of: '2024-01-01', content: '无关的海量正文' },
    };
    const out = (await applyRelevanceFilter(deps(0.2), '跨境金融压力', res)) as {
      ok: boolean;
      filtered?: boolean;
      handle?: string;
      summary?: string;
    };
    expect(out.ok).toBe(true);
    expect(out.filtered).toBe(true);
    expect(out.handle).toBe('web://snap/1');
    expect(out.summary).toContain('已过滤');
  });

  it('keeps high-relevance fetched bodies untouched', async () => {
    const payload = { ok: true, handle: 'web://snap/2', as_of: '2024-01-01', content: '高度相关的正文' };
    const out = (await applyRelevanceFilter(deps(0.9), 'q', { payload })) as typeof payload;
    expect(out).toEqual(payload);
  });

  it('does not filter when no decision layer is configured', async () => {
    const payload = { ok: true, handle: 'web://snap/3', content: '任意正文' };
    const out = (await applyRelevanceFilter(deps(null), 'q', { payload })) as typeof payload;
    expect(out).toEqual(payload);
  });

  it('continues exploring when shouldStopExploring probability is below threshold (0.55 < 0.6)', async () => {
    const stopPort: DecisionPort = {
      model: 'fake',
      decide: async () => ({
        answers: { stop: { type: 'boolean', probability: 0.55 } } as never,
        model: 'fake',
        cached: false,
        latencyMs: 1,
      }),
    };
    const res = await shouldStopExploring(stopPort, {
      question: 'q',
      evidenceSummary: 'e',
      step: 2,
      maxSteps: 8,
    });
    expect(res.decided).toBe(false);
    expect(res.value).toBe(false);
  });
});
