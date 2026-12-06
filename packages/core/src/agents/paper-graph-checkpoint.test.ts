import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DecisionCard, RunEvent } from '@cbr-maw/contracts';
import { describe, expect, it } from 'vitest';
import { JsonlCheckpointSaver } from '../harness/jsonl-checkpointer.js';
import type { RunInvestigationInput } from './orchestrator.js';
import { type PaperGraphHost, type PaperRunState, runPaperGraph } from './paper-graph.js';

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

const STAGE: Record<string, RunEvent['stage']> = {
  mi: 'MI',
  memory: 'MEMORY',
  r0: 'R0',
  r1: 'R1',
  r2: 'R2',
  r3: 'R3',
  r4: 'R4',
  r5: 'R5',
};

/** 记录节点调用并发出过程事件；`failAt` 命中的节点抛错，用于制造中途失败。 */
function hostWithFailure(order: string[], failAt?: string): PaperGraphHost {
  const node = (name: string) => async (state: PaperRunState): Promise<PaperRunState> => {
    order.push(name);
    state.onEvent?.({
      ts: new Date().toISOString(),
      run_id: state.runId,
      stage: STAGE[name],
      kind: 'stage_start',
      message: name,
    });
    if (name === failAt) throw new Error(`${name} failed`);
    return { ...state, limitations: [...state.limitations, `${name}:ok`] };
  };
  return {
    dataHome: os.tmpdir(),
    stageMi: node('mi'),
    stageMemory: node('memory'),
    stageR0Role: async (state, role) => {
      if (role === 'regulator') {
        order.push('r0');
        state.onEvent?.({
          ts: new Date().toISOString(),
          run_id: state.runId,
          stage: 'R0',
          kind: 'stage_start',
          message: 'r0',
        });
      }
      return {};
    },
    stageR1: node('r1'),
    stageR2: node('r2'),
    stageR3: node('r3'),
    stageR4: node('r4'),
    stageRegulatoryFeedback: async (s) => s,
    stageR5: async (state) => {
      order.push('r5');
      state.onEvent?.({
        ts: new Date().toISOString(),
        run_id: state.runId,
        stage: 'R5',
        kind: 'stage_start',
        message: 'r5',
      });
      return { ...state, card: card(state.runId) };
    },
    stageMemoryWriteback: async (s) => s,
  };
}

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-checkpoint-'));
}

describe('paper graph JSONL checkpointer', () => {
  it('persists checkpoints and resumes from the failed stage', async () => {
    const dir = tmpDir();
    const firstOrder: string[] = [];
    const firstEvents: string[] = [];
    await expect(
      runPaperGraph(
        hostWithFailure(firstOrder, 'r3'),
        { ...input, onEvent: (ev) => firstEvents.push(ev.stage) },
        { checkpointer: new JsonlCheckpointSaver({ dir }), threadId: 'paper-t1' },
      ),
    ).rejects.toThrow('r3 failed');
    expect(firstOrder).toEqual(['mi', 'memory', 'r0', 'r1', 'r2', 'r3']);
    expect(fs.existsSync(path.join(dir, 'paper-t1.jsonl'))).toBe(true);

    const resumeOrder: string[] = [];
    const resumeEvents: string[] = [];
    const result = await runPaperGraph(
      hostWithFailure(resumeOrder),
      // 续跑时 onEvent 不在检查点里：必须由运行期重新注入，否则过程事件全丢。
      { ...input, onEvent: (ev) => resumeEvents.push(ev.stage) },
      {
        // 新实例从 JSONL 回放，证明检查点真的落盘而不是内存残留。
        checkpointer: new JsonlCheckpointSaver({ dir }),
        threadId: 'paper-t1',
      },
    );

    expect(resumeOrder).toEqual(['r3', 'r4', 'r5']);
    expect(firstEvents).toEqual(['MI', 'MEMORY', 'R0', 'R1', 'R2', 'R3']);
    expect(resumeEvents).toEqual(['R3', 'R4', 'R5']);
    expect(result.run_id).toBeTruthy();
  });

  it('self-heals a truncated trailing line and supports deleteThread', async () => {
    const dir = tmpDir();
    await runPaperGraph(hostWithFailure([]), input, {
      checkpointer: new JsonlCheckpointSaver({ dir }),
      threadId: 'paper-t2',
    });
    const file = path.join(dir, 'paper-t2.jsonl');
    fs.appendFileSync(file, '{"broken":', 'utf8');

    const saver = new JsonlCheckpointSaver({ dir });
    const tuple = await saver.getTuple({ configurable: { thread_id: 'paper-t2' } });
    expect(tuple).toBeDefined();
    expect(fs.readFileSync(file, 'utf8').endsWith('\n')).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('{"broken"');

    await saver.deleteThread('paper-t2');
    expect(fs.existsSync(file)).toBe(false);
    await expect(saver.getTuple({ configurable: { thread_id: 'paper-t2' } })).resolves.toBeUndefined();
  });
});
