import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { InvestigationOrchestrator } from './orchestrator.js';
import type { OrchestratorDeps } from './orchestrator.js';
import type { JevJudgeClient } from '../llm/jev.js';
import type { SlotRouter } from '../llm/slot-router.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../..');

const rolesConfig = JSON.parse(fs.readFileSync(path.join(repoRoot, 'configs/roles.json'), 'utf8')) as
  OrchestratorDeps['rolesConfig'];

/** 假内核：按方法返回确定性结构化结果，证据 id 可预测。 */
function fakeKernel() {
  return {
    request: async (method: string, params: Record<string, unknown>) => {
      if (method === 'cfsi.compute') {
        return {
          cfsi: 62,
          level: 'medium',
          dims: { equity: 1, bond: 2, crossborder: 3, credit: 4, fx: 5, global: 6 },
          missing_dims: [],
        };
      }
      if (method === 'signal.compute') return { signal_id: 'sig_1', value: 0.42, level: 'medium' };
      if (method === 'memory.search') return { hits: [] };
      if (method === 'tools.invoke') {
        const tool = String(params.tool);
        if (tool === 'forecast') {
          const horizon = (params.params as { horizon?: number }).horizon;
          return {
            evidence: {
              evidence_id: `ev_fc_${horizon}`,
              value: 0.2,
              unit: 'prob',
              as_of: (params.params as { as_of?: string }).as_of,
              data: { probability: 0.2 },
            },
          };
        }
        if (tool === 'knowledge_search') {
          return { evidence: { evidence_id: `ev_kb_${tool}`, data: { results: [] } } };
        }
        return {
          evidence: {
            evidence_id: `ev_tool_${tool}`,
            value: 42,
            unit: 'score',
            as_of: (params.params as { as_of?: string }).as_of,
          },
        };
      }
      return {};
    },
  } as unknown as SidecarSupervisor;
}

/** 假路由：每个主体返回一条绑定 `ev_tool_risk_measure` 的数值主张。 */
function fakeRouter(): SlotRouter {
  return {
    generateJson: async () => ({
      json: {
        claims: [
          {
            claim_type: 'numeric',
            subject: 'CFSI 压力指数',
            text: '时点压力处于中等区间',
            value: 42,
            unit: 'score',
            evidence_ids: ['ev_tool_risk_measure'],
          },
        ],
        recommended_action: 'Watch',
        risk_level_assessment: 'medium',
        action_rationale: '测试夹具',
        headline: '测试夹具结论',
      },
      promptTokens: 10,
      completionTokens: 20,
      latencyMs: 1,
    }),
  } as unknown as SlotRouter;
}

function fakeJev(): JevJudgeClient {
  return {
    verifyClaim: async () => ({
      choice: 'confirmed',
      confidence: 0.9,
      rationale: '夹具核验通过',
      judge_available: true,
    }),
  } as unknown as JevJudgeClient;
}

function buildOrchestrator(dataHome: string, events: Array<{ stage: string; kind: string }>) {
  const deps: OrchestratorDeps = {
    kernel: fakeKernel(),
    router: fakeRouter(),
    jev: fakeJev(),
    rolesConfig,
    promptsDir: path.join(repoRoot, 'configs/prompts'),
    dataHome,
  };
  const orchestrator = new InvestigationOrchestrator(deps);
  return {
    orchestrator,
    run: () =>
      orchestrator.run({
        asOf: '2024-08-05',
        flags: {
          mode: 'collaborative',
          enable_mi_memory: true,
          enable_llr_reflection: true,
          enable_hlr_reflection: true,
          weak_evidence: false,
          lock_models: true,
        },
        onEvent: (ev) => {
          events.push({ stage: ev.stage, kind: ev.kind });
        },
      }),
  };
}

describe('investigation orchestrator on the R0–R5 StateGraph', () => {
  it('produces a decision card and emits the full MI/MEMORY/R0–R5 stage sequence', async () => {
    const dataHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-paper-graph-'));
    const events: Array<{ stage: string; kind: string }> = [];
    const { run } = buildOrchestrator(dataHome, events);

    const card = await run();

    expect(card.run_id).toMatch(/^run_/);
    expect(card.as_of).toBe('2024-08-05');
    expect(card.mode).toBe('collaborative');
    expect(card.cfsi_value).toBe(62);
    expect(card.cfsi_percentile).toBe(0.62);
    expect(card.horizon_probs).toEqual({ h5: 0.2, h10: 0.2, h20: 0.2 });
    expect(card.quantitative_verified).toBe(true);
    expect(card.role_cards).toHaveLength(3);
    // R0 的数值主张必须被工具证据覆盖，且置信度由确定性规则推导而非 LLM 自评。
    expect(card.role_cards[0]?.claims[0]?.value).toBe(42);
    expect(card.role_cards[0]?.claims[0]?.confidence).toBeGreaterThan(0.5);
    expect(card.semantic_checks.length).toBeGreaterThan(0);

    const stages = [...new Set(events.map((e) => e.stage))];
    expect(stages).toEqual(['MI', 'MEMORY', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5']);
    expect(events.some((e) => e.stage === 'R5' && e.kind === 'done')).toBe(true);

    // 决策卡仍按原口径落盘 trace。
    expect(fs.existsSync(path.join(dataHome, 'traces', `${card.run_id}.json`))).toBe(true);
  });

  it('writes the harness fingerprint supplied by the server when present', async () => {
    const dataHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cbr-paper-graph-fp-'));
    const events: Array<{ stage: string; kind: string }> = [];
    const { orchestrator } = buildOrchestrator(dataHome, events);
    const fp = {
      prompt_registry_hash: 'h',
      model_slots: { long_context_causal: { provider: 'p', model: 'm' } },
      jev_version: 'jev-test',
      tool_registry_version: 'tools-v1',
      pit_strict: true,
      active_skills_hash: 's',
    };
    (orchestrator as unknown as { deps: OrchestratorDeps }).deps.fingerprint = fp;

    const card = await orchestrator.run({
      asOf: '2024-08-05',
      flags: {
        mode: 'collaborative',
        enable_mi_memory: false,
        enable_llr_reflection: false,
        enable_hlr_reflection: false,
        weak_evidence: false,
        lock_models: true,
      },
    });

    expect(card.harness_fingerprint).toEqual(fp);
  });
});
