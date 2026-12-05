import { describe, expect, it } from 'vitest';
import type { Claim, RoleRiskCard } from '@cbr-maw/contracts';
import { classifyConflicts, deterministicKind } from './conflict-classifier.js';
import type { DecisionPort } from '../llm/decision-port.js';

function claim(over: Partial<Claim>): Claim {
  return {
    claim_id: 'c1',
    role: 'regulator',
    claim_type: 'text',
    subject: '流动性',
    text: '流动性收紧',
    evidence_ids: ['ev_1'],
    confidence: 0.5,
    status: 'conflicted',
    ...over,
  };
}

function roleCard(role: RoleRiskCard['role'], level: RoleRiskCard['risk_level']): RoleRiskCard {
  return {
    role,
    display_name: role,
    horizon_days: 10,
    risk_level: level,
    recommended_action: 'Watch',
    action_label_zh: '观察',
    action_rationale: '',
    headline: '',
    claims: [],
    draft_claims_total: 0,
    draft_claims_rejected: 0,
    tool_calls_count: 0,
    tokens_used: 0,
    latency_ms: 0,
    degraded: false,
  };
}

describe('conflict classifier', () => {
  it('maps claim type to a deterministic conflict kind', () => {
    expect(deterministicKind({ claim_type: 'directional' })).toBe('directional');
    expect(deterministicKind({ claim_type: 'numeric' })).toBe('fact');
    expect(deterministicKind({ claim_type: 'text' })).toBe('fact');
  });

  it('produces a preference conflict when subject levels differ (no JEV)', async () => {
    const conflicts = await classifyConflicts({
      runId: 'run_x',
      mode: 'collaborative',
      roleCards: [roleCard('regulator', 'high'), roleCard('institution', 'low')],
      allClaims: [],
    });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].kind).toBe('preference');
    expect(conflicts[0].resolved_by).toBe('preserved_preference');
  });

  it('returns no conflicts in single/independent modes', async () => {
    const out = await classifyConflicts({
      runId: 'run_x',
      mode: 'single',
      roleCards: [roleCard('regulator', 'high'), roleCard('institution', 'low')],
      allClaims: [claim({})],
    });
    expect(out).toHaveLength(0);
  });

  it('falls back to deterministic kind when the JEV port refuses', async () => {
    const port: DecisionPort = {
      model: 'fake',
      decide: async () => ({
        answers: { c1: { type: 'refusal' } },
        model: 'fake',
        cached: false,
        latencyMs: 1,
      }),
    };
    const out = await classifyConflicts(
      {
        runId: 'run_x',
        mode: 'collaborative',
        roleCards: [roleCard('regulator', 'medium')],
        allClaims: [claim({ claim_type: 'text' })],
      },
      port,
    );
    expect(out.find((c) => c.conflict_id.includes('c1'))?.kind).toBe('fact');
  });

  it('refines conflict kind with a high-confidence JEV choice', async () => {
    const port: DecisionPort = {
      model: 'fake',
      decide: async () => ({
        answers: {
          c1: { type: 'choice', choice: 'directional', probabilities: { directional: 0.9 } },
        },
        model: 'fake',
        cached: false,
        latencyMs: 1,
      }),
    };
    const out = await classifyConflicts(
      {
        runId: 'run_x',
        mode: 'collaborative',
        roleCards: [roleCard('regulator', 'medium')],
        allClaims: [claim({ claim_type: 'text' })],
      },
      port,
    );
    expect(out.find((c) => c.conflict_id.includes('c1'))?.kind).toBe('directional');
  });
});
