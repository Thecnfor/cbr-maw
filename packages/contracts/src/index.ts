import { z } from 'zod';

export const CONTRACT_VERSION = '2.0.0';
export const A2UI_PROTOCOL_VERSION = 'a2ui/0.9-cbr';

export const TOOL_NAMES = [
  'risk_measure',
  'systemic_risk',
  'capital_flow',
  'funding_cost',
  'scenario',
  'forecast',
  'knowledge_search',
  'dimension_dispersion',
  'capital_linkage',
] as const;

export type ToolName = (typeof TOOL_NAMES)[number];

export const RoleIdSchema = z.enum([
  'regulator',
  'institution',
  'financing',
  'investor',
  'crossValidator',
  'single',
]);
export type RoleId = z.infer<typeof RoleIdSchema>;

export const SubjectActionSchema = z.enum([
  'In',
  'Watch',
  'Out',
  'Discount',
  'Hedge',
  'Equilibrium',
  'Buy',
  'Hold',
  'Sell',
]);
export type SubjectAction = z.infer<typeof SubjectActionSchema>;

export const RiskLevelSchema = z.enum(['low', 'medium', 'high', 'critical']);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const AnalysisModeSchema = z.enum(['collaborative', 'independent', 'single']);
export type AnalysisMode = z.infer<typeof AnalysisModeSchema>;

export const MarketColorConventionSchema = z.enum(['cn', 'intl', 'mono']);
export type MarketColorConvention = z.infer<typeof MarketColorConventionSchema>;

export const SourceStateSchema = z.enum([
  'reachable',
  'need_auth',
  'need_login',
  'restricted',
  'unreachable',
  'stale',
  // 从未探测/抓取过。必须与 unreachable 区分：后者是“探测失败”，前者是“未检测”。
  'unknown',
]);
export type SourceState = z.infer<typeof SourceStateSchema>;

export const ClaimTypeSchema = z.enum(['numeric', 'text', 'directional']);
export type ClaimType = z.infer<typeof ClaimTypeSchema>;

export const EvidenceKindSchema = z.enum(['tool', 'kb', 'signal']);
export type EvidenceKind = z.infer<typeof EvidenceKindSchema>;

export const EvidenceItemSchema = z.object({
  evidence_id: z.string(),
  kind: EvidenceKindSchema,
  tool: z.string().optional(),
  version: z.string().optional(),
  value: z.number().nullable().optional(),
  unit: z.string().optional(),
  as_of: z.string(),
  inputs_hash: z.string().optional(),
  hash: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  title: z.string().optional(),
  source: z.string().optional(),
  published_at: z.string().optional(),
  locator: z.string().optional(),
  excerpt: z.string().optional(),
});
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;

export const ClaimSchema = z.object({
  claim_id: z.string(),
  role: RoleIdSchema,
  claim_type: ClaimTypeSchema,
  subject: z.string(),
  text: z.string(),
  value: z.number().nullable().optional(),
  unit: z.string().nullable().optional(),
  direction: z.enum(['up', 'down', 'flat', 'none']).nullable().optional(),
  evidence_ids: z.array(z.string()),
  confidence: z.number().min(0).max(1),
  status: z.enum(['verified', 'conflicted', 'unverified', 'rejected']).default('verified'),
});
export type Claim = z.infer<typeof ClaimSchema>;

export const RoleRiskCardSchema = z.object({
  role: RoleIdSchema,
  display_name: z.string(),
  horizon_days: z.number(),
  risk_level: RiskLevelSchema,
  recommended_action: SubjectActionSchema,
  action_label_zh: z.string(),
  action_rationale: z.string(),
  action_revised: z
    .object({
      from: SubjectActionSchema,
      to: SubjectActionSchema,
      reason: z.string(),
    })
    .optional(),
  headline: z.string(),
  claims: z.array(ClaimSchema),
  draft_claims_total: z.number(),
  draft_claims_rejected: z.number(),
  tool_calls_count: z.number(),
  tokens_used: z.number(),
  latency_ms: z.number(),
  degraded: z.boolean().default(false),
  degraded_reason: z.string().optional(),
});
export type RoleRiskCard = z.infer<typeof RoleRiskCardSchema>;

