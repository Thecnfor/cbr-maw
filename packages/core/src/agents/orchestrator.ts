import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AblationFlags,
  DecisionCard,
  HarnessFingerprint,
  ResumeCommand,
  RoleId,
  RoleStreamEvent,
  RunEvent,
  StageSnapshot,
} from '@cbr-maw/contracts';
import { JsonlCheckpointSaver } from '../harness/jsonl-checkpointer.js';
import type { DecisionPort } from '../llm/decision-port.js';
import type { SlotRouter } from '../llm/slot-router.js';
import { loadRegistry, type PromptRegistry } from '../prompts/registry.js';
import type { SidecarSupervisor } from '../sidecar/supervisor.js';
import { PermissionGate, type RolePolicy } from './gate/permission-gate.js';
import { runStageMemory, runStageMi } from './mi-memory-stages.js';
import {
  type PaperGraphHost,
  type PaperGraphRunResult,
  type PaperRunState,
  runPaperGraph,
  runPaperGraphInteractive,
} from './paper-graph.js';
import { runStageR2, runStageR3, runStageR4, runStageR5 } from './r2-r5-stages.js';
import { branchCheckpointFile, upsertRunIndex } from './steering-store.js';
import type { TopologySink } from './topology-emitter.js';
import { ROLE_ZH, runXAlertRole, type SubjectRole } from './x-alert-role.js';

export interface OrchestratorDeps {
  kernel: SidecarSupervisor;
  router: SlotRouter;
  rolesConfig: { roles: Record<string, RolePolicy>; orchestration: Record<string, number> };
  promptsDir: string;
  dataHome: string;
  decisionPort?: DecisionPort;
  fingerprint?: HarnessFingerprint;
  trajectory?: import('../evaluation/trajectory.js').TrajectoryRecorder;
}

export interface RunInvestigationInput {
  asOf: string;
  campaignId?: string;
  flags: Partial<AblationFlags> & { mode: AblationFlags['mode'] };
  onEvent?: (ev: RunEvent) => void;
  onSnapshot?: (snap: StageSnapshot) => void;
  onRoleStream?: (ev: RoleStreamEvent) => void;
  onTopology?: TopologySink;
  abortSignal?: AbortSignal;
  threadId?: string;
  resumeCommand?: ResumeCommand;
}

export class InvestigationStoppedError extends Error {
  constructor(message = '研判已停止') {
    super(message);
    this.name = 'InvestigationStoppedError';
  }
}

export class InvestigationOrchestrator implements PaperGraphHost {
  readonly dataHome: string;
  private readonly gate: PermissionGate;
  private readonly registry: PromptRegistry;
  private paperCheckpointer: JsonlCheckpointSaver | null = null;

  constructor(private readonly deps: OrchestratorDeps) {
    this.dataHome = deps.dataHome;
    this.gate = new PermissionGate(deps.rolesConfig.roles);
    this.registry = loadRegistry(deps.promptsDir);
  }

  getCheckpointDir(): string {
    return path.join(this.deps.dataHome, 'agent', 'checkpoints', 'paper');
  }

  private getPaperCheckpointer(): JsonlCheckpointSaver {
    this.paperCheckpointer ??= new JsonlCheckpointSaver({
      dir: this.getCheckpointDir(),
    });
    return this.paperCheckpointer;
  }

  private emit(
    onEvent: ((ev: RunEvent) => void) | undefined,
    runId: string,
    stage: RunEvent['stage'],
    kind: RunEvent['kind'],
    message: string,
    role?: RoleId,
    detail?: Record<string, unknown>,
  ) {
    onEvent?.({
      ts: new Date().toISOString(),
      run_id: runId,
      stage,
      kind,
      message,
      role,
      detail,
    });
  }

  private emitSnapshot(
    state: PaperRunState,
    stage: StageSnapshot['stage'],
    extra: Partial<Omit<StageSnapshot, 'run_id' | 'stage' | 'ts'>> = {},
  ): void {
    state.onSnapshot?.({
      run_id: state.runId,
      stage,
      ts: new Date().toISOString(),
      status: 'done',
      ...extra,
    });
  }

  private assertNotAborted(state: PaperRunState): void {
    if (state.abortSignal?.aborted) throw new InvestigationStoppedError();
  }

  async run(input: RunInvestigationInput): Promise<DecisionCard> {
    if (!input.threadId) return runPaperGraph(this, input);
    return runPaperGraph(this, input, {
      checkpointer: this.getPaperCheckpointer(),
      threadId: input.threadId,
      resumeCommand: input.resumeCommand,
    });
  }

  async runInteractive(input: RunInvestigationInput): Promise<PaperGraphRunResult> {
    const threadId = input.threadId ?? `thr_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const nextInput = { ...input, threadId };
    upsertRunIndex(this.dataHome, {
      run_id: threadId,
      thread_id: threadId,
      as_of: input.asOf,
      mode: input.flags.mode,
      status: 'running',
      last_stage: 'MI',
      updated_at: new Date().toISOString(),
    });

    try {
      const result = await runPaperGraphInteractive(this, nextInput, {
        checkpointer: this.getPaperCheckpointer(),
        threadId,
        resumeCommand: input.resumeCommand,
      });
      if (result.status === 'completed') {
        upsertRunIndex(this.dataHome, {
          run_id: result.card.run_id,
          thread_id: threadId,
          as_of: input.asOf,
          mode: input.flags.mode,
          status: 'completed',
          last_stage: 'R5',
          updated_at: new Date().toISOString(),
        });
      }
      return result;
    } catch (err) {
      const stopped = err instanceof InvestigationStoppedError;
      upsertRunIndex(this.dataHome, {
        run_id: threadId,
        thread_id: threadId,
        as_of: input.asOf,
        mode: input.flags.mode,
        status: stopped ? 'suspended' : 'failed',
        last_stage: 'ERROR',
        updated_at: new Date().toISOString(),
      });
      throw err;
    }
  }

  /** 从已有检查点分叉出新 threadId（并重置 checkpointer 缓存以便加载新文件）。 */
  branchThread(sourceThreadId: string, upToCheckpointId?: string): string {
    const targetThreadId = `thr_branch_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    const ok = branchCheckpointFile({
      checkpointDir: this.getCheckpointDir(),
      sourceThreadId,
      targetThreadId,
      upToCheckpointId,
    });
    if (!ok) {
      throw new Error(`未找到线程 ${sourceThreadId} 的检查点记录，无法分叉`);
    }
    this.paperCheckpointer = null;
    return targetThreadId;
  }

