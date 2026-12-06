import os from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  buildPaperGraph,
  createInitialPaperState,
  type PaperGraphHost,
  type PaperRunState,
} from './paper-graph.js';
import type { RunInvestigationInput } from './orchestrator.js';
import type { DecisionCard } from '@cbr-maw/contracts';

const FACTORS = {
  evidenceCoverage: 0.5,
  semanticPass: 0.5,
  conflictClear: 1,
  subjectAgreement: 1,
  dataCoverage: 1,
  judgeAvailable: 1,
};

function card(runId: string): DecisionCard {
  return {
    run_id: runId,
    as_of: '2024-08-05',
    mode: 'collaborative',
    risk_level: 'medium',
    confidence: 0.5,
    confidence_breakdown: { factors: FACTORS, weights: FACTORS, limiting: [] },
    coverage: null,
    quantitative_verified: true,
    lead_time_days: 5,
    headline: 'h',
    cfsi_value: 62,
    cfsi_percentile: 0.62,
    horizon_probs: { h5: 0.1, h10: 0.2, h20: 0.3 },
    transmission_chain: [],
    drivers: [],
    modality_contrib: {},
    role_cards: [],
    evidence: [],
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
    hitl_status: 'none',
    harness_fingerprint: null,
    limitations: [],
    total_tokens: 0,
    total_latency_ms: 0,
    created_at: '2024-08-05T00:00:00Z',
  };
}

/** 记录阶段调用顺序并逐节点累加状态的假宿主。 */
function recordingHost(): { host: PaperGraphHost; order: string[]; states: PaperRunState[] } {
  const order: string[] = [];
  const states: PaperRunState[] = [];
  const node = (name: string) => async (state: PaperRunState): Promise<PaperRunState> => {
    order.push(name);
    const next: PaperRunState = { ...state, limitations: [...state.limitations, `${name}:ok`] };
    states.push(next);
    return next;
  };
  const host: PaperGraphHost = {
    dataHome: os.tmpdir(),
    stageMi: node('mi'),
    stageMemory: node('memory'),
    stageR0Role: async (_state, role) => {
      order.push(`r0:${role}`);
      return { limitations: [`r0:${role}:ok`] };
    },
    stageR1: node('r1'),
    stageR2: node('r2'),
    stageR3: node('r3'),
    stageR4: node('r4'),
    stageRegulatoryFeedback: async (s) => s,
    stageR5: async (state) => {
      order.push('r5');
      const next = { ...state, limitations: [...state.limitations, 'r5:ok'], card: card(state.runId) };
      states.push(next);
      return next;
    },
    stageMemoryWriteback: async (s) => s,
  };
  return { host, order, states };
}

const input: RunInvestigationInput = {
  asOf: '2024-08-05',
  flags: {
    mode: 'collaborative',
    enable_mi_memory: true,
    enable_llr_reflection: true,
    enable_hlr_reflection: true,
    weak_evidence: false,
    lock_models: true,
  },
};

describe('paper graph (R0–R5 StateGraph)', () => {
  it('creates a fully-populated initial state with a fresh run id', () => {
    const a = createInitialPaperState(input);
    const b = createInitialPaperState(input);
    expect(a.runId).toMatch(/^run_/);
    expect(a.runId).not.toBe(b.runId);
    expect(a.horizonProbs).toEqual({ h5: null, h10: null, h20: null });
    expect(a.evidencePool.size).toBe(0);
    expect(a.card).toBeNull();
  });

  it('executes the R0–R5 topology in order and threads state between nodes', async () => {
    const { host, order } = recordingHost();
    const graph = buildPaperGraph(host);
    const final = await graph.invoke(createInitialPaperState(input));

    expect(order.slice(0, 2)).toEqual(['mi', 'memory']);
    expect(order.slice(2, 5).sort()).toEqual(['r0:institution', 'r0:investor', 'r0:regulator']);
    expect(order.slice(5)).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
    expect(final.card?.run_id).toBe(final.runId);
    expect(final.limitations).toHaveLength(10);
  });

  it('surfaces a missing card instead of returning undefined', async () => {
    const host: PaperGraphHost = {
      dataHome: os.tmpdir(),
      stageMi: async (s) => s,
      stageMemory: async (s) => s,
      stageR0Role: async () => ({}),
      stageR1: async (s) => s,
      stageR2: async (s) => s,
      stageR3: async (s) => s,
      stageR4: async (s) => s,
      stageRegulatoryFeedback: async (s) => s,
      stageR5: async (s) => s,
      stageMemoryWriteback: async (s) => s,
    };
    const graph = buildPaperGraph(host);
    const final = await graph.invoke(createInitialPaperState(input));
    expect(final.card).toBeNull();
  });
});
