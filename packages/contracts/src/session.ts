import { z } from 'zod';
import { DecisionCardSchema, RoleIdSchema, StageSnapshotSchema } from './investigation.js';
import { AgentCitationSchema, type PendingAction, PendingActionSchema } from './monitor.js';

export const AgentToolTraceSchema = z.object({
  id: z.string(),
  name: z.string(),
  label: z.string(),
  /** running 用于流式过程中原地展示，结束后由同 id 的 ok/error 覆盖。 */
  status: z.enum(['running', 'ok', 'error', 'skipped']),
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

/**
 * 消息分步结构（对齐 AI SDK 的 UIMessage parts 语义）：
 * `step-start` 划步，text / reasoning / tool 按到达顺序排列。
 * content + tools 消息在读取侧派生 parts。
 */
export const AgentMessagePartSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('step-start'),
    step: z.number().int().min(0),
    /** 该步总耗时（含模型推理与工具），结束前为空。 */
    duration_ms: z.number().optional(),
  }),
  z.object({ type: z.literal('text'), step: z.number().int().min(0), text: z.string() }),
  z.object({ type: z.literal('reasoning'), step: z.number().int().min(0), text: z.string() }),
  z.object({
    type: z.literal('tool'),
    step: z.number().int().min(0),
    trace: AgentToolTraceSchema,
  }),
  /** 同一会话内嵌套的协同研判块：过程随阶段快照增长，结束后折叠为摘要卡。 */
  z.object({
    type: z.literal('investigation'),
    step: z.number().int().min(0),
    run_id: z.string(),
    status: z.enum(['running', 'done', 'stopped', 'failed']),
    snapshots: z.array(StageSnapshotSchema).default([]),
    streams: z
      .array(
        z.object({
          role: RoleIdSchema,
          field: z.enum(['headline', 'rationale', 'claim']),
          text: z.string(),
        }),
      )
      .default([]),
    card: DecisionCardSchema.nullable().default(null),
  }),
]);
export type AgentMessagePart = z.infer<typeof AgentMessagePartSchema>;

/** 用户随消息发送的附件；文件本体保存在工作区 inbox/attachments。 */
export const ChatAttachmentSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['tabular', 'text', 'document', 'image', 'archive', 'ebook', 'unknown']),
  size: z.number().default(0),
  /** 本地预检结论，例如「CSV，可入库」「扫描 PDF，需 OCR」。 */
  hint: z.string().optional(),
});
export type ChatAttachment = z.infer<typeof ChatAttachmentSchema>;

/** 输入框中的原文引用；message_id 为空表示来自当前页面的划词。 */
export const ChatQuoteSchema = z.object({
  id: z.string(),
  message_id: z.string().nullable().default(null),
  role: z.enum(['user', 'assistant', 'page']),
  text: z.string(),
  source_title: z.string().optional(),
});
export type ChatQuote = z.infer<typeof ChatQuoteSchema>;
export type ChatQuoteInput = Omit<ChatQuote, 'id'>;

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
  /** 分步 parts；为空时由 content + tools 派生（兼容既有消息）。 */
  parts: z.array(AgentMessagePartSchema).default([]),
  /** 该条回答使用的上下文摘要（当前研判 run、提问时点等），便于回溯。 */
  context_note: z.string().optional(),
  /**
   * 消息级分支：指向上一轮消息。同一 parent_id + 同一角色的多条消息互为版本，
   * 前端用 `‹ 2/3 ›` 就地切换；为空表示该分支的根。
   */
  parent_id: z.string().nullable().default(null),
  /** 本轮终止原因；done 为正常完成，其余用于前端显式标注「已停止 / 生成失败」。 */
  stop_reason: z.enum(['done', 'stopped', 'failed']).default('done'),
  /** 页面按钮触发的隐藏指令：只落盘用于回溯，前端不渲染该用户消息。 */
  hidden_user: z.boolean().default(false).optional(),
  /** 随本条消息发送的附件。 */
  attachments: z.array(ChatAttachmentSchema).default([]).optional(),
  /** 随本条消息发送的原文引用；正文不再复制引用文本。 */
  quotes: z.array(ChatQuoteSchema).default([]).optional(),
});
export type AgentMessage = z.infer<typeof AgentMessageSchema>;

// ---------------------------------------------------------------------------
// 研究单元：会话即研究单元，态势全局只读 + 会话派生切面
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

  // 研究单元扩展。全部带默认值，兼容既有调用点。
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

  /** 当前活动分支的最末消息；为空时回退到最后一条消息。 */
  leaf_message_id: z.string().nullable().default(null),
  /** 最近一次 Agent 运行状态，用于会话栏状态点与真实排序。 */
  last_run_status: z.enum(['idle', 'running', 'done', 'stopped', 'failed']).default('idle'),
  last_run_at: z.string().nullable().default(null),
  /** 运行在他处完成、尚未打开查看；进入会话即清除。 */
  unread: z.boolean().default(false),
  /** 等待人工确认的页面动作；为空表示没有挂起。 */
  pending_action: PendingActionSchema.nullable().default(null),
});
export type AgentSession = z.infer<typeof AgentSessionSchema>;

/** 会话详情：只返回活动分支，附各消息的版本兄弟，供 `‹ 2/3 ›` 切换。 */
export interface AgentSessionDetail {
  session: AgentSession;
  messages: AgentMessage[];
  /** message_id → 同一 parent 下的兄弟消息 id（含自身），按创建顺序。 */
  versions: Record<string, string[]>;
  events: Array<Record<string, unknown>>;
}

/** 运行中会话的快照（轮询恢复实时过程用）。 */
export interface AgentRunSnapshot {
  run_id: string;
  session_id: string;
  phase: 'thinking' | 'tool' | 'answering' | 'waiting' | 'retry' | 'done' | 'stopped' | 'failed';
  status_text: string;
  started_at: number;
  user_message: AgentMessage;
  assistant_id: string;
  parts: AgentMessagePart[];
  content: string;
  retry: { attempt: number; max_attempts: number; delay_ms: number; reason: string } | null;
  error: string | null;
  pending_action: PendingAction | null;
}
