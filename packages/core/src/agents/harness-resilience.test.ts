import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DecisionCard, RoleRiskCard, TopologyPatchEvent } from '@cbr-maw/contracts';
import { describe, expect, it } from 'vitest';
import { JsonlCheckpointSaver } from '../harness/jsonl-checkpointer.js';
import type { PaperGraphHost } from './paper-graph.js';
import { runPaperGraphInteractive } from './paper-graph.js';
import { branchCheckpointFile, consumeSteeringDirectives, pushSteeringDirective } from './steering-store.js';

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-resilience-'));
}

function makeCard(runId: string): DecisionCard {
  const factors = {
    evidenceCoverage: 0.5,
    semanticPass: 0.5,
    conflictClear: 1,
    subjectAgreement: 1,
    dataCoverage: 1,
    judgeAvailable: 1,
  };
  return {
    run_id: runId,
    as_of: '2024-08-05',
    mode: 'collaborative',
    risk_level: 'medium',
    confidence: 0.5,
    confidence_breakdown: { factors, weights: factors, limiting: [] },
    quantitative_verified: true,
    lead_time_days: 5,
    transmission_chain: [],
    headline: '韧性测试决策卡',
    cfsi_value: 55,
    cfsi_percentile: 0.55,
    horizon_probs: { h5: 0.1, h10: 0.2, h20: 0.3 },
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
    coverage: null,
    hitl_required: false,
    hitl_reasons: [],
    hitl_status: 'none',
    harness_fingerprint: null,
    limitations: [],
    total_tokens: 0,
    total_latency_ms: 1,
    created_at: new Date().toISOString(),
  };
}

function fakeRoleCard(role: 'regulator' | 'institution' | 'investor'): RoleRiskCard {
  return {
    role,
    display_name: role,
    horizon_days: 10,
    risk_level: 'medium',
    recommended_action: role === 'regulator' ? 'Watch' : role === 'institution' ? 'Hedge' : 'Hold',
    action_label_zh: '观察',
    action_rationale: 'ok',
    headline: 'ok',
    claims: [],
    draft_claims_total: 0,
    draft_claims_rejected: 0,
    tool_calls_count: 1,
    tokens_used: 10,
    latency_ms: 1,
    degraded: false,
  };
}

describe('harness resilience, interrupt/resume, steering & ablation', () => {
  it('suspends on single role failure and retries ONLY the failed role on resume', async () => {
    const dir = tmpDir();
    const calls: string[] = [];
    let failInstitution = true;

    const host: PaperGraphHost = {
      dataHome: dir,
      stageMi: async (s) => s,
      stageMemory: async (s) => s,
      stageR0Role: async (_s, role) => {
        calls.push(role);
        if (role === 'institution' && failInstitution) {
          return { failedRoles: [{ role: 'institution', error: '429 rate limit' }] };
        }
        return { roleCards: [fakeRoleCard(role)] };
      },
      stageR1: async (s) => s,
      stageR2: async (s) => s,
      stageR3: async (s) => s,
      stageR4: async (s) => s,
      stageRegulatoryFeedback: async (s) => s,
      stageR5: async (s) => ({ ...s, card: makeCard(s.runId) }),
      stageMemoryWriteback: async (s) => s,
    };

    const saver = new JsonlCheckpointSaver({ dir });
    const first = await runPaperGraphInteractive(
      host,
      { asOf: '2024-08-05', flags: { mode: 'collaborative', hitl_policy: 'on_conflict_or_error' } },
      { checkpointer: saver, threadId: 'thr-retry-1' },
    );
    expect(first.status).toBe('interrupted');
    if (first.status !== 'interrupted') throw new Error('expected interrupt');
    expect(first.interrupt.kind).toBe('node_failure');
    expect(calls.sort()).toEqual(['institution', 'investor', 'regulator']);

    calls.length = 0;
    failInstitution = false;
    const resumed = await runPaperGraphInteractive(
      host,
      { asOf: '2024-08-05', flags: { mode: 'collaborative', hitl_policy: 'on_conflict_or_error' } },
      {
        checkpointer: new JsonlCheckpointSaver({ dir }),
        threadId: 'thr-retry-1',
        resumeCommand: { thread_id: 'thr-retry-1', action: 'retry_node' },
      },
    );
    expect(resumed.status).toBe('completed');
    // 已成功的 regulator 与 investor 不再重复执行，仅重跑 institution
    expect(calls).toEqual(['institution']);
  });

  it('skips disabled ablation modules and emits skipped topology nodes', async () => {
    const dir = tmpDir();
    const patches: TopologyPatchEvent[] = [];
    const visited: string[] = [];

    const host: PaperGraphHost = {
      dataHome: dir,
      stageMi: async (s) => {
        visited.push('mi');
        return s;
      },
      stageMemory: async (s) => {
        visited.push('memory');
        return s;
      },
      stageR0Role: async (_s, role) => ({ roleCards: [fakeRoleCard(role)] }),
      stageR1: async (s) => {
        visited.push('r1');
        return s;
      },
      stageR2: async (s) => {
        visited.push('r2');
        return s;
      },
      stageR3: async (s) => {
        visited.push('r3');
        return s;
      },
      stageR4: async (s) => {
        visited.push('r4');
        return s;
      },
      stageRegulatoryFeedback: async (s) => s,
      stageR5: async (s) => {
        visited.push('r5');
        return { ...s, card: makeCard(s.runId) };
      },
      stageMemoryWriteback: async (s) => s,
    };

    const res = await runPaperGraphInteractive(host, {
      asOf: '2024-08-05',
      onTopology: (p) => patches.push(p),
      flags: {
        mode: 'collaborative',
        enable_mi_memory: false,
        enable_cross_validation: false,
        enable_conflict_resolution: false,
        hitl_policy: 'off',
      },
    });
    expect(res.status).toBe('completed');
    expect(visited).toEqual(['mi', 'r1', 'r5']);
    const skippedIds = patches.flatMap((p) => p.upsert_nodes).filter((n) => n.status === 'skipped').map((n) => n.id);
    expect(skippedIds).toEqual(expect.arrayContaining(['MEMORY', 'R2', 'R3', 'R4']));
  });

  it('consumes steering directives by role and branches checkpoint files', () => {
    pushSteeringDirective({
      run_id: 'run_1',
      thread_id: 'thr_1',
      target_role: 'regulator',
      instruction: '重点核查离岸美元债违约传导',
      created_at: new Date().toISOString(),
    });
    expect(consumeSteeringDirectives('thr_1', { role: 'investor' })).toHaveLength(0);
    const hit = consumeSteeringDirectives('thr_1', { role: 'regulator' });
    expect(hit).toHaveLength(1);
    expect(hit[0].instruction).toContain('离岸美元债');

    const dir = tmpDir();
    fs.writeFileSync(
      path.join(dir, 'thr_src.jsonl'),
      `${JSON.stringify({ kind: 'checkpoint', thread_id: 'thr_src', checkpoint_id: 'cp1', data: ['', '', null] })}\n`,
      'utf8',
    );
    const ok = branchCheckpointFile({
      checkpointDir: dir,
      sourceThreadId: 'thr_src',
      targetThreadId: 'thr_dst',
      upToCheckpointId: 'cp1',
    });
    expect(ok).toBe(true);
    expect(fs.existsSync(path.join(dir, 'thr_dst.jsonl'))).toBe(true);
  });
});