  async stageMi(state: PaperRunState): Promise<PaperRunState> {
    return runStageMi({ ...this.stageContext(), kernel: this.deps.kernel }, state);
  }

  async stageMemory(state: PaperRunState): Promise<PaperRunState> {
    return runStageMemory({ ...this.stageContext(), kernel: this.deps.kernel }, state);
  }

  async stageR0Role(state: PaperRunState, role: SubjectRole): Promise<Partial<PaperRunState>> {
    this.assertNotAborted(state);
    this.emit(state.onEvent, state.runId, 'R0', 'stage_start', `启动${ROLE_ZH[role]}自主分析`, role);
    try {
      const res = await runXAlertRole(
        {
          kernel: this.deps.kernel,
          router: this.deps.router,
          gate: this.gate,
          registry: this.registry,
          rolesConfig: this.deps.rolesConfig,
          trajectory: this.deps.trajectory,
          emit: this.emit.bind(this),
          assertNotAborted: this.assertNotAborted.bind(this),
          onTopology: state.onTopology,
        },
        state,
        role,
      );
      const evidenceMap = new Map<string, (typeof res.evidence)[number]>();
      for (const item of res.evidence) evidenceMap.set(item.evidence_id, item);

      return {
        roleCards: [res.card],
        evidencePool: evidenceMap,
        permissionViolations: state.permissionViolations + res.permissionViolations,
        reflections: {
          [role]: { llr: res.llrSummary, hlr: res.hlrSummary },
        },
      };
    } catch (err) {
      if (err instanceof InvestigationStoppedError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      this.emit(state.onEvent, state.runId, 'R0', 'error', `${ROLE_ZH[role]}分析失败：${msg}`, role);
      return {
        failedRoles: [...state.failedRoles, { role, error: msg }],
      };
    }
  }

  async stageR1(state: PaperRunState): Promise<PaperRunState> {
    const { runId, onEvent } = state;
    this.assertNotAborted(state);
    this.emit(onEvent, runId, 'R1', 'stage_start', '汇总证据池，形成共享证据包');
    const sharedEvidence = [...state.evidencePool.values()];
    this.emit(onEvent, runId, 'R1', 'stage_end', `共享证据包 ${sharedEvidence.length} 条`);
    this.emitSnapshot(state, 'R1', {
      shared_evidence: sharedEvidence,
      role_cards: state.roleCards,
      summary: `共享证据包 ${sharedEvidence.length} 条`,
    });
    return { ...state, sharedEvidence };
  }

  private stageContext() {
    return {
      decisionPort: this.deps.decisionPort,
      rolesConfig: this.deps.rolesConfig,
      dataHome: this.deps.dataHome,
      fingerprint: this.deps.fingerprint,
      emit: this.emit.bind(this),
      emitSnapshot: this.emitSnapshot.bind(this),
      assertNotAborted: this.assertNotAborted.bind(this),
    };
  }

  async stageR2(state: PaperRunState): Promise<PaperRunState> {
    return runStageR2(this.stageContext(), state);
  }

  async stageR3(state: PaperRunState): Promise<PaperRunState> {
    return runStageR3(this.stageContext(), state);
  }

  async stageR4(state: PaperRunState): Promise<PaperRunState> {
    return runStageR4(this.stageContext(), state);
  }

  async stageRegulatoryFeedback(state: PaperRunState): Promise<PaperRunState> {
    const reg = state.roleCards.find((c) => c.role === 'regulator');
    if (!reg) return state;
    const note = `监管反馈闭环：基于监管主体（${reg.risk_level} / ${reg.action_label_zh}）约束协同更新主体策略边界`;
    this.emit(state.onEvent, state.runId, 'R4', 'verdict', note, 'regulator');
    return {
      ...state,
      limitations: [...state.limitations, note],
    };
  }

  async stageR5(state: PaperRunState): Promise<PaperRunState> {
    return runStageR5(this.stageContext(), state);
  }

  async stageMemoryWriteback(state: PaperRunState): Promise<PaperRunState> {
    if (!state.flags.enable_mi_memory || !state.flags.enable_hlr_reflection || !state.card) {
      return state;
    }
    try {
      const memDir = path.join(this.deps.dataHome, 'memory');
      fs.mkdirSync(memDir, { recursive: true });
      const record = {
        run_id: state.card.run_id,
        as_of: state.asOf,
        risk_level: state.card.risk_level,
        reflections: state.reflections,
        created_at: new Date().toISOString(),
      };
      fs.appendFileSync(path.join(memDir, 'hlr_reflections.jsonl'), `${JSON.stringify(record)}\n`, 'utf8');
    } catch {
      /* 反思写回失败不阻断已产出的决策卡 */
    }
    return state;
  }
}
