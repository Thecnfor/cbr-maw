import { describe, expect, it } from 'vitest';
import type { DecisionCard } from '@cbr-maw/contracts';
import { evaluateCards } from './gates.js';

function card(over: Partial<DecisionCard> = {}): DecisionCard {
  return {
    run_id: 'run_ok',
    as_of: '2024-08-05',
    mode: 'collaborative',
    risk_level: 'medium',
    confidence: 0.6,
    quantitative_verified: true,
    lead_time_days: 5,
    headline: 'h',
    cfsi_value: 1,
    cfsi_percentile: 0.5,
    horizon_probs: { h5: null, h10: null, h20: null },
    transmission_chain: [],
    role_cards: [
      {
        role: 'regulator',
        display_name: '监管',
        horizon_days: 10,
        risk_level: 'medium',
        recommended_action: 'Watch',
        action_label_zh: '观察',
        action_rationale: '',
        headline: '',
        claims: [
          {
            claim_id: 'c1',
            role: 'regulator',
            claim_type: 'numeric',
            subject: 'CFSI',
            text: 'CFSI 上升',
            value: 1.2,
            evidence_ids: ['ev_t1'],
            confidence: 0.9,
            status: 'verified',
          },
        ],
        draft_claims_total: 1,
        draft_claims_rejected: 0,
        tool_calls_count: 1,
        tokens_used: 0,
        latency_ms: 0,
        degraded: false,
      },
    ],
    evidence: [{ evidence_id: 'ev_t1', kind: 'tool', tool: 'risk_measure', as_of: '2024-08-05', value: 1.2 }],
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
      weighted_action_loss: 0,
      unresolved_conflict_penalty: 0,
      jev_refuted_ratio: 0,
      coordination_cost: 0,
      cost_adjusted_objective: 0,
      legacy_signal_loss: 0,
    },
    hitl_required: false,
    hitl_reasons: [],
    limitations: [],
    total_tokens: 0,
    total_latency_ms: 0,
    created_at: '2024-08-05T00:00:00Z',
    drivers: [],
    modality_contrib: {},
    confidence_breakdown: null,
    coverage: null,
    ...over,
  } as DecisionCard;
}

describe('evaluation hard gates', () => {
  it('passes a well-formed card', () => {
    const rep = evaluateCards([card()]);
    expect(rep.passed).toBe(true);
    expect(rep.failed).toEqual([]);
    expect(rep.gates).toHaveLength(4);
  });

  it('fails when a numeric claim lacks tool evidence', () => {
    const bad = card({
      evidence: [{ evidence_id: 'ev_kb', kind: 'kb', as_of: '2024-08-05', title: 'doc' }],
    });
    // claim 引用了 ev_t1，但证据池里没有该工具证据 → 既触发自产数值又触发未绑定。
    const rep = evaluateCards([bad]);
    expect(rep.passed).toBe(false);
    expect(rep.failed).toContain('llm_literal_numbers');
    expect(rep.failed).toContain('claim_evidence_binding');
  });

  it('fails on PIT leakage and permission violations', () => {
    const bad = card({
      verification: {
        passed: false,
        citation_ok: true,
        pit_leakage_count: 2,
        numeric_consistency_ok: true,
        permission_violations: 1,
        unresolved_conflicts: 0,
        budget_truncated: false,
      },
    });
    const rep = evaluateCards([bad]);
    expect(rep.failed).toContain('pit_leakage');
    expect(rep.failed).toContain('permission_violations');
  });

  it('reports per-gate violation counts and samples', () => {
    const rep = evaluateCards([card({ verification: { ...card().verification, pit_leakage_count: 3 } })]);
    const pit = rep.gates.find((g) => g.id === 'pit_leakage');
    expect(pit?.violations).toBe(1);
    expect(pit?.samples[0]).toContain('run_ok');
  });
});