export const ConflictKindSchema = z.enum(['fact', 'directional', 'preference', 'modality_conflict']);
export type ConflictKind = z.infer<typeof ConflictKindSchema>;

export const ConflictRecordSchema = z.object({
  conflict_id: z.string(),
  kind: ConflictKindSchema,
  topic: z.string(),
  roles_involved: z.array(RoleIdSchema),
  positions: z.record(z.string(), z.string()),
  resolved: z.boolean(),
  resolved_by: z.enum(['tool_recompute', 'evidence_grade', 'hitl', 'preserved_preference', 'unresolved']),
  resolution_note: z.string(),
});
export type ConflictRecord = z.infer<typeof ConflictRecordSchema>;

export const SemanticCheckSchema = z.object({
  claim_id: z.string(),
  // undecided = 裁判不可用或低置信度，交人工审核；绝不自动视为 confirmed。
  verdict: z.enum(['confirmed', 'refuted', 'uncertain', 'undecided']),
  confidence: z.number().nullable(),
  rationale: z.string(),
  judge_available: z.boolean(),
});
export type SemanticCheck = z.infer<typeof SemanticCheckSchema>;

export const LossBreakdownSchema = z.object({
  per_subject_action_loss: z.record(z.string(), z.number()),
  weighted_action_loss: z.number(),
  unresolved_conflict_penalty: z.number(),
  jev_refuted_ratio: z.number(),
  coordination_cost: z.number(),
  cost_adjusted_objective: z.number(),
  legacy_signal_loss: z.number(),
});
export type LossBreakdown = z.infer<typeof LossBreakdownSchema>;

/** 论文可复现指纹（harness-redesign §13.3）。提前定义，供 DecisionCardSchema 引用。 */
export const HarnessFingerprintSchema = z.object({
  prompt_registry_hash: z.string(),
  model_slots: z.record(z.string(), z.object({ provider: z.string(), model: z.string() })),
  jev_version: z.string().nullable(),
  tool_registry_version: z.string(),
  active_skills_hash: z.string(),
  pit_strict: z.boolean(),
});
export type HarnessFingerprint = z.infer<typeof HarnessFingerprintSchema>;

