import { describe, expect, it } from 'vitest';
import {
  chooseUiTemplate,
  scoreRelevance,
  shouldEscalateToHuman,
  shouldStopExploring,
} from './control-points.js';
import type { DecisionPort } from './decision-port.js';

function port(answers: Record<string, unknown>): DecisionPort {
  return {
    model: 'fake',
    decide: async () => ({ answers: answers as never, model: 'fake', cached: false, latencyMs: 1 }),
  };
}

describe('JEV control points', () => {
  it('stop: hard max-steps stop is deterministic and consumes no JEV', async () => {
    const d = await shouldStopExploring(undefined, { question: 'q', evidenceSummary: '', step: 8, maxSteps: 8 });
    expect(d.value).toBe(true);
    expect(d.decided).toBe(true);
  });

  it('stop: without a port it conservatively continues', async () => {
    const d = await shouldStopExploring(undefined, { question: 'q', evidenceSummary: '', step: 1, maxSteps: 8 });
    expect(d.value).toBe(false);
    expect(d.decided).toBe(false);
  });

  it('stop: honours a confident boolean answer', async () => {
    const d = await shouldStopExploring(port({ stop: { type: 'boolean', probability: 0.9 } }), {
      question: 'q',
      evidenceSummary: 'e',
      step: 2,
      maxSteps: 8,
    });
    expect(d.value).toBe(true);
    expect(d.decided).toBe(true);
  });

  it('hitl: L1/L2 always escalate and JEV cannot downgrade', async () => {
    // 即便 port 给出 false，也必须升级。
    const d = await shouldEscalateToHuman(port({ escalate: { type: 'boolean', probability: 0.05 } }), {
      action: 'write',
      riskLevel: 'L2',
      uncertainty: 'x',
    });
    expect(d.value).toBe(true);
    expect(d.decided).toBe(true);
  });

  it('hitl: L0 can be escalated by the decision layer', async () => {
    const d = await shouldEscalateToHuman(port({ escalate: { type: 'boolean', probability: 0.8 } }), {
      action: 'navigate',
      riskLevel: 'L0',
      uncertainty: 'x',
    });
    expect(d.value).toBe(true);
  });

  it('relevance: defaults to 1 (no filtering) without a port', async () => {
    const d = await scoreRelevance(undefined, { query: 'q', text: 't' });
    expect(d.value).toBe(1);
    expect(d.decided).toBe(false);
  });

  it('relevance: clamps the decision-layer score to [0,1]', async () => {
    const d = await scoreRelevance(port({ relevance: { type: 'score', score: 1.7 } }), { query: 'q', text: 't' });
    expect(d.value).toBe(1);
  });

  it('ui template: heuristic fallback picks table for comparison intents', async () => {
    const d = await chooseUiTemplate(undefined, { intent: '对比两组风险', payloadShape: '' });
    expect(d.value).toBe('comparison_table');
    expect(d.decided).toBe(false);
  });

  it('ui template: confident JEV choice is used, low confidence falls back to heuristic', async () => {
    const confident = await chooseUiTemplate(
      port({ template: { type: 'choice', choice: 'timeline', probabilities: { timeline: 0.9 } } }),
      { intent: 'x', payloadShape: '' },
    );
    expect(confident.value).toBe('timeline');

    const low = await chooseUiTemplate(
      port({ template: { type: 'choice', choice: 'timeline', probabilities: { timeline: 0.2 } } }),
      { intent: '证据', payloadShape: '' },
    );
    expect(low.value).toBe('evidence_card');
    expect(low.decided).toBe(false);
  });
});
