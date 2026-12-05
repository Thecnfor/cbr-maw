import crypto from 'node:crypto';
import type {
  AblationFlags,
  AnalysisMode,
  ConflictRecord,
  DecisionCard,
  EvidenceItem,
  RiskLevel,
  RoleRiskCard,
  RunEvent,
  SemanticCheck,
} from '@cbr-maw/contracts';
import { Annotation, type BaseCheckpointSaver, END, START, StateGraph } from '@langchain/langgraph';
import type { CoverageAssessment } from '../research/coverage.js';
import type { RunInvestigationInput } from './orchestrator.js';

/**
 * 论文与风控轨道的 R0–R5 `StateGraph`（harness-redesign §6.2）。
 *
 * 迁移原则：
 * - **零黑盒 Prompt**：图节点只做确定性编排与既有阶段逻辑，不引入任何新的 LLM 分支；
 * - **状态显式流转**：每个节点接收完整 `PaperRunState` 并返回新的完整状态，
 *   所有通道均为 LastValue（整体替换），避免累加型 reducer 造成重复计数；
 * - **可插拔宿主**：节点逻辑由 `PaperGraphHost` 提供（`InvestigationOrchestrator` 实现），
 *   图本身只负责拓扑与状态流转，便于离线重放、消融与单测替换。
 *
 * 拓扑：`mi → memory → r0 → r1 → r2 → r3 → r4 → r5`，与论文消融的 R0–R5 语义一一对应。
 */

export interface HorizonProbs {
  h5: number | null;
  h10: number | null;
  h20: number | null;
}

/** 论文轨道运行态：R0–R5 各阶段的全部累加器。 */
export interface PaperRunState {
  runId: string;
  started: number;
  asOf: string;
  campaignId?: string;
  mode: AnalysisMode;
  flags: AblationFlags;
  onEvent?: (ev: RunEvent) => void;

  /** 共享证据池（MI 信号 + R0 各主体取证）。 */
  evidencePool: Map<string, EvidenceItem>;
  limitations: string[];
  permissionViolations: number;

  cfsiValue: number | null;
  cfsiPercentile: number | null;
  cfsiLevel: RiskLevel | null;
  coverage: CoverageAssessment | null;
  horizonProbs: HorizonProbs;
  drivers: Array<Record<string, unknown>>;
  modalityContrib: Record<string, unknown>;

  memoryHits: number;

  roleCards: RoleRiskCard[];
  /** R1 显式证据共享：进入交叉验证的证据包快照。 */
  sharedEvidence: EvidenceItem[];
  semanticChecks: SemanticCheck[];
  conflicts: ConflictRecord[];

  card: DecisionCard | null;
}

export const PaperStateAnnotation = Annotation.Root({
  runId: Annotation<string>,
  started: Annotation<number>,
  asOf: Annotation<string>,
  campaignId: Annotation<string | undefined>,
  mode: Annotation<AnalysisMode>,
  flags: Annotation<AblationFlags>,
  onEvent: Annotation<((ev: RunEvent) => void) | undefined>,
  evidencePool: Annotation<Map<string, EvidenceItem>>,
  limitations: Annotation<string[]>,
  permissionViolations: Annotation<number>,
  cfsiValue: Annotation<number | null>,
  cfsiPercentile: Annotation<number | null>,
  cfsiLevel: Annotation<RiskLevel | null>,
  coverage: Annotation<CoverageAssessment | null>,
  horizonProbs: Annotation<HorizonProbs>,
  drivers: Annotation<Array<Record<string, unknown>>>,
  modalityContrib: Annotation<Record<string, unknown>>,
  memoryHits: Annotation<number>,
  roleCards: Annotation<RoleRiskCard[]>,
  sharedEvidence: Annotation<EvidenceItem[]>,
  semanticChecks: Annotation<SemanticCheck[]>,
  conflicts: Annotation<ConflictRecord[]>,
  card: Annotation<DecisionCard | null>,
});

export type PaperState = typeof PaperStateAnnotation.State;

/**
 * 图节点所需的宿主能力：由 `InvestigationOrchestrator` 实现。
 * 图只依赖阶段方法，不接触编排器内部字段，便于替换与单测。
 */
export interface PaperGraphHost {
  stageMi(state: PaperRunState): Promise<PaperRunState>;
  stageMemory(state: PaperRunState): Promise<PaperRunState>;
  stageR0(state: PaperRunState): Promise<PaperRunState>;
  stageR1(state: PaperRunState): Promise<PaperRunState>;
  stageR2(state: PaperRunState): Promise<PaperRunState>;
  stageR3(state: PaperRunState): Promise<PaperRunState>;
  stageR4(state: PaperRunState): Promise<PaperRunState>;
  stageR5(state: PaperRunState): Promise<PaperRunState>;
}