export const DecisionCardSchema = z.object({
  run_id: z.string(),
  as_of: z.string(),
  campaign_id: z.string().optional(),
  mode: AnalysisModeSchema,
  risk_level: RiskLevelSchema,
  confidence: z.number().min(0).max(1),
  quantitative_verified: z.boolean(),
  lead_time_days: z.number(),
  headline: z.string(),
  cfsi_value: z.number().nullable(),
  cfsi_percentile: z.number().nullable(),
  horizon_probs: z.object({
    h5: z.number().nullable(),
    h10: z.number().nullable(),
    h20: z.number().nullable(),
  }),
  transmission_chain: z.array(z.string()),
  // 驱动因素与模态贡献：kernel 的 signal.compute 当前返回空数组 / numeric=1,text=0。
  // 保留字段以便 kernel 具备分解能力后无需改契约；缺省时为空，不伪造占位值。
  drivers: z
    .array(
      z
        .object({
          name: z.string().optional(),
          contribution: z.number().optional(),
        })
        .catchall(z.unknown()),
    )
    .default([]),
  modality_contrib: z
    .object({ numeric: z.number().optional(), text: z.number().optional() })
    .catchall(z.unknown())
    .default({}),
  role_cards: z.array(RoleRiskCardSchema),
  evidence: z.array(EvidenceItemSchema),
  conflicts: z.array(ConflictRecordSchema),
  semantic_checks: z.array(SemanticCheckSchema),
  verification: z.object({
    passed: z.boolean(),
    citation_ok: z.boolean(),
    pit_leakage_count: z.number(),
    numeric_consistency_ok: z.boolean(),
    permission_violations: z.number(),
    unresolved_conflicts: z.number(),
    budget_truncated: z.boolean(),
  }),
  loss: LossBreakdownSchema,
  // 置信度结构化分解：让"为什么是 0.62"可展开、可审计。
  confidence_breakdown: z
    .object({
      factors: z.object({
        evidenceCoverage: z.number(),
        semanticPass: z.number(),
        conflictClear: z.number(),
        subjectAgreement: z.number(),
        dataCoverage: z.number(),
        judgeAvailable: z.number(),
      }),
      weights: z.object({
        evidenceCoverage: z.number(),
        semanticPass: z.number(),
        conflictClear: z.number(),
        subjectAgreement: z.number(),
        dataCoverage: z.number(),
        judgeAvailable: z.number(),
      }),
      limiting: z.array(z.string()),
    })
    .nullable()
    .default(null),
  // 覆盖度分级：official 才产生告警/进台账；reference 只展示；insufficient 拒绝出结论。
  coverage: z
    .object({
      tier: z.enum(['official', 'reference', 'insufficient']),
      dims_covered: z.number(),
      dims_total: z.number(),
      ratio: z.number(),
      alert_eligible: z.boolean(),
      ledger_eligible: z.boolean(),
      label: z.string(),
      gaps: z
        .array(
          z.object({
            dimension: z.string(),
            reason: z.string(),
            action: z.enum(['collect', 'upload']),
          }),
        )
        .default([]),
    })
    .nullable()
    .default(null),
  hitl_required: z.boolean(),
  hitl_reasons: z.array(z.string()),
  hitl_status: z.enum(['none', 'pending', 'approved', 'rejected', 'overridden']).default('none'),
  /** 论文可复现指纹（harness-redesign §13.3）：锁定同一实验配置跨时间可复现。 */
  harness_fingerprint: HarnessFingerprintSchema.nullable().default(null),
  limitations: z.array(z.string()),
  total_tokens: z.number(),
  total_latency_ms: z.number(),
  created_at: z.string(),
});
export type DecisionCard = z.infer<typeof DecisionCardSchema>;

export const RunEventSchema = z.object({
  ts: z.string(),
  run_id: z.string(),
  stage: z.enum(['MI', 'MEMORY', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5', 'HITL', 'ERROR']),
  role: RoleIdSchema.optional(),
  kind: z.enum([
    'stage_start',
    'stage_end',
    'tool_call',
    'tool_result',
    'permission_denied',
    'claim_rejected',
    'conflict',
    'verdict',
    'done',
    'error',
  ]),
  message: z.string(),
  detail: z.record(z.string(), z.unknown()).optional(),
});
export type RunEvent = z.infer<typeof RunEventSchema>;

export const AblationFlagsSchema = z.object({
  mode: AnalysisModeSchema.default('collaborative'),
  enable_mi_memory: z.boolean().default(true),
  enable_llr_reflection: z.boolean().default(true),
  enable_hlr_reflection: z.boolean().default(true),
  weak_evidence: z.boolean().default(false),
  lock_models: z.boolean().default(true),
});
export type AblationFlags = z.infer<typeof AblationFlagsSchema>;

export const A2uiMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('createSurface'),
    protocolVersion: z.string(),
    surfaceId: z.string(),
    rootComponentId: z.string(),
  }),
  z.object({
    type: z.literal('updateComponents'),
    surfaceId: z.string(),
    components: z.array(
      z.object({
        id: z.string(),
        component: z.string(),
        props: z.record(z.string(), z.unknown()).default({}),
        children: z.array(z.string()).optional(),
      }),
    ),
  }),
  z.object({
    type: z.literal('updateDataModel'),
    surfaceId: z.string(),
    path: z.string().default('/'),
    value: z.unknown(),
  }),
  z.object({
    type: z.literal('deleteSurface'),
    surfaceId: z.string(),
  }),
]);
export type A2uiMessage = z.infer<typeof A2uiMessageSchema>;

