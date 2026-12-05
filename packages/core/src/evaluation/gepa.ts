import type { DecisionCard } from '@cbr-maw/contracts';
import type { ProposalInbox, ProposalProvenance, SubmitResult } from '../collab/inbox.js';
import { type EvaluationReport, evaluateCards } from './gates.js';

/**
 * GEPA 离线优化闭环（harness-redesign §13.3 / D19）。
 *
 * 定位：
 * - **离线只产提案**：针对失败轨迹与自然语言评测反馈，演化 `configs/prompts/`
 *   片段与 Skill 指令，产出候选补丁；**绝不直接应用**。
 * - **一票否决**：候选补丁必须让「重放评测集」的硬门槛全过、软指标相对基线不
 *   显著退化，才进入人工审定；之后才可能合并上线。
 * - **不手造优化器轮子**：真正的帕累托演化交给 `@ax-llm/ax` 的 `AxGEPA`；
 *   本模块只提供确定性的打分、验收与收件箱接线（可离线重放、可单测）。
 *
 * 因此本模块分两层：
 * 1. 确定性层：`gepaMetric` / `acceptGepaProposals` / `submitGepaProposals`；
 * 2. 优化器层：`GepaEngine` 接口 + `createAxGepaEngine`（惰性加载 `@ax-llm/ax`）。
 */

/** GEPA 程序签名：片段 + 失败反馈 → 改进片段 + 理由。 */
export const GEPA_SIGNATURE =
  'component_id:string, current_fragment:string, failure_feedback:string -> improved_fragment:string, rationale:string';

export interface GepaComponent {
  id: string;
  text: string;
}

export interface GepaFeedback {
  /** 失败轨迹的键（对应 `TrajectoryRecord.key`）。 */
  trajectory_key: string;
  /** 自然语言评测反馈（硬门槛告警 + 人工评语）。 */
  feedback: string;
  /** 该轨迹的评测得分（0–1）。 */
  score: number;
}

export interface GepaExample {
  input: { component_id: string; current_fragment: string; failure_feedback: string };
  expected?: string;
  score: number;
}

export interface GepaProposal {
  id: string;
  target: 'prompt' | 'skill';
  component_id: string;
  before: string;
  after: string;
  rationale: string;
  score: number;
  created_at: string;
  /** 生成提案所用的 GEPA 程序签名（保证可复现）。 */
  signature: string;
}

export interface GepaRunResult {
  proposals: GepaProposal[];
  /** 序列化优化产物（复现用），不直接应用。 */
  serialized: string;
}

export type GepaMetric = (
  input: { component: string; feedback: string },
  prediction: { improved_fragment?: string; rationale?: string },
) => number;

export interface GepaOptimizeInput {
  components: GepaComponent[];
  feedback: GepaFeedback[];
  examples: GepaExample[];
  metric: GepaMetric;
}

/** `@ax-llm/ax` 优化器的最小宿主接口；测试可注入确定性替身。 */
export interface GepaEngine {
  optimize(input: GepaOptimizeInput): Promise<{
    best: Array<{ component_id: string; improved_fragment: string; rationale: string; score: number }>;
    serialized?: string;
  }>;
}

/**
 * 确定性打分（0–1），作为 GEPA 的 metric：
 * - 拒绝引入新的字面数值（LLM 不产数值的硬约束）；
 * - 必须保留原片段占位符，否则模板渲染会崩；
 * - 偏好覆盖失败反馈关键词的改进。
 */
export function gepaMetric(
  input: { component: string; feedback: string },
  prediction: { improved_fragment?: string; rationale?: string },
): number {
  const frag = prediction.improved_fragment;
  if (!frag || frag.trim().length === 0) return 0;
  let score = 0.5;

  const literalNumber = /\b\d+(?:\.\d+)?%?\b/.test(frag) && !/ref\("ev_/.test(frag);
  if (literalNumber) score -= 0.4;

  const placeholders = input.component.match(/\{\{[a-zA-Z0-9_]+\}\}/g) ?? [];
  const missing = placeholders.filter((ph) => !frag.includes(ph));
  if (missing.length > 0) score -= Math.min(0.3, missing.length * 0.1);

  const tokens = input.feedback
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 3);
  if (tokens.length > 0) {
    const overlap = tokens.filter((t) => frag.toLowerCase().includes(t)).length;
    score += (overlap / tokens.length) * 0.5;
  }

  return Math.max(0, Math.min(1, score));
}

