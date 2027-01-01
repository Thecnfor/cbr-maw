import type { DecisionCard, InterruptPayload, ResumeCommand } from '@cbr-maw/contracts';
import { type BaseCheckpointSaver, Command, END, interrupt, START, StateGraph } from '@langchain/langgraph';
import { emitFormalTrace } from '../formal/trace.js';
import type { RunInvestigationInput } from './orchestrator.js';
import {
  createInitialPaperState,
  type PaperGraphHost,
  type PaperRunState,
  type PaperState,
  PaperStateAnnotation,
} from './paper-state.js';
import { upsertRunIndex } from './steering-store.js';
import { emitTopologyPatch, stageEdge, stageNode } from './topology-emitter.js';

export {
  createInitialPaperState,
  type HorizonProbs,
  type PaperGraphHost,
  type PaperRunState,
  type PaperState,
} from './paper-state.js';

export interface PaperGraphOptions {
  checkpointer?: BaseCheckpointSaver;
}

export function buildPaperGraph(host: PaperGraphHost, options: PaperGraphOptions = {}) {
  const runRole = async (
    state: PaperState,
    role: 'regulator' | 'institution' | 'investor',
  ): Promise<Partial<PaperRunState>> => {
    const needRecheck = state.recheckRoles.includes(role);
    if (state.skippedRoles.includes(role) && !needRecheck) {
      emitFormalTrace('role_noop', role);
      return {};
    }
    const hasCard = state.roleCards.some((c) => c.role === role);
    const isFailed = state.failedRoles.some((f) => f.role === role);
    if (hasCard && !isFailed && !needRecheck) {
      emitFormalTrace('role_noop', role);
      return {};
    }
    const res = await host.stageR0Role(state, role);
    emitFormalTrace(res.failedRoles?.some((f) => f.role === role) ? 'role_fail' : 'role_ok', role);
    // 点名补查覆盖此前的降级跳过：重跑即恢复该角色。
    return state.skippedRoles.includes(role)
      ? { ...res, skippedRoles: state.skippedRoles.filter((r) => r !== role) }
      : res;
  };

  const graph = new StateGraph(PaperStateAnnotation)
    .addNode('mi', async (state: PaperState) => {
      emitFormalTrace('mi');
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [
          stageNode('SUP', 'MI', 'supervisor', '监督调度', 'running', {
            subtitle: `时点 ${state.asOf.slice(0, 10)}`,
          }),
          stageNode('MI', 'MI', 'mi', '感知信号', 'running'),
        ],
        [stageEdge('SUP', 'MI', 'data')],
      );
      const next = await host.stageMi(state);
      emitTopologyPatch(state.onTopology, state.runId, [
        stageNode('MI', 'MI', 'mi', '感知信号', 'done', {
          subtitle: next.cfsiValue !== null ? `CFSI ${next.cfsiValue.toFixed(1)}` : '完成',
        }),
      ]);
      return next;
    })
    .addNode('memory', async (state: PaperState) => {
      emitFormalTrace('memory');
      if (!state.flags.enable_mi_memory) {
        emitTopologyPatch(
          state.onTopology,
          state.runId,
          [stageNode('MEMORY', 'MEMORY', 'memory', '三层记忆', 'skipped', { subtitle: '消融关闭' })],
          [stageEdge('MI', 'MEMORY', 'data')],
        );
        return state;
      }
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [stageNode('MEMORY', 'MEMORY', 'memory', '三层记忆', 'running')],
        [stageEdge('MI', 'MEMORY', 'data')],
      );
      const next = await host.stageMemory(state);
      emitTopologyPatch(state.onTopology, state.runId, [
        stageNode('MEMORY', 'MEMORY', 'memory', '三层记忆', 'done', {
          subtitle: `命中 ${next.memoryHits} 条`,
        }),
      ]);
      return next;
    })
    .addNode('r0_dispatch', async (state: PaperState) => {
      emitFormalTrace('r0_dispatch');
      emitTopologyPatch(state.onTopology, state.runId, [
        stageNode('SUP', 'R0', 'supervisor', '监督调度', 'done', { subtitle: '并发派单三主体' }),
      ]);
      // recheckRoles 必须保留到角色节点消费（r0_gate 再清空），否则 request_recheck 空转。
      return {};
    })
    .addNode('r0_regulator', (state: PaperState) => runRole(state, 'regulator'))
    .addNode('r0_institution', (state: PaperState) => runRole(state, 'institution'))
    .addNode('r0_investor', (state: PaperState) => runRole(state, 'investor'))
    .addNode('r0_gate', async (state: PaperState) => {
      if (state.failedRoles.length === 0) {
        emitFormalTrace('r0_gate_pass');
        return { recheckRoles: [] };
      }
      if (state.flags.hitl_policy === 'off') {
        emitFormalTrace('r0_gate_off_skip');
        const msg = state.failedRoles.map((f) => `${f.role} 失败(${f.error})`).join('；');
        return {
          recheckRoles: [],
          skippedRoles: [...state.skippedRoles, ...state.failedRoles.map((f) => f.role)],
          failedRoles: [],
          limitations: [...state.limitations, `部分主体降级跳过：${msg}`],
        };
      }
      const payload: InterruptPayload = {
        interrupt_id: `int_${Date.now()}`,
        thread_id: state.threadId ?? state.runId,
        run_id: state.runId,
        node_id: `R0_${state.failedRoles[0].role}`,
        kind: 'node_failure',
        summary: `主体分析受阻：${state.failedRoles.map((f) => `${f.role}: ${f.error}`).join('；')}`,
        options: ['retry_node', 'skip_degraded'],
        context: { failedRoles: state.failedRoles },
      };
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [stageNode('HITL_R0', 'HITL', 'hitl', '人工异常处理', 'suspended', { subtitle: '等待恢复指令' })],
        [stageEdge(`R0_${state.failedRoles[0].role}`, 'HITL_R0', 'hitl', { animated: true })],
      );
      if (state.threadId) {
        upsertRunIndex(host.dataHome, {
          run_id: state.runId,
          thread_id: state.threadId,
          as_of: state.asOf,
          mode: state.mode,
          status: 'suspended',
          last_stage: 'R0',
          interrupt: payload,
          updated_at: new Date().toISOString(),
        });
      }
      const cmd = interrupt(payload) as ResumeCommand;
      emitFormalTrace(cmd.action === 'skip_degraded' ? 'r0_gate_skip' : 'r0_gate_retry');
      emitTopologyPatch(state.onTopology, state.runId, [
        stageNode('HITL_R0', 'HITL', 'hitl', '人工异常处理', 'done', { subtitle: cmd.action }),
      ]);
      if (cmd.action === 'skip_degraded') {
        return {
          recheckRoles: [],
          skippedRoles: [...state.skippedRoles, ...state.failedRoles.map((f) => f.role)],
          failedRoles: [],
          limitations: [
            ...state.limitations,
            `人工确认跳过异常主体：${state.failedRoles.map((f) => f.role).join(', ')}`,
          ],
        };
      }
      return { recheckRoles: state.failedRoles.map((f) => f.role), failedRoles: [] };
    })
    .addNode('r1', async (state: PaperState) => {
      emitFormalTrace('r1');
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [stageNode('R1', 'R1', 'stage', '证据共享', 'running')],
        [
          stageEdge('R0_regulator', 'R1', 'data'),
          stageEdge('R0_institution', 'R1', 'data'),
          stageEdge('R0_investor', 'R1', 'data'),
        ],
      );
      const next = await host.stageR1(state);
      emitTopologyPatch(state.onTopology, state.runId, [
        stageNode('R1', 'R1', 'stage', '证据共享', 'done', {
          subtitle: `${next.sharedEvidence.length} 条证据`,
        }),
      ]);
      return next;
    })
    .addNode('r2', async (state: PaperState) => {
      emitFormalTrace('r2');
      if (!state.flags.enable_cross_validation) {
        emitTopologyPatch(
          state.onTopology,
          state.runId,
          [stageNode('R2', 'R2', 'stage', '交叉核验', 'skipped', { subtitle: '消融关闭' })],
          [stageEdge('R1', 'R2', 'data')],
        );
        return state;
      }
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [stageNode('R2', 'R2', 'stage', '交叉核验', 'running')],
        [stageEdge('R1', 'R2', 'data')],
      );
      const next = await host.stageR2(state);
      emitTopologyPatch(state.onTopology, state.runId, [
        stageNode('R2', 'R2', 'stage', '交叉核验', 'done', {
          subtitle: `${next.semanticChecks.length} 条核验`,
        }),
      ]);
      return next;
    })
    .addNode('r3', async (state: PaperState) => {
      emitFormalTrace('r3');
      if (!state.flags.enable_conflict_resolution) {
        emitTopologyPatch(
          state.onTopology,
          state.runId,
          [stageNode('R3', 'R3', 'stage', '分歧识别', 'skipped', { subtitle: '消融关闭' })],
          [stageEdge('R2', 'R3', 'data')],
        );
        return state;
      }
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [stageNode('R3', 'R3', 'stage', '分歧识别', 'running')],
        [stageEdge('R2', 'R3', 'data')],
      );
      const next = await host.stageR3(state);
      emitTopologyPatch(state.onTopology, state.runId, [
        stageNode('R3', 'R3', 'stage', '分歧识别', 'done', { subtitle: `${next.conflicts.length} 项分歧` }),
      ]);
      return next;
    })
    .addNode('r4', async (state: PaperState) => {
      emitFormalTrace('r4');
      if (!state.flags.enable_conflict_resolution) {
        emitTopologyPatch(
          state.onTopology,
          state.runId,
          [stageNode('R4', 'R4', 'stage', '协调处置', 'skipped', { subtitle: '消融关闭' })],
          [stageEdge('R3', 'R4', 'data')],
        );
        return state;
      }
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [stageNode('R4', 'R4', 'stage', '协调处置', 'running')],
        [
          stageEdge('R3', 'R4', 'data'),
          stageEdge('R4', 'R2', 'recompute', {
            label: '工具重算回边',
            animated: state.mode === 'collaborative',
          }),
        ],
      );
      const next = await host.stageR4(state);
      emitTopologyPatch(state.onTopology, state.runId, [
        stageNode('R4', 'R4', 'stage', '协调处置', 'done', { subtitle: '完成裁决' }),
      ]);
      return next;
    })
    .addNode('hitl_gate', async (state: PaperState) => {
      const unresolvedHigh = state.conflicts.filter(
        (c) => !c.resolved && (c.kind === 'fact' || c.resolved_by === 'unresolved'),
      );
      emitFormalTrace('env_conflicts', unresolvedHigh.length > 0 ? '1' : '0');
      const needGate =
        state.flags.hitl_policy === 'every_stage' ||
        (state.flags.hitl_policy === 'on_conflict_or_error' && unresolvedHigh.length > 0);
      if (!needGate) {
        emitFormalTrace('hitl_gate_pass');
        return {};
      }

      const payload: InterruptPayload = {
        interrupt_id: `int_${Date.now()}`,
        thread_id: state.threadId ?? state.runId,
        run_id: state.runId,
        node_id: 'R4',
        kind: 'conflict_arbitration',
        summary:
          unresolvedHigh.length > 0
            ? `存在 ${unresolvedHigh.length} 项高严重度未决分歧，等待人工裁决或点名补查`
            : '阶段闸门已挂起，请确认是否继续生成最终决策卡',
        options: ['resume', 'adopt_claim', 'request_recheck', 'override'],
        context: { unresolvedHigh },
      };
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [stageNode('HITL', 'HITL', 'hitl', '人工仲裁闸门', 'suspended', { subtitle: '等待裁决' })],
        [stageEdge('R4', 'HITL', 'hitl', { animated: true })],
      );
      if (state.threadId) {
        upsertRunIndex(host.dataHome, {
          run_id: state.runId,
          thread_id: state.threadId,
          as_of: state.asOf,
          mode: state.mode,
          status: 'suspended',
          last_stage: 'R4',
          interrupt: payload,
          updated_at: new Date().toISOString(),
        });
      }

      const cmd = interrupt(payload) as ResumeCommand;
      const recheckRole =
        cmd.action === 'request_recheck' &&
        cmd.target_role &&
        cmd.target_role !== 'single' &&
        cmd.target_role !== 'financing'
          ? cmd.target_role
          : null;
      if (recheckRole) emitFormalTrace('hitl_gate_recheck', recheckRole);
      else if (cmd.action === 'adopt_claim' || cmd.action === 'override') emitFormalTrace('hitl_gate_adopt');
      else emitFormalTrace('hitl_gate_resume');
      emitTopologyPatch(state.onTopology, state.runId, [
        stageNode('HITL', 'HITL', 'hitl', '人工仲裁闸门', 'done', { subtitle: cmd.note ?? cmd.action }),
      ]);
      if (recheckRole) {
        return { recheckRoles: [recheckRole] };
      }
      if (cmd.action === 'adopt_claim' || cmd.action === 'override') {
        const updatedConflicts = state.conflicts.map((c) =>
          !c.resolved
            ? {
                ...c,
                resolved: true,
                resolved_by: 'hitl' as const,
                resolution_note: cmd.note
                  ? `人工裁决：${cmd.note}`
                  : `人工采纳主张 ${cmd.adopted_claim_id ?? ''}`.trim(),
              }
            : c,
        );
        return { conflicts: updatedConflicts };
      }
      return {};
    })
    .addNode('regulatory_feedback', async (state: PaperState) => {
      emitFormalTrace('reg_feedback');
      if (!state.flags.enable_regulatory_feedback || state.mode !== 'collaborative') {
        return state;
      }
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [stageNode('REG_FB', 'R4', 'feedback', '监管反馈闭环', 'running')],
        [stageEdge('R4', 'REG_FB', 'feedback')],
      );
      const next = await host.stageRegulatoryFeedback(state);
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [stageNode('REG_FB', 'R4', 'feedback', '监管反馈闭环', 'done', { subtitle: '已更新协同约束' })],
        [stageEdge('REG_FB', 'R5', 'feedback')],
      );
      return next;
    })
    .addNode('r5', async (state: PaperState) => {
      emitFormalTrace('r5');
      emitTopologyPatch(
        state.onTopology,
        state.runId,
        [stageNode('R5', 'R5', 'stage', '交付核验', 'running')],
        [stageEdge('R4', 'R5', 'data')],
      );
      const next = await host.stageR5(state);
      emitTopologyPatch(state.onTopology, state.runId, [
        stageNode('R5', 'R5', 'stage', '交付核验', 'done', {
          subtitle: next.card ? `置信 ${next.card.confidence.toFixed(2)}` : '完成',
          metrics: next.card ? { confidence: next.card.confidence } : undefined,
        }),
      ]);
      return next;
    })
    .addNode('memory_writeback', async (state: PaperState) => {
      emitFormalTrace('memory_writeback');
      return host.stageMemoryWriteback(state);
    })
    .addEdge(START, 'mi')
    .addEdge('mi', 'memory')
    .addEdge('memory', 'r0_dispatch')
    .addEdge('r0_dispatch', 'r0_regulator')
    .addEdge('r0_dispatch', 'r0_institution')
    .addEdge('r0_dispatch', 'r0_investor')
    .addEdge(['r0_regulator', 'r0_institution', 'r0_investor'], 'r0_gate')
    .addConditionalEdges('r0_gate', (state: PaperState) =>
      state.recheckRoles.length > 0 ? 'r0_dispatch' : 'r1',
    )
    .addEdge('r1', 'r2')
    .addEdge('r2', 'r3')
    .addEdge('r3', 'r4')
    .addEdge('r4', 'hitl_gate')
    .addConditionalEdges('hitl_gate', (state: PaperState) =>
      state.recheckRoles.length > 0 ? 'r0_dispatch' : 'regulatory_feedback',
    )
    .addEdge('regulatory_feedback', 'r5')
    .addEdge('r5', 'memory_writeback')
    .addEdge('memory_writeback', END);

  return options.checkpointer ? graph.compile({ checkpointer: options.checkpointer }) : graph.compile();
}