export interface CampaignMeta {
  id: string;
  title: string;
  subtitle: string;
  as_of: string;
  date: string;
  window_start: string;
  tag: string;
  difficulty: string;
  narrative: string;
  suggested_prompts: string[];
  obs_count: number;
  docs_count: number;
  sparkline: Array<{ date: string; value: number }>;
}

export interface InitStatus {
  kernel_ready: boolean;
  collector_ready: boolean;
  llm_configured: boolean;
  llm_masked_key: string | null;
  llm_provider: string;
  llm_model: string;
  jev_available: boolean;
  embedding_mode: 'fastembed' | 'fts_fallback' | 'unknown';
  workspace_obs_count: number;
  workspace_series_count: number;
  campaigns_ready: boolean;
}

// ---------------------------------------------------------------------------
// 监控：三层差异 / 命中台账（跨 core 与 web 共享的纯类型，无运行时依赖）
// ---------------------------------------------------------------------------

export const DataLayerDeltaSchema = z.object({
  new_series: z.array(z.string()),
  coverage_from: z.number().nullable(),
  coverage_to: z.number().nullable(),
  dims_from: z.number().nullable(),
  dims_to: z.number().nullable(),
});
export type DataLayerDelta = z.infer<typeof DataLayerDeltaSchema>;

export const HorizonDeltaSchema = z.object({
  h5: z.number().nullable(),
  h10: z.number().nullable(),
  h20: z.number().nullable(),
});
export type HorizonDelta = z.infer<typeof HorizonDeltaSchema>;

export const ConclusionDeltaSchema = z.object({
  risk_level: z.object({ from: z.string(), to: z.string() }).nullable(),
  confidence: z.object({ from: z.number(), to: z.number() }).nullable(),
  horizons: HorizonDeltaSchema,
  actions: z.array(z.object({ role: z.string(), from: z.string(), to: z.string() })),
  conflicts_added: z.number(),
  conflicts_resolved: z.number(),
  new_kb_citations: z.number(),
});
export type ConclusionDelta = z.infer<typeof ConclusionDeltaSchema>;

export const AttributionSchema = z.object({
  target: z.string(),
  evidence_ids: z.array(z.string()),
  statement: z.string(),
});
export type Attribution = z.infer<typeof AttributionSchema>;

export const CardDeltaSchema = z.object({
  has_baseline: z.boolean(),
  baseline_run_id: z.string().optional(),
  baseline_at: z.string().optional(),
  data: DataLayerDeltaSchema,
  conclusions: ConclusionDeltaSchema,
  attributions: z.array(AttributionSchema),
  material: z.boolean(),
  quiet_reason: z.string().optional(),
});
export type CardDelta = z.infer<typeof CardDeltaSchema>;

export const LedgerHorizonStatsSchema = z.object({
  h5: z.number().nullable(),
  h10: z.number().nullable(),
  h20: z.number().nullable(),
});
export type LedgerHorizonStats = z.infer<typeof LedgerHorizonStatsSchema>;

export const LedgerStatsSchema = z.object({
  total: z.number(),
  settled: z.number(),
  hit_rate: LedgerHorizonStatsSchema,
  false_alarm: LedgerHorizonStatsSchema,
  miss: LedgerHorizonStatsSchema,
});
export type LedgerStats = z.infer<typeof LedgerStatsSchema>;

export const MonitorConfigSchema = z.object({
  sweepAt: z.string(),
  intradayEnabled: z.boolean(),
  cooldownMinutes: z.number(),
  maxFullRunsPerDay: z.number(),
  dailyTokenBudget: z.number(),
  sweepEnabled: z.boolean(),
});
export type MonitorConfig = z.infer<typeof MonitorConfigSchema>;

export const MonitorStateSchema = z.object({
  lastSweepDate: z.string().nullable(),
  lastFullRunAt: z.string().nullable(),
  lastFullRunId: z.string().nullable(),
  dayKey: z.string().nullable(),
  fullRunsToday: z.number(),
  tokensToday: z.number(),
  lastGateAt: z.string().nullable(),
});
export type MonitorState = z.infer<typeof MonitorStateSchema>;