export interface GepaOptions {
  /** 注入确定性引擎（测试/离线）；缺省走 `@ax-llm/ax`。 */
  engine?: GepaEngine;
  ax?: {
    apiKey?: string;
    baseURL?: string;
    model?: string;
    numTrials?: number;
  };
}

export interface GepaOptimizer {
  propose(input: {
    components: GepaComponent[];
    feedback: GepaFeedback[];
    examples?: GepaExample[];
  }): Promise<GepaRunResult>;
}

export async function createGepaOptimizer(opts: GepaOptions = {}): Promise<GepaOptimizer> {
  const engine = opts.engine ?? (await createAxGepaEngine(opts.ax));
  return {
    async propose(input) {
      const result = await engine.optimize({
        components: input.components,
        feedback: input.feedback,
        examples: input.examples ?? [],
        metric: gepaMetric,
      });
      const created_at = new Date().toISOString();
      const byId = new Map(input.components.map((c) => [c.id, c.text]));
      const proposals: GepaProposal[] = result.best.map((row) => ({
        id: `gepa_${row.component_id}_${created_at}`,
        target: 'prompt',
        component_id: row.component_id,
        before: byId.get(row.component_id) ?? '',
        after: row.improved_fragment,
        rationale: row.rationale,
        score: row.score,
        created_at,
        signature: GEPA_SIGNATURE,
      }));
      return { proposals, serialized: result.serialized ?? JSON.stringify(result.best) };
    },
  };
}

/** `@ax-llm/ax` 的最小结构视图：隔离其不稳定泛型，只保留实际调用的形状。 */
interface AxModule {
  ai(opts: Record<string, unknown>): unknown;
  ax(signature: string): unknown;
  AxGEPA: new (
    args: Record<string, unknown>,
  ) => {
    compile(program: unknown, examples: unknown[], metric: unknown): Promise<unknown>;
  };
}

/**
 * 惰性加载 `@ax-llm/ax` 的真实 GEPA 引擎。
 *
 * 没有可用密钥时显式失败（不伪造提案）；离线路由请注入 `engine`。
 */
export async function createAxGepaEngine(opts: NonNullable<GepaOptions['ax']> = {}): Promise<GepaEngine> {
  const apiKey = opts.apiKey ?? process.env.DEEPSEEK_API_KEY ?? process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEPA 需要 DEEPSEEK_API_KEY / OPENAI_API_KEY 才能调用优化器；离线请注入确定性 GepaEngine。',
    );
  }
  const mod = (await import('@ax-llm/ax')) as unknown as AxModule;
  const service = mod.ai({
    name: 'openai',
    apiKey,
    options: {
      model: opts.model ?? 'deepseek-chat',
      baseURL: opts.baseURL ?? process.env.DEEPSEEK_BASE_URL,
    },
  });
  const program = mod.ax(GEPA_SIGNATURE);
  const optimizer = new mod.AxGEPA({
    studentAI: service,
    teacherAI: service,
    numTrials: opts.numTrials ?? 8,
    minibatch: true,
    verbose: false,
  });

  return {
    async optimize(input) {
      const compiled = await optimizer.compile(program, input.examples, input.metric);
      return extractCompiled(compiled);
    },
  };
}

/** 只做窄化读取；产物形状不符即显式报错，绝不伪造候选补丁。 */
function extractCompiled(compiled: unknown): {
  best: Array<{ component_id: string; improved_fragment: string; rationale: string; score: number }>;
  serialized?: string;
} {
  const record = compiled as { best?: unknown; serialized?: unknown } | null;
  if (!record || !Array.isArray(record.best)) {
    throw new Error('GEPA 优化产物形状不符合预期（缺少 best 数组），拒绝伪造候选补丁。');
  }
  const best = record.best.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      component_id: String(r.component_id ?? ''),
      improved_fragment: String(r.improved_fragment ?? ''),
      rationale: String(r.rationale ?? ''),
      score: typeof r.score === 'number' ? r.score : 0,
    };
  });
  return { best, serialized: typeof record.serialized === 'string' ? record.serialized : undefined };
}

