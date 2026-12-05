import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DecisionCard } from '@cbr-maw/contracts';
import { ProposalInbox } from '../collab/inbox.js';
import {
  acceptGepaProposals,
  createGepaOptimizer,
  gepaMetric,
  submitGepaProposals,
  type GepaEngine,
  type GepaProposal,
} from './gepa.js';

const FACTORS = {
  evidenceCoverage: 0.5,
  semanticPass: 0.5,
  conflictClear: 1,
  subjectAgreement: 1,
  dataCoverage: 1,
  judgeAvailable: 1,
};

function card(overrides: Partial<DecisionCard> = {}): DecisionCard {
  return {
    run_id: `run_${Math.random().toString(36).slice(2, 10)}`,
    as_of: '2024-08-05',
    mode: 'collaborative',
    risk_level: 'medium',
    confidence: 0.8,
    confidence_breakdown: { factors: FACTORS, weights: FACTORS, limiting: [] },
    coverage: null,
    quantitative_verified: true,
    lead_time_days: 5,
    headline: 'h',
    cfsi_value: 62,
    cfsi_percentile: 0.62,
    horizon_probs: { h5: 0.2, h10: 0.2, h20: 0.2 },
    transmission_chain: [],
    drivers: [],
    modality_contrib: {},
    role_cards: [],
    evidence: [
      {
        evidence_id: 'ev_1',
        kind: 'tool',
        tool: 'risk_measure',
        value: 42,
        unit: 'score',
        as_of: '2024-08-05',
        title: 't',
      },
      {
        evidence_id: 'ev_2',
        kind: 'tool',
        tool: 'risk_measure',
        value: 43,
        unit: 'score',
        as_of: '2024-08-05',
        title: 't2',
      },
    ],
    conflicts: [],
    semantic_checks: [],
    verification: {
      passed: true,
      citation_ok: true,
      pit_leakage_count: 0,
      numeric_consistency_ok: true,
      permission_violations: 0,
      unresolved_conflicts: 0,
      budget_truncated: false,
    },
    loss: {
      per_subject_action_loss: {},
      weighted_action_loss: 1,
      unresolved_conflict_penalty: 0,
      jev_refuted_ratio: 0,
      coordination_cost: 0,
      cost_adjusted_objective: 0,
      legacy_signal_loss: 0,
    },
    hitl_required: false,
    hitl_reasons: [],
    hitl_status: 'none',
    harness_fingerprint: null,
    limitations: [],
    total_tokens: 0,
    total_latency_ms: 0,
    created_at: '2024-08-05T00:00:00Z',
    ...overrides,
  };
}

function proposal(overrides: Partial<GepaProposal> = {}): GepaProposal {
  return {
    id: 'gepa_1',
    target: 'prompt',
    component_id: 'r0_regulator',
    before: '原片段 {{as_of}}',
    after: '改进片段 {{as_of}}',
    rationale: '测试夹具',
    score: 0.9,
    created_at: '2024-08-05T00:00:00Z',
    signature: 'sig',
    ...overrides,
  };
}

describe('gepa metric (deterministic)', () => {
  const input = { component: '请基于 {{as_of}} 研判', feedback: 'missing evidence binding' };

  it('rejects an empty fragment', () => {
    expect(gepaMetric(input, {})).toBe(0);
    expect(gepaMetric(input, { improved_fragment: '   ' })).toBe(0);
  });

  it('penalizes literal numbers without an evidence ref', () => {
    const clean = gepaMetric(input, { improved_fragment: '请基于 {{as_of}} 研判证据' });
    const numeric = gepaMetric(input, { improved_fragment: '请基于 {{as_of}} 输出 42 分' });
    expect(numeric).toBeLessThan(clean);
  });

  it('penalizes dropping the required placeholder', () => {
    const keep = gepaMetric(input, { improved_fragment: '基于 {{as_of}} 的证据研判' });
    const drop = gepaMetric(input, { improved_fragment: '基于证据研判' });
    expect(drop).toBeLessThan(keep);
  });

  it('rewards coverage of the failure feedback', () => {
    const aligned = gepaMetric(input, { improved_fragment: '{{as_of}} 需补齐 evidence binding' });
    const unrelated = gepaMetric(input, { improved_fragment: '{{as_of}} 随便写点什么' });
    expect(aligned).toBeGreaterThan(unrelated);
  });
});