export const WebhookFormatSchema = z.enum(['feishu', 'wecom', 'dingtalk', 'generic']);
export type WebhookFormat = z.infer<typeof WebhookFormatSchema>;

export const NotifyConfigSchema = z.object({
  nativeEnabled: z.boolean(),
  webhookUrl: z.string(),
  webhookFormat: WebhookFormatSchema,
  minLevel: z.enum(['low', 'medium', 'high', 'critical']),
  requireAckForCritical: z.boolean(),
});
export type NotifyConfig = z.infer<typeof NotifyConfigSchema>;

// ---------------------------------------------------------------------------
// Agent 工作台：会话、消息、工具轨迹与观测指标
// 桌面端与浏览器共用同一份类型；持久化在本地数据目录，不上传任何第三方。
// ---------------------------------------------------------------------------

export type AgentMessageRole = 'user' | 'assistant';

export const AgentCitationSchema = z.object({
  id: z.string(),
  kind: z.enum(['memory', 'kb', 'card']),
  title: z.string(),
  excerpt: z.string().optional(),
  source: z.string().optional(),
  score: z.number().nullable().optional(),
  /** 记忆/知识条目的可用时点，用于说明「为什么此刻能看到它」。 */
  available_at: z.string().optional(),
});
export type AgentCitation = z.infer<typeof AgentCitationSchema>;

export const AgentToolTraceSchema = z.object({
  id: z.string(),
  name: z.string(),
  label: z.string(),
  status: z.enum(['ok', 'error', 'skipped']),
  latency_ms: z.number(),
  summary: z.string(),
  detail: z.record(z.string(), z.unknown()).optional(),
});
export type AgentToolTrace = z.infer<typeof AgentToolTraceSchema>;

export const AgentUsageSchema = z.object({
  tool_calls: z.number(),
  recall_hits: z.number(),
  memory_writes: z.number(),
  latency_ms: z.number(),
  total_tokens: z.number(),
});
export type AgentUsage = z.infer<typeof AgentUsageSchema>;

export const AgentMessageSchema = z.object({
  id: z.string(),
  session_id: z.string(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  created_at: z.string(),
  citations: z.array(AgentCitationSchema).default([]),
  tools: z.array(AgentToolTraceSchema).default([]),
  usage: AgentUsageSchema.nullable().optional(),
  surface_ids: z.array(z.string()).default([]),
  /** 该条回答使用的上下文摘要（当前研判 run、提问时点等），便于回溯。 */
  context_note: z.string().optional(),
});
export type AgentMessage = z.infer<typeof AgentMessageSchema>;

// ---------------------------------------------------------------------------
// 研究单元（Harness v2）：会话即研究单元，态势全局只读 + 会话派生切面
// ---------------------------------------------------------------------------

export const SessionScopeSchema = z.object({
  kind: z.enum(['domain', 'asset', 'region', 'topic']).default('domain'),
  subjects: z.array(z.string()).default([]),
  tags: z.array(z.string()).default([]),
});
export type SessionScope = z.infer<typeof SessionScopeSchema>;

export const RecallScopeSchema = z.enum(['session', 'domain', 'global']);
export type RecallScope = z.infer<typeof RecallScopeSchema>;

/** 会话细化切面：确定性只读派生，强制携带 derived_from。 */
export const SituationFocusSchema = z.object({
  subjects: z.array(z.string()).default([]),
  indicators: z.array(z.string()).default([]),
  horizons: z.array(z.number()).default([]),
  baseline: z.string().nullable().optional(),
  derived_from: z.string(),
});
export type SituationFocus = z.infer<typeof SituationFocusSchema>;

/** 全局唯一只读态势快照；任何会话或 Agent 不可修改。 */
export const SituationSnapshotSchema = z.object({
  snapshot_id: z.string(),
  as_of: z.string(),
  data_version: z.string(),
  cfsi: z.number().nullable(),
  dims: z.record(z.string(), z.unknown()).default({}),
  missing_dims: z.array(z.string()).default([]),
  coverage: z.record(z.string(), z.unknown()).nullable().optional(),
  level: z.string().nullable(),
  computed_at: z.string(),
});
export type SituationSnapshot = z.infer<typeof SituationSnapshotSchema>;

export const AgentSessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  pinned: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
  message_count: z.number(),
  last_message: z.string().optional(),

  // 研究单元扩展（v2）。全部带默认值，便于旧调用点渐进迁移。
  scope: SessionScopeSchema.default({ kind: 'domain', subjects: [], tags: [] }),
  /** 研究时钟；历史回放/论文模式可 pin。 */
  as_of: z.string().default(() => new Date().toISOString()),
  /** true = 论文/回放强防未来模式；false = 实时研究模式。 */
  pit_strict: z.boolean().default(false),
  /** 指向唯一只读全局态势快照版本。 */
  situation_snapshot_ref: z.string().nullable().default(null),
  focus: SituationFocusSchema.nullable().default(null),
  workspace_id: z.string().default(''),
  thread_id: z.string().default(''),
  recall_scope: RecallScopeSchema.default('session'),
  memory_namespace: z.string().default(''),
});
export type AgentSession = z.infer<typeof AgentSessionSchema>;

