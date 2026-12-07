import fs from 'node:fs';
import path from 'node:path';
import type { RoleStreamEvent, RunEvent, StageSnapshot, TopologyPatchEvent } from '@cbr-maw/contracts';
import { AblationFlagsSchema } from '@cbr-maw/contracts';
import type { StageRunner } from '../aci/investigation-verbs.js';
import { createInitialPaperState, type PaperRunState } from '../agents/paper-state.js';
import { emitTopologyPatch, stageEdge, stageNode } from '../agents/topology-emitter.js';
import type { CoreRuntime } from '../runtime/context.js';
import type { ActiveAgentRun } from './run-manager.js';

const sessionStates = new Map<string, PaperRunState>();

/**
 * 为侧边工作台主智能体（Supervisor）创建分阶段研判运行器。
 * 每一步都在拓扑栏实时生长主助手思考节点与非线性分叉边。
 */
export function createSessionStageRunner(runtime: CoreRuntime, run: ActiveAgentRun): StageRunner {
  const persistTopology = (patch: TopologyPatchEvent) => {
    try {
      const topoDir = path.join(runtime.dataHome, 'traces');
      fs.mkdirSync(topoDir, { recursive: true });
      fs.appendFileSync(
        path.join(topoDir, `${patch.run_id}.topology.jsonl`),
        `${JSON.stringify(patch)}\n`,
        'utf8',
      );
    } catch {
      /* 拓扑留痕失败不阻断 */
    }
    runtime.runManager.emit(run, 'topology_patch', patch);
  };

  const attachCallbacks = (state: PaperRunState): PaperRunState => ({
    ...state,
    onEvent: async (ev: RunEvent) => runtime.runManager.emit(run, 'run_event', ev),
    onSnapshot: async (snap: StageSnapshot) =>
      runtime.runManager.emit(run, 'stage_snapshot', { snapshot: snap }),
    onRoleStream: async (ev: RoleStreamEvent) => runtime.runManager.emit(run, 'role_stream', ev),
    onTopology: persistTopology,
    abortSignal: run.controller.signal,
  });

  return async (input) => {
    if (input.action === 'perceive') {
      const existing = sessionStates.get(input.sessionId);
      if (existing && existing.asOf.slice(0, 10) === input.asOf.slice(0, 10)) {
        return {
          ok: true,
          stage: 'MI',
          summary: `已完成感知（CFSI=${existing.cfsiValue ?? '缺失'}，记忆命中 ${existing.memoryHits} 条）。请立即调用 stage_dispatch_roles 推进下一阶段，勿重复调用 stage_perceive。`,
          evidence_uris: [...existing.evidencePool.keys()].map((id) => `ev://${id}`),
          data: {
            cfsi: existing.cfsiValue,
            horizon_probs: existing.horizonProbs,
            memory_hits: existing.memoryHits,
          },
        };
      }
      runtime.runManager.emit(run, 'investigation_start', {
        as_of: input.asOf,
        mode: input.mode ?? 'collaborative',
      });
      const flags = AblationFlagsSchema.parse({ mode: input.mode ?? 'collaborative' });
      let state = attachCallbacks(createInitialPaperState({ asOf: input.asOf, flags }));

      persistTopology({
        run_id: state.runId,
        ts: new Date().toISOString(),
        upsert_nodes: [
          stageNode('SUP_PERCEIVE', 'MI', 'supervisor', '主助手·感知摸底', 'running', {
            subtitle: input.note?.slice(0, 22) || `时点 ${input.asOf.slice(0, 10)}`,
          }),
          stageNode('MI', 'MI', 'mi', '市场信号', 'running'),
        ],
        upsert_edges: [stageEdge('SUP_PERCEIVE', 'MI', 'data')],
      });

      state = await runtime.orchestrator.stageMi(state);
      if (state.cfsiValue === null) {
        try {
          await runtime.monitor.runCrawlerSweep([
            'em_csi300',
            'em_csi500',
            'em_sp500',
            'cboe_vix',
            'em_cgb_10y',
            'em_cgb_2y',
            'em_us10y',
            'em_shibor_1w',
            'fred_dexchus',
            'fred_dexjpus',
          ]);
          state = await runtime.orchestrator.stageMi(state);
        } catch {
          /* 自动补采失败时保持诚实缺失，不造假 */
        }
      }
      state = await runtime.orchestrator.stageMemory(state);
      sessionStates.set(input.sessionId, state);

      persistTopology({
        run_id: state.runId,
        ts: new Date().toISOString(),
        upsert_nodes: [
          stageNode('SUP_PERCEIVE', 'MI', 'supervisor', '主助手·感知摸底', 'done', {
            subtitle: state.cfsiValue !== null ? `CFSI ${state.cfsiValue.toFixed(1)}` : '完成摸底',
          }),
          stageNode('MI', 'MI', 'mi', '市场信号', 'done', {
            subtitle: state.cfsiValue !== null ? `CFSI ${state.cfsiValue.toFixed(1)}` : '完成',
          }),
          stageNode('MEMORY', 'MEMORY', 'memory', '三层记忆', 'done', {
            subtitle: `命中 ${state.memoryHits} 条`,
          }),
        ],
        upsert_edges: [stageEdge('MI', 'MEMORY', 'data')],
      });

      return {
        ok: true,
        stage: 'MI',
        summary: `CFSI=${state.cfsiValue ?? '缺失'}，记忆命中 ${state.memoryHits} 条，证据池 ${state.evidencePool.size} 条`,
        evidence_uris: [...state.evidencePool.keys()].map((id) => `ev://${id}`),
        data: { cfsi: state.cfsiValue, horizon_probs: state.horizonProbs, memory_hits: state.memoryHits },
      };
    }

    let state = sessionStates.get(input.sessionId);
    if (!state) {
      const flags = AblationFlagsSchema.parse({ mode: input.mode ?? 'collaborative' });
      state = attachCallbacks(createInitialPaperState({ asOf: input.asOf, flags }));
      sessionStates.set(input.sessionId, state);
    } else {
      state = attachCallbacks(state);
    }

    if (input.action === 'dispatch_roles') {
      const roles =
        input.roles && input.roles.length > 0
          ? input.roles
          : (['regulator', 'institution', 'investor'] as const);
      const isRecheck = state.roleCards.length > 0;
      const sourceNode = isRecheck ? 'SUP_CHECK' : 'SUP_PERCEIVE';

      emitTopologyPatch(
        persistTopology,
        state.runId,
        [],
        roles.map((r) =>
          stageEdge(sourceNode, `R0_${r}`, isRecheck ? 'challenge' : 'dispatch', {
            label: isRecheck ? '点名补查' : undefined,
            animated: isRecheck,
          }),
        ),
      );

      const current = state;
      const partials = await Promise.all(
        roles.map((role) => runtime.orchestrator.stageR0Role(current, role)),
      );
      const nextPool = new Map(state.evidencePool);
      const nextCards = [...state.roleCards];
      for (const p of partials) {
        if (p.evidencePool) {
          for (const [k, v] of p.evidencePool.entries()) nextPool.set(k, v);
        }
        for (const c of p.roleCards ?? []) {
          const idx = nextCards.findIndex((item) => item.role === c.role);
          if (idx >= 0) nextCards[idx] = c;
          else nextCards.push(c);
        }
      }
      state = { ...state, evidencePool: nextPool, roleCards: nextCards };
      sessionStates.set(input.sessionId, state);

      return {
        ok: true,
        stage: 'R0',
        summary: `完成 ${roles.length} 个角色分析：${nextCards.map((c) => `${c.display_name}=${c.action_label_zh}`).join('；')}`,
        evidence_uris: [...state.evidencePool.keys()].map((id) => `ev://${id}`),
        data: {
          role_cards: nextCards.map((c) => ({
            role: c.role,
            action: c.action_label_zh,
            risk_level: c.risk_level,
            headline: c.headline,
          })),
        },
      };
    }

    if (input.action === 'crosscheck') {
      emitTopologyPatch(
        persistTopology,
        state.runId,
        [
          stageNode('R1', 'R1', 'stage', '证据共享', 'running'),
          stageNode('R2', 'R2', 'stage', '交叉核验', 'running'),
          stageNode('SUP_CHECK', 'R2', 'supervisor', '主助手·核验推演', 'running', {
            subtitle: input.note?.slice(0, 22) || '研判分歧',
          }),
        ],
        [
          ...state.roleCards.map((c) => stageEdge(`R0_${c.role}`, 'R1', 'data')),
          stageEdge('R1', 'R2', 'data'),
          stageEdge('R2', 'SUP_CHECK', 'data'),
        ],
      );
      state = await runtime.orchestrator.stageR1(state);
      state = await runtime.orchestrator.stageR2(state);
      sessionStates.set(input.sessionId, state);

      emitTopologyPatch(persistTopology, state.runId, [
        stageNode('R1', 'R1', 'stage', '证据共享', 'done', { subtitle: `${state.sharedEvidence.length} 条` }),
        stageNode('R2', 'R2', 'stage', '交叉核验', 'done', { subtitle: `${state.semanticChecks.length} 项` }),
        stageNode('SUP_CHECK', 'R2', 'supervisor', '主助手·核验推演', 'done', { subtitle: '核验就绪' }),
      ]);

      return {
        ok: true,
        stage: 'R2',
        summary: `共享证据 ${state.sharedEvidence.length} 条，完成 ${state.semanticChecks.length} 条核验`,
        evidence_uris: state.sharedEvidence.map((e) => `ev://${e.evidence_id}`),
      };
    }

    if (input.action === 'arbitrate') {
      if (input.skipArbitration) {
        emitTopologyPatch(
          persistTopology,
          state.runId,
          [
            stageNode('R3', 'R3', 'stage', '分歧识别', 'skipped', { subtitle: '主助手跳过' }),
            stageNode('R4', 'R4', 'stage', '协调处置', 'skipped', { subtitle: '主助手跳过' }),
          ],
          [stageEdge('SUP_CHECK', 'R5', 'dispatch', { label: '无分歧直达', animated: true })],
        );
        return {
          ok: true,
          stage: 'R4',
          summary: '主助手确认无显著分歧，跳过协调直接进入交付核验',
          evidence_uris: [],
        };
      }

      emitTopologyPatch(
        persistTopology,
        state.runId,
        [
          stageNode('R3', 'R3', 'stage', '分歧识别', 'running'),
          stageNode('R4', 'R4', 'stage', '协调处置', 'running'),
        ],
        [
          stageEdge('SUP_CHECK', 'R3', 'data'),
          stageEdge('R3', 'R4', 'data'),
          stageEdge('R4', 'R2', 'recompute', { label: '工具重算回边', animated: true }),
        ],
      );
      state = await runtime.orchestrator.stageR3(state);
      state = await runtime.orchestrator.stageR4(state);
      state = await runtime.orchestrator.stageRegulatoryFeedback(state);
      sessionStates.set(input.sessionId, state);

      emitTopologyPatch(
        persistTopology,
        state.runId,
        [
          stageNode('R3', 'R3', 'stage', '分歧识别', 'done', {
            subtitle: `${state.conflicts.length} 项分歧`,
          }),
          stageNode('R4', 'R4', 'stage', '协调处置', 'done', { subtitle: '已完成协调' }),
          stageNode('REG_FB', 'R4', 'feedback', '监管反馈', 'done'),
        ],
        [stageEdge('R4', 'REG_FB', 'feedback')],
      );

      return {
        ok: true,
        stage: 'R4',
        summary: `识别 ${state.conflicts.length} 项分歧，已完成协调与监管反馈`,
        evidence_uris: state.sharedEvidence.slice(0, 6).map((e) => `ev://${e.evidence_id}`),
        data: { conflicts: state.conflicts },
      };
    }

    // finalize
    emitTopologyPatch(
      persistTopology,
      state.runId,
      [stageNode('R5', 'R5', 'stage', '交付核验', 'running')],
      [stageEdge(state.conflicts.length > 0 ? 'REG_FB' : 'SUP_CHECK', 'R5', 'data')],
    );
    state = await runtime.orchestrator.stageR5(state);
    state = await runtime.orchestrator.stageMemoryWriteback(state);
    sessionStates.delete(input.sessionId);

    emitTopologyPatch(persistTopology, state.runId, [
      stageNode('R5', 'R5', 'stage', '交付核验', 'done', {
        subtitle: state.card ? `置信 ${state.card.confidence.toFixed(2)}` : '完成',
      }),
    ]);

    if (state.card) {
      runtime.runManager.emit(run, 'investigation_done', {
        run_id: state.card.run_id,
        card: state.card,
        status: run.controller.signal.aborted ? 'stopped' : 'done',
      });
    }

    return {
      ok: true,
      stage: 'R5',
      summary: state.card ? `交付核验完成：${state.card.headline}` : '交付核验完成',
      evidence_uris: state.card ? [`run://${state.card.run_id}`] : [],
      card: state.card,
    };
  };
}
