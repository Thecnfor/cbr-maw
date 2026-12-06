import crypto from 'node:crypto';
import {
  type AblationFlags,
  AblationFlagsSchema,
  type AnalysisMode,
  type ConflictRecord,
  type DecisionCard,
  type EvidenceItem,
  type RiskLevel,
  type RoleRiskCard,
  type RoleStreamEvent,
  type RunEvent,
  type SemanticCheck,
  type StageSnapshot,
} from '@cbr-maw/contracts';
import { Annotation } from '@langchain/langgraph';
import type { CoverageAssessment } from '../research/coverage.js';
import type { RunInvestigationInput } from './orchestrator.js';
import type { TopologySink } from './topology-emitter.js';

export interface HorizonProbs {
  h5: number | null;
  h10: number | null;
  h20: number | null;
}

export interface RoleFailureRecord {
  role: 'regulator' | 'institution' | 'investor';
  error: string;
}

/** 论文轨道运行态：X-AlertAgent + R0–R5 全链路累加器。 */
export interface PaperRunState {
  runId: string;
  threadId?: string;
  started: number;
  asOf: string;
  campaignId?: string;
  mode: AnalysisMode;
  flags: AblationFlags;
  onEvent?: (ev: RunEvent) => void;
  onSnapshot?: (snap: StageSnapshot) => void;
  onRoleStream?: (ev: RoleStreamEvent) => void;
  onTopology?: TopologySink;
  abortSignal?: AbortSignal;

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
  failedRoles: RoleFailureRecord[];
  skippedRoles: Array<'regulator' | 'institution' | 'investor'>;
  reflections: Record<string, { llr?: string; hlr?: string }>;
  recheckRoles: Array<'regulator' | 'institution' | 'investor'>;

  sharedEvidence: EvidenceItem[];
  semanticChecks: SemanticCheck[];
  conflicts: ConflictRecord[];
  card: DecisionCard | null;
}

const mergeEvidence = (left: Map<string, EvidenceItem>, right: Map<string, EvidenceItem>) => {
  const next = new Map(left);
  for (const [k, v] of right.entries()) next.set(k, v);
  return next;
};

const mergeRoleCards = (left: RoleRiskCard[], right: RoleRiskCard[]) => {
  const byRole = new Map<string, RoleRiskCard>();
  for (const c of left) byRole.set(c.role, c);
  for (const c of right) byRole.set(c.role, c);
  const order = ['regulator', 'institution', 'investor', 'financing', 'single'];
  return [...byRole.values()].sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
};

export const PaperStateAnnotation = Annotation.Root({
  runId: Annotation<string>,
  threadId: Annotation<string | undefined>,
  started: Annotation<number>,
  asOf: Annotation<string>,
  campaignId: Annotation<string | undefined>,
  mode: Annotation<AnalysisMode>,
  flags: Annotation<AblationFlags>,
  onEvent: Annotation<((ev: RunEvent) => void) | undefined>,
  onSnapshot: Annotation<((snap: StageSnapshot) => void) | undefined>,
  onRoleStream: Annotation<((ev: RoleStreamEvent) => void) | undefined>,
  onTopology: Annotation<TopologySink | undefined>,
  abortSignal: Annotation<AbortSignal | undefined>,
  evidencePool: Annotation<Map<string, EvidenceItem>>({ reducer: mergeEvidence, default: () => new Map() }),
  limitations: Annotation<string[]>({
    reducer: (a, b) => [...new Set([...a, ...b])],
    default: () => [],
  }),
  permissionViolations: Annotation<number>({ reducer: (a, b) => Math.max(a, b), default: () => 0 }),
  cfsiValue: Annotation<number | null>,
  cfsiPercentile: Annotation<number | null>,
  cfsiLevel: Annotation<RiskLevel | null>,
  coverage: Annotation<CoverageAssessment | null>,
  horizonProbs: Annotation<HorizonProbs>,
  drivers: Annotation<Array<Record<string, unknown>>>,
  modalityContrib: Annotation<Record<string, unknown>>,
  memoryHits: Annotation<number>,
  roleCards: Annotation<RoleRiskCard[]>({ reducer: mergeRoleCards, default: () => [] }),
  failedRoles: Annotation<RoleFailureRecord[]>,
  skippedRoles: Annotation<Array<'regulator' | 'institution' | 'investor'>>,
  reflections: Annotation<Record<string, { llr?: string; hlr?: string }>>({
    reducer: (a, b) => ({ ...a, ...b }),
    default: () => ({}),
  }),
  recheckRoles: Annotation<Array<'regulator' | 'institution' | 'investor'>>,
  sharedEvidence: Annotation<EvidenceItem[]>,
  semanticChecks: Annotation<SemanticCheck[]>,
  conflicts: Annotation<ConflictRecord[]>,
  card: Annotation<DecisionCard | null>,
});

export type PaperState = typeof PaperStateAnnotation.State;

export interface PaperGraphHost {
  dataHome: string;
  stageMi(state: PaperRunState): Promise<PaperRunState>;
  stageMemory(state: PaperRunState): Promise<PaperRunState>;
  stageR0Role(
    state: PaperRunState,
    role: 'regulator' | 'institution' | 'investor',
  ): Promise<Partial<PaperRunState>>;
  stageR1(state: PaperRunState): Promise<PaperRunState>;
  stageR2(state: PaperRunState): Promise<PaperRunState>;
  stageR3(state: PaperRunState): Promise<PaperRunState>;
  stageR4(state: PaperRunState): Promise<PaperRunState>;
  stageRegulatoryFeedback(state: PaperRunState): Promise<PaperRunState>;
  stageR5(state: PaperRunState): Promise<PaperRunState>;
  stageMemoryWriteback(state: PaperRunState): Promise<PaperRunState>;
}

export function createInitialPaperState(input: RunInvestigationInput): PaperRunState {
  const flags = AblationFlagsSchema.parse(input.flags);
  return {
    runId: `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    threadId: input.threadId,
    started: Date.now(),
    asOf: input.asOf,
    campaignId: input.campaignId,
    mode: flags.mode,
    flags,
    onEvent: input.onEvent,
    onSnapshot: input.onSnapshot,
    onRoleStream: input.onRoleStream,
    onTopology: input.onTopology,
    abortSignal: input.abortSignal,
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
    failedRoles: [],
    skippedRoles: [],
    reflections: {},
    recheckRoles: [],
    sharedEvidence: [],
    semanticChecks: [],
    conflicts: [],
    card: null,
  };
}
