import type {
  AgentDreamResult,
  AgentMessage,
  AgentSession,
  CardDelta,
  DecisionCard,
  LedgerStats,
  MonitorConfig,
  MonitorState,
  PendingAction,
} from '@cbr-maw/contracts';

export interface ResearchUnit {
  sessionId: string;
  asOf: string;
  pitStrict: boolean;
  recallScope: 'session' | 'domain' | 'global';
  workspaceDir: string;
  threadId: string;
  memoryNamespace: string;
  scope: { kind: 'domain' | 'asset' | 'region' | 'topic'; subjects: string[]; tags: string[] };
  situationSnapshotRef: string | null;
  focus: unknown;
}

export interface ChatRetryProgress {
  attempt: number;
  max_attempts: number;
  delay_ms: number;
  reason: string;
}

export interface ChatSessionEvent {
  session: AgentSession;
  run_id: string;
  assistant_id: string;
  user_message: AgentMessage;
}

export interface AgentDreamResponse extends Partial<AgentDreamResult> {
  window?: Record<string, unknown>;
  performance?: Record<string, unknown>;
  cases?: number;
  limitations?: string[];
  backfilled_days?: number;
  stats?: Record<string, unknown>;
}

export interface AgentRunSnapshot {
  run_id: string;
  session_id: string;
  phase: 'thinking' | 'tool' | 'answering' | 'retry' | 'waiting' | 'done' | 'stopped' | 'failed';
  status_text: string;
  started_at: number;
  user_message: AgentMessage;
  assistant_id: string;
  parts: AgentMessage['parts'];
  content: string;
  retry: ChatRetryProgress | null;
  error: string | null;
  pending_action: PendingAction | null;
}

export interface InvestigationSummary {
  run_id: string;
  as_of: string;
  campaign_id?: string;
  mode: string;
  risk_level: string;
  headline: string;
  created_at: string;
}

export interface MonitorSnapshotResponse {
  state: MonitorState;
  config: MonitorConfig;
  latest: DecisionCard | null;
  delta: CardDelta | null;
  ledger: { entries: Array<Record<string, unknown>>; stats: LedgerStats };
  events: Array<{ title: string; body: string; runId: string; level: string; ts: string }>;
  dataHome?: string;
}

export interface Annotation {
  id: string;
  run_id: string;
  target: 'card' | 'role' | 'evidence';
  target_id: string;
  text: string;
  author: string;
  created_at: string;
  quote?: string;
  anchor_id?: string;
  parent_id?: string;
  status?: 'open' | 'resolved';
}

export interface ReviewRecord {
  id: string;
  run_id: string;
  decision: 'approved' | 'rejected' | 'overridden';
  comment: string;
  reviewer: string;
  created_at: string;
}

export interface UploadMapping {
  file: string;
  series_id: string;
  rows: number;
  release_time_rule: string;
  mapping_basis?: string;
}

export interface UploadPreview {
  ok: boolean;
  upload_id?: string;
  file_name?: string;
  accepted?: UploadMapping[];
  rejected?: Array<{ file?: string; reason: string }>;
  error?: string;
}

export interface SeriesMeta {
  series_id: string;
  name?: string;
  unit?: string;
  frequency?: string;
}

export interface SituationDimension {
  value?: number;
  weight?: number | null;
  name?: string;
}

export interface SituationCoverage {
  tier: 'official' | 'reference' | 'insufficient';
  dimsCovered: number;
  dimsTotal: number;
  ratio: number;
  alertEligible: boolean;
  ledgerEligible: boolean;
  label: string;
  gaps: Array<{ dimension: string; reason: string; action: 'collect' | 'upload' }>;
}

export interface SituationHorizons {
  h5: number | null;
  h10: number | null;
  h20: number | null;
}

export interface SituationActorSnapshot {
  run_id: string;
  as_of: string;
  stale: boolean;
  cards: Array<{
    role: string;
    display_name: string;
    horizon_days: number;
    risk_level: string;
    action_label_zh: string;
    action_rationale: string;
    headline: string;
  }>;
}

export interface SituationTodo {
  kind: 'review' | 'conflict' | 'data';
  title: string;
  detail: string;
  run_id?: string;
}

