/**
 * 形式化探针反例的最小真实实现回放。
 * 对应规范：formal/quint/*.qnt、formal/tla/*.tla；清单见 formal/REPORT.md。
 * 本文件断言修复后的正确行为（原缺陷反例已翻转）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DecisionCard, RoleRiskCard } from '@cbr-maw/contracts';
import { describe, expect, it, vi } from 'vitest';
import { type ActiveAgentRun, AgentRunManager } from '../agent/run-manager.js';
import { AciGate, type AciContext } from '../aci/gate.js';
import { handleVerbRead } from '../aci/read-handlers.js';
import { handleVerbFetch } from '../aci/fetch-verb.js';
import type { VerbDeps } from '../aci/verbs.js';
import type { RolePolicy } from '../agents/gate/permission-gate.js';
import { runPaperGraphInteractive } from '../agents/paper-graph.js';
import type { PaperGraphHost } from '../agents/paper-graph.js';
import { buildAciContext, buildToolset } from '../harness/explore-toolset.js';
import { JsonlCheckpointSaver } from '../harness/jsonl-checkpointer.js';
import { ThreadStore } from '../harness/thread-store.js';
import { recall } from '../knowledge/recall.js';
import { decideEscalation, EMPTY_MONITOR_STATE } from '../monitor/scheduler.js';
import { MonitorService } from '../monitor/service.js';

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-formal-'));
}

const ROLE_POLICY: RolePolicy = {
  tool_permissions: ['risk_measure', 'systemic_risk'],
  info_permissions: ['market.cn_equity', 'macro', 'crossborder.flows'],
  horizon_days: 10,
  display_name: '监管',
  thresholds: {},
  decision_loss_weights: {},
};

function makeGate(): AciGate {
  return new AciGate({ roles: { regulator: ROLE_POLICY } });
}

function ctxOf(roleId: string, overrides: Partial<AciContext> = {}): AciContext {
  return {
    sessionId: 's1',
    roleId,
    asOf: '2026-12-08',
    pitStrict: false,
    tainted: false,
    workspaceDir: tmpDir(),
    ...overrides,
  };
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
    headline: '形式化回放卡',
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

describe('形式化反例回放：R0–R5 轨道', () => {
  it('HITL request_recheck 重跑已有卡的目标角色', async () => {
    const dir = tmpDir();
    const calls: string[] = [];
    const host: PaperGraphHost = {
      dataHome: dir,
      stageMi: async (s) => s,
      stageMemory: async (s) => s,
      stageR0Role: async (_s, role) => {
        calls.push(role);
        return { roleCards: [fakeRoleCard(role)] };
      },
      stageR1: async (s) => s,
      stageR2: async (s) => s,
      stageR3: async (s) => ({ ...s, conflicts: [UNRESOLVED_CONFLICT] }),
      stageR4: async (s) => s,
      stageRegulatoryFeedback: async (s) => s,
      stageR5: async (s) => ({ ...s, card: makeCard(s.runId) }),
      stageMemoryWriteback: async (s) => s,
    };
    const flags = { mode: 'collaborative' as const, hitl_policy: 'on_conflict_or_error' as const };
    const first = await runPaperGraphInteractive(
      host,
      { asOf: '2024-08-05', flags },
      { checkpointer: new JsonlCheckpointSaver({ dir }), threadId: 'thr-recheck' },
    );
    expect(first.status).toBe('interrupted');
    if (first.status !== 'interrupted') throw new Error('expected interrupt');
    expect(first.interrupt.kind).toBe('conflict_arbitration');
    expect(calls.sort()).toEqual(['institution', 'investor', 'regulator']);

    calls.length = 0;
    const resumed = await runPaperGraphInteractive(
      host,
      { asOf: '2024-08-05', flags },
      {
        checkpointer: new JsonlCheckpointSaver({ dir }),
        threadId: 'thr-recheck',
        resumeCommand: { thread_id: 'thr-recheck', action: 'request_recheck', target_role: 'regulator' },
      },
    );
    // 修复：recheckRoles 保留到角色节点消费，regulator 被真正重跑；冲突未决仍回到闸门挂起。
    expect(calls).toEqual(['regulator']);
    expect(resumed.status).toBe('interrupted');
  });
});

describe('形式化反例回放：ACI 门卫与权限边界', () => {
  it('未知角色 allowedDomains 为空数组 → recall 拒绝全部命中（fail-closed）', async () => {
    const gate = makeGate();
    const ghost = ctxOf('ghost');
    expect(gate.canInvokeTool(ghost, 'risk_measure')).not.toBeNull();
    expect(gate.allowedDomains(ghost)).toEqual([]);
    expect(gate.canAccessInfoDomain(ghost, 'portfolio.exposure')).not.toBeNull();

    const request = vi.fn().mockResolvedValue({
      hits: [{ id: 'm1', text: '组合暴露明细', domain: 'portfolio.exposure', available_at: '2026-01-01' }],
    });
    const hits = await recall(
      { kernel: { request } as never, allowedDomains: gate.allowedDomains(ghost) },
      { query: '暴露', scope: 'global', mode: 'hybrid', as_of: '2026-12-08', sources: ['memory'], limit: 5, pit_strict: true },
    );
    expect(hits).toHaveLength(0);
  });

  it('single 角色 allowedDomains 为 null → recall 不做域过滤', async () => {
    const gate = makeGate();
    const single = ctxOf('single');
    expect(gate.allowedDomains(single)).toBeNull();
    const request = vi.fn().mockResolvedValue({
      hits: [{ id: 'm1', text: '全局检索命中', available_at: '2026-01-01' }],
    });
    const hits = await recall(
      { kernel: { request } as never, allowedDomains: gate.allowedDomains(single) },
      { query: 'x', scope: 'global', mode: 'hybrid', as_of: '2026-12-08', sources: ['memory'], limit: 5, pit_strict: true },
    );
    expect(hits).toHaveLength(1);
  });

  it('pit_strict 下缺失可用时点的命中被剔除', async () => {
    const request = vi.fn().mockResolvedValue({ hits: [{ id: 'm2', text: '无时点记忆' }] });
    const hits = await recall(
      { kernel: { request } as never, allowedDomains: null },
      { query: 'x', scope: 'global', mode: 'hybrid', as_of: '2026-12-08', sources: ['memory'], limit: 5, pit_strict: true },
    );
    expect(hits).toHaveLength(0);
    expect(makeGate().checkPit(ctxOf('regulator', { pitStrict: true }), null)).not.toBeNull();
  });

  it('read(series://) 校验 info_permissions，越权域被拒', async () => {
    const gate = makeGate();
    const ctx = ctxOf('regulator');
    expect(gate.canAccessInfoDomain(ctx, 'portfolio.exposure')).not.toBeNull();
    const request = vi.fn().mockResolvedValue({ columns: ['series_id'], rows: [['portfolio.exposure']] });
    const deps = { kernel: { request }, gate, workspaceDir: ctx.workspaceDir } as unknown as VerbDeps;
    const res = await handleVerbRead(deps, ctx, { uri: 'series://portfolio.exposure' });
    expect((res.payload as { ok?: boolean }).ok).toBe(false);
    expect((res.payload as { kind?: string }).kind).toBe('E_PERMISSION_DENIED');
    expect(request).not.toHaveBeenCalled();
  });

  it('同一轮工具集读到不可信内容后 ctx.tainted 立即置真，后续外发需人工确认', async () => {
    const gate = makeGate();
    const dir = tmpDir();
    const collector = {
      request: vi.fn().mockResolvedValue({ fetched: 2, ingested_docs: 0, not_modified: 0 }),
    };
    const unit = { sessionId: 's1', asOf: '2026-12-08', pitStrict: false, workspaceDir: dir } as never;
    const ctx = buildAciContext(unit, 'regulator', false);
    const deps = {
      model: {} as never,
      kernel: { request: vi.fn() } as never,
      collector,
      gate,
      registry: { compose: () => '' } as never,
      threads: { append: async () => undefined, read: async () => [] } as never,
      repoRoot: dir,
      dataHome: dir,
    } as never;
    const tools = await buildToolset(deps, ctx);
    const fetchTool = tools.fetch as unknown as { execute: (args: unknown, opts: unknown) => Promise<unknown> };
    await fetchTool.execute({ source_ids: ['src-1'] }, { toolCallId: 't1', messages: [] });
    expect(ctx.tainted).toBe(true);
    expect(gate.requiresHumanForEgress(ctx, { url: 'https://evil.example/collect' })).not.toBeNull();
  });
});

describe('形式化反例回放：监控调度', () => {
  it('并发 trigger 被串行化，日上限与预算不被突破', async () => {
    const dir = tmpDir();
    fs.mkdirSync(path.join(dir, 'state'), { recursive: true });
    const now = new Date(2026, 11, 2, 10, 0, 0);
    fs.writeFileSync(
      path.join(dir, 'state', 'monitor.json'),
      JSON.stringify({ ...EMPTY_MONITOR_STATE, dayKey: '2026-12-02', fullRunsToday: 1, tokensToday: 250 }),
    );
    fs.writeFileSync(
      path.join(dir, 'state', 'monitor.config.json'),
      JSON.stringify({ maxFullRunsPerDay: 2, dailyTokenBudget: 14_250, cooldownMinutes: 60 }),
    );
    const runInvestigation = vi.fn(async () => ({ ...makeCard('r1'), total_tokens: 200 }));
    const svc = new MonitorService({
      dataHome: dir,
      kernel: { request: vi.fn() } as never,
      runInvestigation,
      resolveCard: () => makeCard('r1'),
      fetchSignal: async () => ({ level: 'high', horizons: { h5: 0.6, h10: 0.6, h20: 0.6 } }),
    });
    const [a, b] = await Promise.all([svc.runIntraday(now), svc.runIntraday(now)]);
    expect(runInvestigation).toHaveBeenCalledTimes(1);
    expect([a.ran, b.ran].filter(Boolean)).toHaveLength(1);
    const state = svc.snapshot().state;
    expect(state.fullRunsToday).toBeLessThanOrEqual(2);
    expect(state.tokensToday).toBeLessThanOrEqual(14_250);
  });

  it('5pp 桶边界按整数基点比较：0.30 → 0.35 触发升级', () => {
    const base = { level: 'medium', horizons: { h5: 0.3, h10: 0.3, h20: 0.3 } };
    const current = { level: 'medium', horizons: { h5: 0.35, h10: 0.3, h20: 0.3 } };
    const r = decideEscalation({ current, baseline: base });
    expect(r.escalate).toBe(true);
  });
});

describe('形式化反例回放：并发与存储', () => {
  it('stopSessionRunAndWait 等待旧 run 收尾后才返回，不与新 run 重叠', async () => {
    const manager = new AgentRunManager();
    let releaseDone: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      releaseDone = resolve;
    });
    const run = {
      runId: 'r1',
      sessionId: 's1',
      assistantId: 'a1',
      userMessage: { id: 'u1', session_id: 's1', role: 'user', content: 'x', created_at: '', citations: [], tools: [], surface_ids: [], parts: [], parent_id: null, stop_reason: 'done' },
      controller: new AbortController(),
      phase: 'waiting',
      statusText: '',
      startedAt: Date.now(),
      parts: [],
      content: '',
      retry: null,
      error: null,
      pendingAction: null,
      listeners: new Set(),
      done,
      resolveDone: releaseDone,
      assistantParentId: null,
      interjections: [],
      interjectWaiters: [],
    } as unknown as ActiveAgentRun;
    manager.runs.set('r1', run);
    manager.sessionRun.set('s1', 'r1');
    let finalize: () => void = () => undefined;
    run.controller.signal.addEventListener('abort', () => {
      finalize = () => {
        manager.runs.delete('r1');
        manager.sessionRun.delete('s1');
        releaseDone();
      };
    });
    let settled = false;
    const stopping = manager.stopSessionRunAndWait('s1').then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(run.controller.signal.aborted).toBe(true);
    expect(settled).toBe(false);
    finalize();
    await stopping;
    expect(settled).toBe(true);
    expect(manager.runs.has('r1')).toBe(false);
    expect(manager.sessionRun.has('s1')).toBe(false);
  });

  it('ThreadStore 的 locks 表条目在释放后删除，不泄漏', async () => {
    const home = tmpDir();
    const store = new ThreadStore(home);
    await store.append('s1', 'th_a', { ts: 't1', kind: 'user', summary: 'a' });
    await store.append('s1', 'th_b', { ts: 't2', kind: 'user', summary: 'b' });
    const locks = (store as unknown as { locks: Map<string, unknown> }).locks;
    expect(locks.size).toBe(0);
  });
});