export interface RunPaperGraphOptions {
  checkpointer?: BaseCheckpointSaver;
  threadId?: string;
  resumeCommand?: ResumeCommand;
}

function withRuntimeSink(
  host: PaperGraphHost,
  onEvent: RunInvestigationInput['onEvent'],
  onSnapshot: RunInvestigationInput['onSnapshot'],
  onRoleStream: RunInvestigationInput['onRoleStream'],
  onTopology: RunInvestigationInput['onTopology'],
  abortSignal: RunInvestigationInput['abortSignal'],
): PaperGraphHost {
  const wrap =
    <T extends unknown[], R>(fn: (state: PaperRunState, ...rest: T) => Promise<R>) =>
    (state: PaperRunState, ...rest: T): Promise<R> =>
      fn({ ...state, onEvent, onSnapshot, onRoleStream, onTopology, abortSignal }, ...rest);

  return {
    dataHome: host.dataHome,
    stageMi: wrap(host.stageMi.bind(host)),
    stageMemory: wrap(host.stageMemory.bind(host)),
    stageR0Role: wrap(host.stageR0Role.bind(host)),
    stageR1: wrap(host.stageR1.bind(host)),
    stageR2: wrap(host.stageR2.bind(host)),
    stageR3: wrap(host.stageR3.bind(host)),
    stageR4: wrap(host.stageR4.bind(host)),
    stageRegulatoryFeedback: wrap(host.stageRegulatoryFeedback.bind(host)),
    stageR5: wrap(host.stageR5.bind(host)),
    stageMemoryWriteback: wrap(host.stageMemoryWriteback.bind(host)),
  };
}