export interface SituationOverview {
  cfsi?: {
    cfsi?: number;
    level?: string;
    percentile?: number;
    tau?: number;
    dims?: Record<string, SituationDimension>;
    missing_dims?: string[];
    limitations?: string[];
  } | null;
  history?: { rows?: Array<Record<string, unknown>> };
  latest?: DecisionCard | null;
  investigations?: InvestigationSummary[];
  coverage?: SituationCoverage | null;
  horizons?: SituationHorizons;
  horizon_diagnostics?: unknown;
  actor_snapshot?: SituationActorSnapshot | null;
  todos?: SituationTodo[];
  snapshot?: { snapshot_id: string; as_of: string; derived_from: string };
  error?: string;
}

export type BrainstormRole = 'proposer' | 'challenger' | 'devils_advocate' | 'moderator';

export interface BrainstormMessageView {
  id: string;
  thread_id: string;
  role: BrainstormRole;
  source_session: string;
  content: string;
  level: 'hypothesis';
  evidence_uris: string[];
  created_at: string;
}

export interface BrainstormThreadView {
  id: string;
  topic: string;
  as_of: string;
  pit_strict: boolean;
  max_turns: number;
  max_tokens: number;
  turns: number;
  tokens_used: number;
  messages: BrainstormMessageView[];
  status: 'open' | 'closed';
}

export interface ValidationMetric {
  key: string;
  label: string;
  value: number | null;
  ci_low: number | null;
  ci_high: number | null;
  p_value: number | null;
  n: number;
  unit: 'ratio' | 'count' | 'score' | 'days';
  significant: boolean | null;
  positives?: number;
  horizon?: number;
  note?: string | null;
}

export interface ValidationGroup {
  note?: string;
  metrics: ValidationMetric[];
}

export interface ResearchWarningPerformance {
  status: 'ok' | 'not_connected';
  reason: string | null;
  method?: string;
  model_version?: string;
  label_rule?: string;
  label_threshold?: number | null;
  eval_dates_used?: number;
  n_skipped?: number;
  metrics: ValidationMetric[];
  limitations?: string[];
}

export interface CrisisHorizon {
  h: number;
  dayOffset: number;
  level: string | null;
  reachedHigh: boolean | null;
}

export interface CrisisRow {
  campaign_id: string;
  title: string;
  as_of: string;
  baseline: { level: string; cfsi: number } | null;
  first_warning_day: string | null;
  lead_time_days: number | null;
  hit: boolean | null;
  max_probability: number | null;
  horizons: CrisisHorizon[];
  unavailable_reason?: string;
}

export interface ResearchValidation {
  generated_at: string;
  snapshot: { snapshot_id: string; as_of: string; derived_from: string };
  snapshot_hash: string;
  configuration: {
    sample_start: string | null;
    sample_end: string | null;
    eval_dates: string[];
    eval_date_count: number;
    horizons: number[];
    label_rule: string;
    threshold_rule: string;
    model_version: string;
    llm_version: string;
    cost_weights: Record<string, string>;
  };
  warning_performance: ResearchWarningPerformance;
  credibility: ValidationGroup;
  decision_value: ValidationGroup;
  crises: CrisisRow[];
  crisis_summary: {
    total: number;
    available: number;
    predicted_high: number;
    hits: number;
    hit_rate: number | null;
    hit_rate_ci: [number, number] | null;
    note: string;
    status?: 'not_connected' | 'ok';
    reason?: string;
  };
  baselines: Array<{
    group: string;
    arm: string;
    metric: string;
    value: number | null;
    ci_low: number | null;
    ci_high: number | null;
    p_value: number | null;
    n: number;
    note: string | null;
  }>;
  limitations: string[];
}

export interface CrisisSeriesRow {
  as_of?: string;
  cfsi?: number;
  level?: string;
  tau?: number;
  [key: string]: unknown;
}

export interface CrisisSeriesResponse {
  campaign_id: string;
  title: string;
  as_of: string;
  window_start: string;
  window_end: string;
  rows: CrisisSeriesRow[];
  error?: string;
}