export interface GepaAcceptanceInput {
  proposals: GepaProposal[];
  /** 基线（优化前）重放决策卡。 */
  baselineCards: DecisionCard[];
  /** 候选（优化后）重放决策卡。 */
  candidateCards: DecisionCard[];
  /** 软指标允许的相对退化比例，默认 0.05（5%）。 */
  softTolerance?: number;
}

export interface GepaSoftMetric {
  metric: string;
  baseline: number;
  candidate: number;
  passed: boolean;
}

export interface GepaAcceptanceReport {
  passed: boolean;
  accepted: GepaProposal[];
  rejected: Array<{ proposal_id: string; reason: string }>;
  /** 候选卡硬门槛（一票否决）。 */
  hardGates: EvaluationReport;
  /** 基线卡硬门槛（仅存档对照）。 */
  baselineGates: EvaluationReport;
  soft: GepaSoftMetric[];
}

/** 从决策卡批量派生「越高越好」的软指标。 */
export function softMetricsOf(cards: DecisionCard[]): Record<string, number> {
  const n = cards.length || 1;
  const confidence = cards.reduce((s, c) => s + (c.confidence ?? 0), 0) / n;
  const verified = cards.filter((c) => c.quantitative_verified).length / n;
  const evidence = cards.reduce((s, c) => s + c.evidence.length, 0) / n;
  const loss = cards.reduce((s, c) => s + (c.loss?.weighted_action_loss ?? 0), 0) / n;
  return {
    mean_confidence: confidence,
    verified_ratio: verified,
    evidence_density: evidence,
    // 损失越低越好：取负值，统一为「越大越好」。
    inverse_weighted_loss: -loss,
  };
}

/**
 * 提案验收：候选必须硬门槛全过，且软指标相对基线不显著退化。
 * 任一硬门槛失败 → 整批拒绝（一票否决）。
 */
export function acceptGepaProposals(input: GepaAcceptanceInput): GepaAcceptanceReport {
  const tolerance = input.softTolerance ?? 0.05;
  const hardGates = evaluateCards(input.candidateCards);
  const baselineGates = evaluateCards(input.baselineCards);

  const baselineSoft = softMetricsOf(input.baselineCards);
  const candidateSoft = softMetricsOf(input.candidateCards);
  const soft: GepaSoftMetric[] = Object.keys(baselineSoft).map((metric) => {
    const baseline = baselineSoft[metric] ?? 0;
    const candidate = candidateSoft[metric] ?? 0;
    // 统一为「越高越好」：负数指标（如翻转后的损失）用绝对值容差，避免基线靠近 0 时误判。
    return {
      metric,
      baseline,
      candidate,
      passed: candidate >= baseline - Math.abs(baseline) * tolerance,
    };
  });

  if (!hardGates.passed) {
    const reason = `候选卡硬门槛未通过：${hardGates.failed.join(', ')}`;
    return {
      passed: false,
      accepted: [],
      rejected: input.proposals.map((p) => ({ proposal_id: p.id, reason })),
      hardGates,
      baselineGates,
      soft,
    };
  }

  const regressed = soft.filter((s) => !s.passed);
  if (regressed.length > 0) {
    const reason = `软指标退化：${regressed.map((s) => `${s.metric} ${s.candidate.toFixed(3)} < ${s.baseline.toFixed(3)}`).join('; ')}`;
    return {
      passed: false,
      accepted: [],
      rejected: input.proposals.map((p) => ({ proposal_id: p.id, reason })),
      hardGates,
      baselineGates,
      soft,
    };
  }

  return {
    passed: true,
    accepted: input.proposals,
    rejected: [],
    hardGates,
    baselineGates,
    soft,
  };
}

export interface GepaSubmissionContext {
  as_of: string;
  pit_strict: boolean;
  max_source_as_of: string;
  evidence_uris: string[];
  provenance: ProposalProvenance;
}

/** 把验收通过的提案投进本地收件箱，等待人工批量审批（不自动晋升）。 */
export function submitGepaProposals(
  inbox: ProposalInbox,
  proposals: GepaProposal[],
  ctx: GepaSubmissionContext,
): SubmitResult[] {
  return proposals.map((proposal) =>
    inbox.submit({
      target: proposal.target,
      kind: 'gepa_patch',
      payload: proposal,
      evidence_uris: ctx.evidence_uris,
      as_of: ctx.as_of,
      pit_strict: ctx.pit_strict,
      max_source_as_of: ctx.max_source_as_of,
      provenance: ctx.provenance,
    }),
  );
}
