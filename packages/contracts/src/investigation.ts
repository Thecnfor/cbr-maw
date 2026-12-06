import { z } from 'zod';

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

/** 论文可复现指纹。提前定义，供 DecisionCardSchema 引用。 */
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
  /** 论文可复现指纹：锁定同一实验配置跨时间可复现。 */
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

// ---------------------------------------------------------------------------
// 研判过程可视化：阶段快照与角色思考增量
// 阶段快照只携带该阶段已确定的产物子集；缺失字段留空，不补默认值。
// ---------------------------------------------------------------------------

export const StageSnapshotSchema = z.object({
  run_id: z.string(),
  stage: z.enum(['MI', 'MEMORY', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5']),
  ts: z.string(),
  status: z.enum(['running', 'done', 'stopped', 'failed']).default('done'),
  summary: z.string().optional(),
  role_cards: z.array(RoleRiskCardSchema).optional(),
  shared_evidence: z.array(EvidenceItemSchema).optional(),
  semantic_checks: z.array(SemanticCheckSchema).optional(),
  conflicts: z.array(ConflictRecordSchema).optional(),
  confidence: z
    .object({
      value: z.number(),
      limiting: z.array(z.string()).default([]),
    })
    .optional(),
  coverage: z
    .object({
      tier: z.enum(['official', 'reference', 'insufficient']),
      dims_covered: z.number(),
      dims_total: z.number(),
      label: z.string(),
    })
    .optional(),
});
export type StageSnapshot = z.infer<typeof StageSnapshotSchema>;

export const RoleStreamEventSchema = z.object({
  run_id: z.string(),
  stage: z.literal('R0').default('R0'),
  role: RoleIdSchema,
  field: z.enum(['headline', 'rationale', 'claim']),
  delta: z.string(),
  ts: z.string(),
});
export type RoleStreamEvent = z.infer<typeof RoleStreamEventSchema>;

export const AblationFlagsSchema = z.object({
  mode: AnalysisModeSchema.default('collaborative'),
  autonomy: z.enum(['autonomous', 'guided', 'strict_paper']).default('autonomous'),
  enable_mi_memory: z.boolean().default(true),
  enable_llr_reflection: z.boolean().default(true),
  enable_hlr_reflection: z.boolean().default(true),
  enable_cross_validation: z.boolean().default(true),
  enable_conflict_resolution: z.boolean().default(true),
  enable_regulatory_feedback: z.boolean().default(true),
  hitl_policy: z.enum(['on_conflict_or_error', 'every_stage', 'off']).default('on_conflict_or_error'),
  weak_evidence: z.boolean().default(false),
  lock_models: z.boolean().default(true),
});
export type AblationFlags = z.infer<typeof AblationFlagsSchema>;

// ---------------------------------------------------------------------------
// 动态协同拓扑与 HITL 人机协作契约
// ---------------------------------------------------------------------------

export const TopologyNodeKindSchema = z.enum([
  'supervisor',
  'mi',
  'memory',
  'agent',
  'tool',
  'llr',
  'hlr',
  'stage',
  'hitl',
  'feedback',
]);
export type TopologyNodeKind = z.infer<typeof TopologyNodeKindSchema>;

export const TopologyNodeStatusSchema = z.enum([
  'pending',
  'running',
  'retrying',
  'suspended',
  'done',
  'skipped',
  'failed',
]);
export type TopologyNodeStatus = z.infer<typeof TopologyNodeStatusSchema>;

export const TopologyNodeSchema = z.object({
  id: z.string(),
  kind: TopologyNodeKindSchema,
  parent_id: z.string().optional(),
  label: z.string(),
  subtitle: z.string().optional(),
  role: RoleIdSchema.optional(),
  stage: z.string(),
  status: TopologyNodeStatusSchema,
  retry_attempt: z.number().int().nonnegative().optional(),
  checkpoint_id: z.string().optional(),
  metrics: z
    .object({
      tokens: z.number().optional(),
      latency_ms: z.number().optional(),
      evidence_count: z.number().optional(),
      confidence: z.number().optional(),
    })
    .optional(),
});
export type TopologyNode = z.infer<typeof TopologyNodeSchema>;

export const TopologyEdgeKindSchema = z.enum([
  'dispatch',
  'data',
  'reflection',
  'challenge',
  'recompute',
  'feedback',
  'hitl',
  'steering',
]);
export type TopologyEdgeKind = z.infer<typeof TopologyEdgeKindSchema>;

export const TopologyEdgeSchema = z.object({
  id: z.string(),
  source: z.string(),
  target: z.string(),
  kind: TopologyEdgeKindSchema,
  label: z.string().optional(),
  animated: z.boolean().optional(),
});
export type TopologyEdge = z.infer<typeof TopologyEdgeSchema>;

export const TopologyPatchEventSchema = z.object({
  run_id: z.string(),
  ts: z.string(),
  upsert_nodes: z.array(TopologyNodeSchema).default([]),
  upsert_edges: z.array(TopologyEdgeSchema).default([]),
});
export type TopologyPatchEvent = z.infer<typeof TopologyPatchEventSchema>;

export const InterruptActionSchema = z.enum([
  'resume',
  'retry_node',
  'skip_degraded',
  'adopt_claim',
  'request_recheck',
  'override',
]);
export type InterruptAction = z.infer<typeof InterruptActionSchema>;

export const InterruptPayloadSchema = z.object({
  interrupt_id: z.string(),
  thread_id: z.string(),
  run_id: z.string(),
  node_id: z.string(),
  kind: z.enum(['conflict_arbitration', 'node_failure', 'stage_gate']),
  summary: z.string(),
  options: z.array(InterruptActionSchema),
  context: z.record(z.string(), z.unknown()).default({}),
});
export type InterruptPayload = z.infer<typeof InterruptPayloadSchema>;

export const ResumeCommandSchema = z.object({
  thread_id: z.string(),
  interrupt_id: z.string().optional(),
  action: InterruptActionSchema,
  target_role: RoleIdSchema.optional(),
  adopted_claim_id: z.string().optional(),
  note: z.string().optional(),
  flag_overrides: AblationFlagsSchema.partial().optional(),
});
export type ResumeCommand = z.infer<typeof ResumeCommandSchema>;

export const SteeringDirectiveSchema = z.object({
  run_id: z.string(),
  thread_id: z.string(),
  target_node_id: z.string().optional(),
  target_role: RoleIdSchema.optional(),
  instruction: z.string().min(1),
  created_at: z.string(),
});
export type SteeringDirective = z.infer<typeof SteeringDirectiveSchema>;

export const SuspendedRunSummarySchema = z.object({
  run_id: z.string(),
  thread_id: z.string(),
  as_of: z.string(),
  mode: AnalysisModeSchema,
  status: z.enum(['running', 'suspended', 'failed', 'completed']),
  last_stage: z.string(),
  interrupt: InterruptPayloadSchema.optional(),
  updated_at: z.string(),
});
export type SuspendedRunSummary = z.infer<typeof SuspendedRunSummarySchema>;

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