/** 构造论文轨道初始状态（runId 在此生成，与迁移前保持一致）。 */
export function createInitialPaperState(input: RunInvestigationInput): PaperRunState {
  return {
    runId: `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    started: Date.now(),
    asOf: input.asOf,
    campaignId: input.campaignId,
    mode: input.flags.mode,
    flags: input.flags,
    onEvent: input.onEvent,
    evidencePool: new Map<string, EvidenceItem>(),
    limitations: [],
    permissionViolations: 0,
    cfsiValue: null,
    cfsiPercentile: null,
    cfsiLevel: null,
    coverage: null,
    horizonProbs: { h5: null, h10: null, h20: null },
    drivers: [],
    modalityContrib: {},
    memoryHits: 0,
    roleCards: [],
    sharedEvidence: [],
    semanticChecks: [],
    conflicts: [],
    card: null,
  };
}

export interface PaperGraphOptions {
  /** 可选：LangGraph Checkpointer；传入后每个 superstep 都会落检查点。 */
  checkpointer?: BaseCheckpointSaver;
}

/** 论文轨道 R0–R5 拓扑。 */
export function buildPaperGraph(host: PaperGraphHost, options: PaperGraphOptions = {}) {
  const graph = new StateGraph(PaperStateAnnotation)
    .addNode('mi', (state: PaperState) => host.stageMi(state))
    .addNode('memory', (state: PaperState) => host.stageMemory(state))
    .addNode('r0', (state: PaperState) => host.stageR0(state))
    .addNode('r1', (state: PaperState) => host.stageR1(state))
    .addNode('r2', (state: PaperState) => host.stageR2(state))
    .addNode('r3', (state: PaperState) => host.stageR3(state))
    .addNode('r4', (state: PaperState) => host.stageR4(state))
    .addNode('r5', (state: PaperState) => host.stageR5(state))
    .addEdge(START, 'mi')
    .addEdge('mi', 'memory')
    .addEdge('memory', 'r0')
    .addEdge('r0', 'r1')
    .addEdge('r1', 'r2')
    .addEdge('r2', 'r3')
    .addEdge('r3', 'r4')
    .addEdge('r4', 'r5')
    .addEdge('r5', END);

  return options.checkpointer ? graph.compile({ checkpointer: options.checkpointer }) : graph.compile();
}

export interface RunPaperGraphOptions {
  checkpointer?: BaseCheckpointSaver;
  /**
   * 断点续跑线程 ID。存在该线程的检查点时从最后一个完成的节点继续，
   * 而不是重新执行 mi → r0。
   */
  threadId?: string;
}

/**
 * 检查点会丢运行期回调（函数不可序列化）。续跑时在每个节点入口重新注入
 * `onEvent`，保证重启后的阶段仍然能推送过程事件；`runId` 等可序列化状态
 * 由检查点恢复，两者互不覆盖。
 */
function withRuntimeSink(host: PaperGraphHost, onEvent: RunInvestigationInput['onEvent']): PaperGraphHost {
  if (!onEvent) return host;
  const wrap =
    (stage: (state: PaperRunState) => Promise<PaperRunState>) =>
    (state: PaperRunState): Promise<PaperRunState> =>
      stage({ ...state, onEvent });
  return {
    stageMi: wrap(host.stageMi.bind(host)),
    stageMemory: wrap(host.stageMemory.bind(host)),
    stageR0: wrap(host.stageR0.bind(host)),
    stageR1: wrap(host.stageR1.bind(host)),
    stageR2: wrap(host.stageR2.bind(host)),
    stageR3: wrap(host.stageR3.bind(host)),
    stageR4: wrap(host.stageR4.bind(host)),
    stageR5: wrap(host.stageR5.bind(host)),
  };
}

/** 运行论文轨道并返回最终决策卡；给定 threadId 时支持按阶段断点续跑。 */
export async function runPaperGraph(
  host: PaperGraphHost,
  input: RunInvestigationInput,
  options: RunPaperGraphOptions = {},
): Promise<DecisionCard> {
  const graph = buildPaperGraph(withRuntimeSink(host, input.onEvent), {
    checkpointer: options.checkpointer,
  });
  const config =
    options.checkpointer && options.threadId ? { configurable: { thread_id: options.threadId } } : undefined;

  // 有检查点就用 `null` 输入续跑（LangGraph 会跳过已完成的节点）；
  // 没有则按正常路径从初始状态开始。
  const resumable = config ? await options.checkpointer?.getTuple(config) : undefined;
  const final = config
    ? resumable
      ? await graph.invoke(null, config)
      : await graph.invoke(createInitialPaperState(input), config)
    : await graph.invoke(createInitialPaperState(input));

  if (!final.card) {
    throw new Error('论文轨道未产出决策卡：R5 节点未写入 card。');
  }
  return final.card;
}
