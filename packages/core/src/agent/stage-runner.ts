import fs from 'node:fs';
import path from 'node:path';
import type { RoleStreamEvent, RunEvent, StageSnapshot, TopologyPatchEvent } from '@cbr-maw/contracts';
import { AblationFlagsSchema } from '@cbr-maw/contracts';
import type { StageRunner } from '../aci/investigation-verbs.js';
import { createInitialPaperState, type PaperRunState } from '../agents/paper-state.js';
import { pushSteeringDirective } from '../agents/steering-store.js';
import { emitTopologyPatch, stageEdge, stageNode } from '../agents/topology-emitter.js';
import { ROLE_ZH } from '../agents/x-alert-role.js';
import type { CoreRuntime } from '../runtime/context.js';
import type { ActiveAgentRun } from './run-manager.js';

const sessionStates = new Map<string, PaperRunState>();

type RoleId = 'regulator' | 'institution' | 'investor';

interface PendingRoleDispatch {
  promise: Promise<void>;
  roles: RoleId[];
  runId: string;
  error: string | null;
}

/** 每个会话至多一个后台角色派发任务；显式等待或进入后续阶段时收尾。 */
const sessionPending = new Map<string, PendingRoleDispatch>();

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

  const awaitPending = async (sessionId: string): Promise<PendingRoleDispatch | null> => {
    const pending = sessionPending.get(sessionId);
    if (!pending) return null;
    await pending.promise;
    sessionPending.delete(sessionId);
    return pending;
  };

  return async (input) => {
    const sessionThreadId = runtime.sessions.get(input.sessionId)?.thread_id;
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
      let state = attachCallbacks(
        createInitialPaperState({ asOf: input.asOf, flags, threadId: sessionThreadId }),
      );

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
      state = attachCallbacks(
        createInitialPaperState({ asOf: input.asOf, flags, threadId: sessionThreadId }),
      );
      sessionStates.set(input.sessionId, state);
    } else {
      state = attachCallbacks(state);
    }

    if (input.action === 'dispatch_roles') {
      // 同一会话已有后台角色任务时先收尾，避免状态竞态。
      await awaitPending(input.sessionId);
      state = attachCallbacks(sessionStates.get(input.sessionId) ?? state);

      const roles: RoleId[] =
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
      const runId = state.runId;
      const pending: PendingRoleDispatch = {
        promise: Promise.resolve(),
        roles,
        runId,
        error: null,
      };
      // 子智能体在后台运行：立即返回句柄，主助手可继续思考与输出 OpenUI。
      pending.promise = (async () => {
        const settled = await Promise.allSettled(
          roles.map((role) => runtime.orchestrator.stageR0Role(current, role)),
        );
        const latest = sessionStates.get(input.sessionId) ?? current;
        const nextPool = new Map(latest.evidencePool);
        const nextCards = [...latest.roleCards];
        const errors: string[] = [];
        for (const result of settled) {
          if (result.status === 'rejected') {
            errors.push(result.reason instanceof Error ? result.reason.message : String(result.reason));
            continue;
          }
          const p = result.value;
          if (p.evidencePool) {
            for (const [k, v] of p.evidencePool.entries()) nextPool.set(k, v);
          }
          for (const c of p.roleCards ?? []) {
            const idx = nextCards.findIndex((item) => item.role === c.role);
            if (idx >= 0) nextCards[idx] = c;
            else nextCards.push(c);
          }
        }
        sessionStates.set(input.sessionId, {
          ...latest,
          evidencePool: nextPool,
          roleCards: nextCards,
        });
        pending.error = errors.length > 0 ? errors.join('；') : null;
      })();
      sessionPending.set(input.sessionId, pending);

      return {
        ok: true,
        stage: 'R0',
        status: 'running',
        summary: `已召唤 ${roles.length} 个角色子智能体（${roles.map((r) => ROLE_ZH[r]).join('、')}）在后台并行分析；主助手不被阻塞，需要结论时调用 stage_await_roles。`,
        evidence_uris: [...state.evidencePool.keys()].map((id) => `ev://${id}`),
        data: {
          status: 'running',
          run_id: runId,
          roles,
          hint: '可先用 OpenUI 输出一张卡片邀请用户前往研判页观察协同过程（Actions 里放 ui.navigate.investigation），需要角色结论时再调用 stage_await_roles。',
        },
      };
    }

    if (input.action === 'await_roles') {
      const pending = sessionPending.get(input.sessionId);
      if (pending) {
        const latest = attachCallbacks(sessionStates.get(input.sessionId) ?? state);
        const roleCards = latest.roleCards.map((c) => ({
          role: c.role,
          action: c.action_label_zh,
          risk_level: c.risk_level,
          headline: c.headline,
        }));

        // 可中断等待：子智能体完成、用户插话、或本轮被停止，三者任一先到即返回。
        run.phase = 'waiting';
        run.statusText = '等待研判完成';
        runtime.runManager.emit(run, 'phase', { phase: 'waiting', text: '等待研判完成' });
        const interjectCtrl = new AbortController();
        const onAbort = () => interjectCtrl.abort();
        run.controller.signal.addEventListener('abort', onAbort, { once: true });
        const winner = await Promise.race([
          pending.promise.then(() => ({ kind: 'roles' as const })),
          runtime.runManager
            .waitForInterjection(run, interjectCtrl.signal)
            .then((text) =>
              text === null ? { kind: 'aborted' as const } : { kind: 'interject' as const, text },
            ),
        ]);
        interjectCtrl.abort();
        run.controller.signal.removeEventListener('abort', onAbort);
        run.phase = 'thinking';
        run.statusText = '思考中';
        runtime.runManager.emit(run, 'phase', { phase: 'thinking', text: '思考中' });

        if (winner.kind === 'aborted') {
          throw new Error('研判等待被停止');
        }
        if (winner.kind === 'interject') {
          if (latest.threadId) {
            pushSteeringDirective({
              run_id: latest.runId,
              thread_id: latest.threadId,
              instruction: winner.text,
              created_at: new Date().toISOString(),
            });
          }
          return {
            ok: true,
            stage: 'R0',
            status: 'done',
            summary: `你在等待子智能体时，用户插话：「${winner.text}」。请先直接回应用户的插话；需要角色结论时再调用 stage_await_roles 继续等待。`,
            evidence_uris: [...latest.evidencePool.keys()].map((id) => `ev://${id}`),
            data: { interjected: true, user_message: winner.text, role_cards: roleCards },
          };
        }

        // 子智能体先完成：消费掉后台任务并继续返回角色结论。
        sessionPending.delete(input.sessionId);
        const settled = attachCallbacks(sessionStates.get(input.sessionId) ?? state);
        const cards = settled.roleCards;
        const doneCards = cards.map((c) => ({
          role: c.role,
          action: c.action_label_zh,
          risk_level: c.risk_level,
          headline: c.headline,
        }));
        if (pending.error) {
          return {
            ok: false,
            stage: 'R0',
            status: 'done',
            summary: `子智能体部分未完成：${pending.error}。已保留 ${cards.length} 个成功角色结论。`,
            evidence_uris: [...settled.evidencePool.keys()].map((id) => `ev://${id}`),
            data: { role_cards: doneCards },
          };
        }
        return {
          ok: true,
          stage: 'R0',
          status: 'done',
          summary:
            cards.length > 0
              ? `子智能体已完成：${cards.map((c) => `${c.display_name}=${c.action_label_zh}`).join('；')}`
              : '当前没有待等待的子智能体任务。',
          evidence_uris: [...settled.evidencePool.keys()].map((id) => `ev://${id}`),
          data: { role_cards: doneCards },
        };
      }

      const latest = attachCallbacks(sessionStates.get(input.sessionId) ?? state);
      return {
        ok: true,
        stage: 'R0',
        status: 'done',
        summary:
          latest.roleCards.length > 0
            ? `子智能体已完成：${latest.roleCards.map((c) => `${c.display_name}=${c.action_label_zh}`).join('；')}`
            : '当前没有待等待的子智能体任务。',
        evidence_uris: [...latest.evidencePool.keys()].map((id) => `ev://${id}`),
        data: {
          role_cards: latest.roleCards.map((c) => ({
            role: c.role,
            action: c.action_label_zh,
            risk_level: c.risk_level,
            headline: c.headline,
          })),
        },
      };
    }

    if (input.action === 'crosscheck') {
      // 核验依赖角色结论：这里才真正等待后台任务结束。
      await awaitPending(input.sessionId);
      state = attachCallbacks(sessionStates.get(input.sessionId) ?? state);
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
      await awaitPending(input.sessionId);
      state = attachCallbacks(sessionStates.get(input.sessionId) ?? state);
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
    await awaitPending(input.sessionId);
    state = attachCallbacks(sessionStates.get(input.sessionId) ?? state);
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
