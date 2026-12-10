import { z } from 'zod';
import { RecallScopeSchema, SessionScopeSchema } from './session.js';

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
  'session',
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
