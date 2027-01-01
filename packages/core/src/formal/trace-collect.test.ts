/**
 * 真实实现 trace 收集（仅当设置 CBR_FORMAL_TRACE_OUT 时写盘）。
 * 由 `pnpm formal:trace` 调用；随后 trace_validate.mjs 用 Quint 逐条对账。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DecisionCard, RoleRiskCard } from '@cbr-maw/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { type PaperGraphHost, runPaperGraphInteractive } from '../agents/paper-graph.js';
import { JsonlCheckpointSaver } from '../harness/jsonl-checkpointer.js';
import { emitFormalTrace, type FormalTraceEvent, setFormalTraceSink } from './trace.js';

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-trace-'));
}

const UNRESOLVED_CONFLICT = {
  conflict_id: 'c1',
  kind: 'fact' as const,
  topic: '主体风险等级',
  roles_involved: ['regulator' as const, 'institution' as const],
  positions: { regulator: 'high', institution: 'medium' },
  resolved: false,
  resolved_by: 'unresolved' as const,
  resolution_note: '',
};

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
    headline: 'trace 卡',
    cfsi_value: 50,
    cfsi_percentile: 0.5,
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
    recommended_action: 'Watch',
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

function host(dir: string, opts: { conflict?: boolean; failRole?: string } = {}): PaperGraphHost {
  let failedOnce = false;
  return {
    dataHome: dir,
    stageMi: async (s) => s,
    stageMemory: async (s) => s,
    stageR0Role: async (_s, role) => {
      if (opts.failRole === role && !failedOnce) {
        failedOnce = true;
        return { failedRoles: [{ role, error: '429' }] };
      }
      return { roleCards: [fakeRoleCard(role)] };
    },
    stageR1: async (s) => s,
    stageR2: async (s) => s,
    stageR3: async (s) => (opts.conflict ? { ...s, conflicts: [UNRESOLVED_CONFLICT] } : s),
    stageR4: async (s) => s,
    stageRegulatoryFeedback: async (s) => s,
    stageR5: async (s) => ({ ...s, card: makeCard(s.runId) }),
    stageMemoryWriteback: async (s) => s,
  };
}

const events: FormalTraceEvent[] = [];

function startCollect(): void {
  events.length = 0;
  setFormalTraceSink((ev) => events.push(ev));
}

function stopCollect(name: string): FormalTraceEvent[] {
  setFormalTraceSink(null);
  const outDir = process.env.CBR_FORMAL_TRACE_OUT;
  if (outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(
      path.join(outDir, `paper_${name}.jsonl`),
      `${events.map((e) => JSON.stringify(e)).join('\n')}\n`,
      'utf8',
    );
  }
  return [...events];
}

describe('paper graph trace 收集', () => {
  afterEach(() => setFormalTraceSink(null));

  it('request_recheck → adopt 轨迹可被规范逐步接受', async () => {
    const dir = tmpDir();
    startCollect();
    const flags = { mode: 'collaborative' as const, hitl_policy: 'on_conflict_or_error' as const };
    const h = host(dir, { conflict: true });
    const first = await runPaperGraphInteractive(
      h,
      { asOf: '2024-08-05', flags },
      { checkpointer: new JsonlCheckpointSaver({ dir }), threadId: 'thr-trace-recheck' },
    );
    expect(first.status).toBe('interrupted');
    const second = await runPaperGraphInteractive(
      h,
      { asOf: '2024-08-05', flags },
      {
        checkpointer: new JsonlCheckpointSaver({ dir }),
        threadId: 'thr-trace-recheck',
        resumeCommand: { thread_id: 'thr-trace-recheck', action: 'request_recheck', target_role: 'regulator' },
      },
    );
    expect(second.status).toBe('interrupted');
    const third = await runPaperGraphInteractive(
      h,
      { asOf: '2024-08-05', flags },
      {
        checkpointer: new JsonlCheckpointSaver({ dir }),
        threadId: 'thr-trace-recheck',
        resumeCommand: { thread_id: 'thr-trace-recheck', action: 'adopt_claim', adopted_claim_id: 'c1' },
      },
    );
    expect(third.status).toBe('completed');
    const collected = stopCollect('recheck');
    expect(collected[0]).toEqual({ kind: 'init', arg: 'on_conflict_or_error' });
    expect(collected.some((e) => e.kind === 'hitl_gate_recheck' && e.arg === 'regulator')).toBe(true);
    expect(collected.at(-1)?.kind).toBe('memory_writeback');
  });

  it('retry_node 恢复轨迹可被规范逐步接受', async () => {
    const dir = tmpDir();
    startCollect();
    const flags = { mode: 'collaborative' as const, hitl_policy: 'on_conflict_or_error' as const };
    const h = host(dir, { failRole: 'institution' });
    const first = await runPaperGraphInteractive(
      h,
      { asOf: '2024-08-05', flags },
      { checkpointer: new JsonlCheckpointSaver({ dir }), threadId: 'thr-trace-retry' },
    );
    expect(first.status).toBe('interrupted');
    const second = await runPaperGraphInteractive(
      h,
      { asOf: '2024-08-05', flags },
      {
        checkpointer: new JsonlCheckpointSaver({ dir }),
        threadId: 'thr-trace-retry',
        resumeCommand: { thread_id: 'thr-trace-retry', action: 'retry_node' },
      },
    );
    expect(second.status).toBe('completed');
    const collected = stopCollect('retry');
    expect(collected.some((e) => e.kind === 'role_fail' && e.arg === 'institution')).toBe(true);
    expect(collected.some((e) => e.kind === 'r0_gate_retry')).toBe(true);
    expect(collected.at(-1)?.kind).toBe('memory_writeback');
  });

  it('无人工闸门时 hitl_gate_pass 轨迹可被规范接受', async () => {
    const dir = tmpDir();
    startCollect();
    const res = await runPaperGraphInteractive(
      host(dir),
      { asOf: '2024-08-05', flags: { mode: 'collaborative', hitl_policy: 'off' } },
      { checkpointer: new JsonlCheckpointSaver({ dir }), threadId: 'thr-trace-off' },
    );
    expect(res.status).toBe('completed');
    const collected = stopCollect('off');
    expect(collected.some((e) => e.kind === 'hitl_gate_pass')).toBe(true);
    expect(collected.at(-1)?.kind).toBe('memory_writeback');
  });
});

// 供后续扩展：确认插桩无 sink 时是纯 no-op。
describe('trace sink 默认关闭', () => {
  it('未注册 sink 时 emit 不抛错', () => {
    setFormalTraceSink(null);
    expect(() => emitFormalTrace('init', 'off')).not.toThrow();
  });
});