describe('gepa optimizer (engine seam)', () => {
  it('turns engine best rows into proposals with before/after and signature', async () => {
    const engine: GepaEngine = {
      optimize: async (i) => {
        expect(i.metric).toBe(gepaMetric);
        return {
          best: [
            {
              component_id: 'r0_regulator',
              improved_fragment: '改进片段 {{as_of}}',
              rationale: 'r',
              score: 0.9,
            },
          ],
          serialized: '[{"component_id":"r0_regulator"}]',
        };
      },
    };
    const optimizer = await createGepaOptimizer({ engine });
    const out = await optimizer.propose({
      components: [{ id: 'r0_regulator', text: '原片段 {{as_of}}' }],
      feedback: [{ trajectory_key: 'k', feedback: 'f', score: 0.5 }],
    });

    expect(out.proposals).toHaveLength(1);
    expect(out.proposals[0]?.before).toBe('原片段 {{as_of}}');
    expect(out.proposals[0]?.after).toBe('改进片段 {{as_of}}');
    expect(out.proposals[0]?.signature).toContain('improved_fragment');
    expect(out.serialized).toContain('component_id');
  });
});

describe('gepa acceptance (hard gates + soft metrics)', () => {
  it('accepts when candidate hard gates pass and soft metrics do not regress', () => {
    const baseline = [card()];
    const candidate = [card({ confidence: 0.9, evidence: [...card().evidence] })];
    const report = acceptGepaProposals({
      proposals: [proposal()],
      baselineCards: baseline,
      candidateCards: candidate,
    });
    expect(report.passed).toBe(true);
    expect(report.accepted).toHaveLength(1);
    expect(report.rejected).toHaveLength(0);
    expect(report.soft.every((s) => s.passed)).toBe(true);
  });

  it('rejects the whole batch when a candidate hard gate fails', () => {
    const candidate = [card({ verification: { ...card().verification, pit_leakage_count: 1 } })];
    const report = acceptGepaProposals({
      proposals: [proposal()],
      baselineCards: [card()],
      candidateCards: candidate,
    });
    expect(report.passed).toBe(false);
    expect(report.accepted).toHaveLength(0);
    expect(report.rejected[0]?.reason).toContain('pit_leakage');
  });

  it('rejects when a soft metric regresses beyond tolerance', () => {
    const report = acceptGepaProposals({
      proposals: [proposal()],
      baselineCards: [card({ confidence: 0.9 })],
      candidateCards: [card({ confidence: 0.3 })],
      softTolerance: 0.05,
    });
    expect(report.passed).toBe(false);
    expect(report.soft.find((s) => s.metric === 'mean_confidence')?.passed).toBe(false);
  });
});

describe('gepa submission to the proposal inbox', () => {
  it('submits accepted proposals as candidate patches awaiting human approval', () => {
    const dataHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-gepa-inbox-'));
    const inbox = new ProposalInbox({ dataHome });

    const results = submitGepaProposals(inbox, [proposal()], {
      as_of: '2024-08-05',
      pit_strict: false,
      max_source_as_of: '2024-08-01',
      evidence_uris: ['ev://ev_1'],
      provenance: { session_id: 's', role: 'r', agent_id: 'a', proposed_at: '2024-08-05T00:00:00Z' },
    });

    expect(results).toHaveLength(1);
    expect(results[0]?.ok).toBe(true);
    const stored = inbox.list({ status: 'candidate' });
    expect(stored).toHaveLength(1);
    expect(stored[0]?.kind).toBe('gepa_patch');
    expect(stored[0]?.target).toBe('prompt');
  });
});