// ---------------------------------------------------------------------------
// ACI（Agent-Computer Interface）：统一返回信封与可自纠错报错
// ---------------------------------------------------------------------------

export const AciErrKindSchema = z.enum([
  'E_DATA_MISSING',
  'E_NOT_FOUND',
  'E_PERMISSION_DENIED',
  'E_PIT_VIOLATION',
  'E_NEED_LOGIN',
  'E_INVALID_PARAMS',
  'E_RATE_LIMITED',
  'E_TIMEOUT',
]);
export type AciErrKind = z.infer<typeof AciErrKindSchema>;

export const AciProvenanceSchema = z.object({
  source: z.string(),
  available_at: z.string().optional(),
  derived_from: z.string().optional(),
  /** 外部抓取内容强制标 true，触发污点传播与注入隔离。 */
  untrusted: z.boolean().optional(),
});
export type AciProvenance = z.infer<typeof AciProvenanceSchema>;

export const AciOkSchema = z.object({
  ok: z.literal(true),
  /** 唯一 URI 句柄，供引用或后续 read。 */
  handle: z.string(),
  /** 紧凑摘要；整条工具返回硬限 ≤ 1.5k tokens。 */
  summary: z.string(),
  preview: z.unknown().optional(),
  cursor: z.string().nullable().optional(),
  as_of: z.string(),
  provenance: AciProvenanceSchema,
});
export type AciOk = z.infer<typeof AciOkSchema>;

export const AciErrSchema = z.object({
  ok: z.literal(false),
  kind: AciErrKindSchema,
  reason: z.string(),
  hint: z.string(),
  suggestions: z.array(z.string()).optional(),
  retryable: z.boolean(),
});
export type AciErr = z.infer<typeof AciErrSchema>;

export const AciEnvelopeSchema = z.union([AciOkSchema, AciErrSchema]);
export type AciEnvelope = z.infer<typeof AciEnvelopeSchema>;

// ---------------------------------------------------------------------------
// 全 App Copilot：ViewContext（结构化页面登记）
// ---------------------------------------------------------------------------

export const ViewSelectionSchema = z.object({
  kind: z.enum(['row', 'range', 'evidence', 'dimension', 'text']),
  uri: z.string().optional(),
  range: z.tuple([z.string(), z.string()]).optional(),
  text: z.string().optional(),
});
export type ViewSelection = z.infer<typeof ViewSelectionSchema>;

export const ViewContextSchema = z.object({
  space: z.string(),
  route: z.string(),
  title: z.string(),
  as_of: z.string(),
  /** 屏幕上正在展示的对象 URI。 */
  resources: z.array(z.string()).default([]),
  selection: ViewSelectionSchema.nullable().default(null),
  visible_range: z.object({ start: z.string(), end: z.string() }).optional(),
  /** 当前视图可触发的命令 ID。 */
  actions: z.array(z.string()).default([]),
});
export type ViewContext = z.infer<typeof ViewContextSchema>;

