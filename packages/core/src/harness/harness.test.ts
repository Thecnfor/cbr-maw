import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeHarnessFingerprint, hashDirectory } from './fingerprint.js';
import { isPitAllowed, resolveResearchUnit } from './session.js';
import { DecisionCardSchema, type AgentSession } from '@cbr-maw/contracts';

const baseSession: AgentSession = {
  id: 's1',
  title: 't',
  pinned: false,
  created_at: 't',
  updated_at: 't',
  message_count: 0,
  scope: { kind: 'domain', subjects: [], tags: [] },
  as_of: '2020-03-20',
  pit_strict: true,
  situation_snapshot_ref: null,
  focus: null,
  workspace_id: '',
  thread_id: '',
  recall_scope: 'session',
  memory_namespace: '',
};

describe('research unit', () => {
  it('derives workspace and memory namespace when missing', () => {
    const unit = resolveResearchUnit({ session: baseSession, dataHome: '/data' });
    expect(unit.workspaceDir).toBe('/data/agent/sessions/s1/workspace');
    expect(unit.memoryNamespace).toBe('session:s1');
    expect(unit.threadId.length).toBeGreaterThan(3);
  });

  it('rejects future sources in strict mode only', () => {
    const strict = resolveResearchUnit({ session: baseSession, dataHome: '/data' });
    expect(isPitAllowed(strict, '2020-03-01')).toBe(true);
    expect(isPitAllowed(strict, '2024-01-01')).toBe(false);

    const live = resolveResearchUnit({
      session: { ...baseSession, pit_strict: false },
      dataHome: '/data',
    });
    expect(isPitAllowed(live, '2024-01-01')).toBe(true);
  });
});

describe('harness fingerprint', () => {
  it('is stable across calls and changes when content changes', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-fp-'));
    fs.mkdirSync(path.join(dir, 'fragments'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'registry.yaml'), 'version: "1"\n', 'utf8');
    fs.writeFileSync(path.join(dir, 'fragments/a.md'), 'A', 'utf8');

    const h1 = hashDirectory(dir);
    const h2 = hashDirectory(dir);
    expect(h1).toBe(h2);

    fs.writeFileSync(path.join(dir, 'fragments/a.md'), 'B', 'utf8');
    expect(hashDirectory(dir)).not.toBe(h1);
  });

  it('builds a full fingerprint with all six fields', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-fp2-'));
    const fp = computeHarnessFingerprint({
      promptsDir: dir,
      modelSlots: { long_context_causal: { provider: 'deepseek', model: 'm' } },
      jevVersion: null,
      toolRegistryVersion: 'tools-v1',
      pitStrict: true,
    });
    expect(Object.keys(fp).sort()).toEqual([
      'active_skills_hash',
      'jev_version',
      'model_slots',
      'pit_strict',
      'prompt_registry_hash',
      'tool_registry_version',
    ]);
    expect(fp.pit_strict).toBe(true);
  });
});

describe('decision card fingerprint', () => {
  it('parses a card carrying a harness fingerprint and defaults to null when absent', () => {
    const fp = computeHarnessFingerprint({
      promptsDir: fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-fp3-')),
      modelSlots: { long_context_causal: { provider: 'deepseek', model: 'm' } },
      jevVersion: 'jev-1.14.0',
      toolRegistryVersion: 'tools-v1',
      pitStrict: true,
    });
    const base = {
      run_id: 'run_1',
      as_of: '2024-08-05',
      mode: 'collaborative',
      risk_level: 'medium',
      confidence: 0.5,
      quantitative_verified: true,
      lead_time_days: 5,
      headline: 'h',
      cfsi_value: null,
      cfsi_percentile: null,
      horizon_probs: { h5: null, h10: null, h20: null },
      transmission_chain: [],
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
      limitations: [],
      total_tokens: 0,
      total_latency_ms: 0,
      created_at: '2024-08-05T00:00:00Z',
    };
    const withFp = DecisionCardSchema.parse({ ...base, harness_fingerprint: fp });
    expect(withFp.harness_fingerprint?.jev_version).toBe('jev-1.14.0');
    const withoutFp = DecisionCardSchema.parse(base);
    expect(withoutFp.harness_fingerprint).toBeNull();
  });
});
