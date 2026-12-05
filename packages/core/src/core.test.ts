import { describe, expect, it } from 'vitest';
import { PermissionGate } from './agents/gate/permission-gate.js';
import { JevJudgeClient } from './llm/jev.js';
import { FileSecretStore } from './secrets/secret-store.js';
import { runAblationExperiment, exportExperimentReport } from './experiments/runner.js';

describe('core domain', () => {
  it('enforces default_deny in PermissionGate', () => {
    const gate = new PermissionGate({
      institution: {
        tool_permissions: ['risk_measure', 'funding_cost'],
        info_permissions: [],
        horizon_days: 20,
        display_name: '机构智能体',
        thresholds: {},
        decision_loss_weights: {},
      },
    });
    expect(gate.canInvokeTool('institution', 'funding_cost').allowed).toBe(true);
    expect(gate.canInvokeTool('institution', 'systemic_risk').allowed).toBe(false);
  });

  it('falls back honestly to RuleGate when JEV key is missing', async () => {
    const jev = new JevJudgeClient(new FileSecretStore('/tmp/cbr-test-empty'));
    const res = await jev.verifyClaim('市场压力抬升', 'ev_1: CFSI=1.2');
    expect(res.judge_available).toBe(false);
    expect(res.confidence).toBeNull();
    // 治理红线：裁判不可用时证据非空也绝不判 confirmed，统一 undecided。
    expect(res.choice).toBe('undecided');
  });

  it('aggregates ablation results from real decision cards', async () => {
    const rep = await runAblationExperiment({
      config: {
        preset: 'P3',
        arms: ['single', 'independent', 'collaborative'],
        weak_evidence: false,
        enable_mi_memory: true,
        lock_models: true,
        dates: ['2024-08-05', '2022-03-16'],
      },
      runArm: async (mode) =>
        ({
          loss: {
            weighted_action_loss: mode === 'collaborative' ? 0.5 : 0.8,
            unresolved_conflict_penalty: 0.1,
            coordination_cost: 0.02,
            legacy_signal_loss: 1.325,
          },
          role_cards: [
            {
              draft_claims_total: 4,
              draft_claims_rejected: mode === 'collaborative' ? 0 : 2,
            },
          ],
        }) as never,
    });
    expect(rep.results).toHaveLength(3);
    expect(rep.backend).toBe('real_llm');
    const collab = rep.results.find((r) => r.arm.includes('协同'));
    expect(collab?.l_action).toBeCloseTo(0.5, 4);
    expect(collab?.samples).toBe(2);
    // 样本量 < 5 时必须如实返回 null，不得编造显著性。
    expect(collab?.p_value).toBeNull();
    expect(exportExperimentReport(rep, 'latex')).toContain('\\begin{tabular}');
    expect(exportExperimentReport(rep, 'md')).toContain('L_action');
  });

  it('locks a shared fingerprint and reports non-reproducibility when it drifts', async () => {
    const fp = {
      prompt_registry_hash: 'p',
      model_slots: { x: { provider: 'deepseek', model: 'm' } },
      jev_version: 'jev-1.14.0',
      tool_registry_version: 'tools-v1',
      active_skills_hash: 's',
      pit_strict: true,
    };
    let call = 0;
    const rep = await runAblationExperiment({
      config: {
        preset: 'P1',
        arms: ['collaborative'],
        weak_evidence: false,
        enable_mi_memory: true,
        lock_models: true,
        dates: ['2024-08-05', '2022-03-16'],
      },
      runArm: async () => {
        call++;
        return {
          loss: {
            weighted_action_loss: 0.5,
            unresolved_conflict_penalty: 0,
            coordination_cost: 0,
            legacy_signal_loss: 0,
          },
          role_cards: [{ draft_claims_total: 0, draft_claims_rejected: 0 }],
          // 第二次运行指纹漂移，模拟配置在实验中途被改动。
          harness_fingerprint: call === 1 ? fp : { ...fp, prompt_registry_hash: 'p2' },
        } as never;
      },
    });
    expect(rep.harness_fingerprint?.jev_version).toBe('jev-1.14.0');
    expect(rep.honesty_note).toContain('不可跨时间复现');
  });

  it('records failed runs instead of fabricating numbers', async () => {
    const rep = await runAblationExperiment({
      config: {
        preset: 'P1',
        arms: ['collaborative'],
        weak_evidence: true,
        enable_mi_memory: false,
        lock_models: true,
        dates: ['2024-08-05', '2022-03-16'],
      },
      runArm: async () => {
        throw new Error('llm unavailable');
      },
    });
    expect(rep.results[0].runs_failed).toBe(2);
    expect(rep.results[0].runs_ok).toBe(0);
    expect(rep.results[0].evidence_gated_completion).toBe(0);
    expect(rep.results[0].l_action).toBe(0);
    expect(rep.backend).toBe('partial');
  });
});