export type PaperGraphRunResult =
  | { status: 'completed'; card: DecisionCard }
  | { status: 'interrupted'; interrupt: InterruptPayload; runId: string; threadId: string };

/** 运行或从断点恢复论文轨道。 */
export async function runPaperGraph(
  host: PaperGraphHost,
  input: RunInvestigationInput,
  options: RunPaperGraphOptions = {},
): Promise<DecisionCard> {
  const res = await runPaperGraphInteractive(host, input, options);
  if (res.status === 'interrupted') {
    throw new Error(`研判已挂起等待人工介入：${res.interrupt.summary}`);
  }
  return res.card;
}

export async function runPaperGraphInteractive(
  host: PaperGraphHost,
  input: RunInvestigationInput,
  options: RunPaperGraphOptions = {},
): Promise<PaperGraphRunResult> {
  const graph = buildPaperGraph(
    withRuntimeSink(
      host,
      input.onEvent,
      input.onSnapshot,
      input.onRoleStream,
      input.onTopology,
      input.abortSignal,
    ),
    { checkpointer: options.checkpointer },
  );
  const config =
    options.checkpointer && options.threadId ? { configurable: { thread_id: options.threadId } } : undefined;

  const resumable = config ? await options.checkpointer?.getTuple(config) : undefined;
  let final: Record<string, unknown>;
  if (options.resumeCommand && config) {
    final = await graph.invoke(new Command({ resume: options.resumeCommand }), config);
  } else if (config) {
    if (resumable) {
      final = await graph.invoke(null, config);
    } else {
      emitFormalTrace('init', input.flags.hitl_policy ?? 'off');
      final = await graph.invoke(createInitialPaperState(input), config);
    }
  } else {
    emitFormalTrace('init', input.flags.hitl_policy ?? 'off');
    final = await graph.invoke(createInitialPaperState(input));
  }

  const intr = (final as { __interrupt__?: Array<{ value?: InterruptPayload }> }).__interrupt__;
  if (Array.isArray(intr) && intr.length > 0 && intr[0]?.value) {
    return {
      status: 'interrupted',
      interrupt: intr[0].value,
      runId: String(final.runId ?? ''),
      threadId: options.threadId ?? String(final.runId ?? ''),
    };
  }

  const card = final.card as DecisionCard | null | undefined;
  if (!card) {
    throw new Error('论文轨道未产出决策卡：R5 节点未写入 card。');
  }
  return { status: 'completed', card };
}