// ---------------------------------------------------------------------------
// 多 Agent：结构化子报告 + 强类型黑板
// ---------------------------------------------------------------------------

export const SubagentClaimSchema = z.object({
  text: z.string(),
  claim_type: z.enum(['numeric', 'directional', 'text']),
  evidence_uris: z.array(z.string()),
});
export type SubagentClaim = z.infer<typeof SubagentClaimSchema>;

export const SubagentReportSchema = z.object({
  task_id: z.string(),
  role: z.string(),
  summary: z.string(),
  claims: z.array(SubagentClaimSchema).default([]),
  open_questions: z.array(z.string()).default([]),
  /** 写进工作区的 ws:// 句柄列表。 */
  artifacts: z.array(z.string()).default([]),
});
export type SubagentReport = z.infer<typeof SubagentReportSchema>;

export const BlackboardEntrySchema = z.object({
  id: z.string(),
  kind: z.enum(['claim', 'evidence', 'question', 'task', 'contradiction', 'hypothesis']),
  scope: SessionScopeSchema,
  content: z.string(),
  evidence_uris: z.array(z.string()).default([]),
  provenance: z.object({
    session_id: z.string(),
    role: z.string(),
    agent_id: z.string(),
    proposed_at: z.string(),
  }),
  as_of: z.string(),
  /** PIT 硬防线：全部引用证据的最大可用时点。 */
  max_source_as_of: z.string(),
  /** 对应 roles.json 的 info_permissions 标签。 */
  visibility: z.array(z.string()).default([]),
  status: z.enum(['candidate', 'promoted', 'conflict_kept', 'rejected']).default('candidate'),
  jev_triage: z
    .object({
      choice: z.string(),
      confidence: z.number(),
      model: z.string(),
    })
    .optional(),
});
export type BlackboardEntry = z.infer<typeof BlackboardEntrySchema>;

// ---------------------------------------------------------------------------
// 统一召回 knowledge.recall
// ---------------------------------------------------------------------------

export const RecallSourceSchema = z.enum([
  'session',
  'memory',
  'kb',
  'wiki',
  'skills',
  'blackboard',
  'situation',
  'series',
]);
export type RecallSource = z.infer<typeof RecallSourceSchema>;

export const RecallRequestSchema = z.object({
  query: z.string(),
  scope: RecallScopeSchema,
  /** Harness 强制注入。 */
  as_of: z.string(),
  /** Harness 强制注入。 */
  pit_strict: z.boolean(),
  sources: z.array(RecallSourceSchema).default([]),
  mode: z.enum(['hybrid', 'semantic', 'keyword']).default('hybrid'),
  limit: z.number().int().positive().default(10),
  cursor: z.string().optional(),
});
export type RecallRequest = z.infer<typeof RecallRequestSchema>;

export const RecallHitSchema = z.object({
  uri: z.string(),
  kind: RecallSourceSchema,
  title: z.string(),
  excerpt: z.string(),
  score: z.number().nullable(),
  available_at: z.string().optional(),
  max_source_as_of: z.string().optional(),
  derived_from: z.string().optional(),
  provenance: z.record(z.string(), z.unknown()).default({}),
});
export type RecallHit = z.infer<typeof RecallHitSchema>;

// ---------------------------------------------------------------------------
// Prompt 清单
// ---------------------------------------------------------------------------

export const PromptManifestSchema = z.object({
  id: z.string(),
  version: z.string(),
  owner: z.string(),
  variables: z.array(z.string()).default([]),
  compose: z.array(z.string()).default([]),
  target: z.string().optional(),
  eval_suite: z.string().optional(),
});
export type PromptManifest = z.infer<typeof PromptManifestSchema>;

export interface AgentDreamResult {
  ok: boolean;
  before: number;
  after: number;
  merged: number;
  promoted: number;
  notes: string[];
  error?: string;
}
