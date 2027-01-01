import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { experimental_decide } from 'ai';
import { getCbrEnv } from '../config/env.js';
import type { SecretStore } from '../secrets/secret-store.js';
import { proxyAwareFetch } from './proxy-fetch.js';

type Experimental_DecisionModelV4 = Extract<
  Parameters<typeof experimental_decide>[0]['model'],
  { doDecide: unknown }
>;
type Experimental_DecisionModelV4Answer = Awaited<
  ReturnType<Experimental_DecisionModelV4['doDecide']>
>['answers'][string];
type Experimental_DecisionModelV4Question = Parameters<
  Experimental_DecisionModelV4['doDecide']
>[0]['questions'][string];

/**
 * JEV 统一决策层（DecisionPort）。
 *
 * 设计要点：
 * - 把 `Experimental_DecisionModelV4` 的实验性签名隔离在本文件内，业务层只依赖
 *   自有的 `DecisionPort`，避免 SDK 小版本变更扩散到编排层；
 * - 只接管**非确定性的语义分支**；阈值、步数、权限等级等确定性规则留在本地代码；
 * - JEV 不可用/超时一律返回 `undecided`，交人工或走保守默认分支，绝不自动判成立；
 * - 每次 decide 按输入哈希缓存并落盘 JSONL，供离线重放与消融。
 */

export type DecisionQuestion =
  | { type: 'choice'; instructions?: string; criteria: Record<string, string> }
  | { type: 'boolean'; instructions?: string; criteria?: { true?: string; false?: string } }
  | { type: 'score'; instructions?: string; criteria: string[] };

export type DecisionAnswer =
  | { type: 'choice'; choice: string; probabilities?: Record<string, number> }
  | { type: 'boolean'; probability: number }
  | { type: 'score'; score: number; probabilities?: Record<string, number> }
  | { type: 'refusal' };

export interface DecideRequest {
  state: string;
  questions: Record<string, DecisionQuestion>;
  abortSignal?: AbortSignal;
}

export interface DecideResult {
  answers: Record<string, DecisionAnswer>;
  model: string;
  cached: boolean;
  latencyMs: number;
}

export interface DecisionPort {
  decide(req: DecideRequest): Promise<DecideResult>;
  readonly model: string;
}

export interface DecisionPortOptions {
  secrets: SecretStore;
  baseUrl?: string;
  model?: string;
  cacheDir?: string;
  tracePath?: string;
  timeoutMs?: number;
}

interface CachedAnswer {
  answers: Record<string, DecisionAnswer>;
  model: string;
  at: string;
}

function hashRequest(req: DecideRequest): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify({ state: req.state, questions: req.questions }))
    .digest('hex');
}

/**
 * 把自有 DecisionQuestion 映射为 JEV `/v1/systemone` 的请求体。
 * 与现有 `JevJudgeClient` 使用同一后端协议，但支持多问题与概率分布。
 */
function toSystemOneBody(model: string, req: DecideRequest) {
  const questions: Record<string, unknown> = {};
  for (const [id, q] of Object.entries(req.questions)) {
    if (q.type === 'choice') {
      questions[id] = { type: 'choice', instructions: q.instructions, criteria: q.criteria };
    } else if (q.type === 'boolean') {
      questions[id] = { type: 'boolean', instructions: q.instructions, criteria: q.criteria };
    } else {
      questions[id] = {
        type: 'score',
        instructions: q.instructions,
        criteria: q.criteria,
      };
    }
  }
  return { model, state: { text: req.state }, questions };
}

function parseAnswers(raw: unknown, questions: Record<string, DecisionQuestion>) {
  const answers: Record<string, DecisionAnswer> = {};
  const source = (raw as { answers?: Record<string, Record<string, unknown>> })?.answers ?? {};
  for (const [id, q] of Object.entries(questions)) {
    const a = source[id];
    if (!a) {
      answers[id] = { type: 'refusal' };
      continue;
    }
    if (q.type === 'choice') {
      const choice = typeof a.choice === 'string' ? a.choice : null;
      if (!choice) {
        answers[id] = { type: 'refusal' };
        continue;
      }
      const probabilities =
        a.probabilities && typeof a.probabilities === 'object'
          ? (a.probabilities as Record<string, number>)
          : undefined;
      answers[id] = { type: 'choice', choice, probabilities };
    } else if (q.type === 'boolean') {
      const p = typeof a.probability === 'number' ? a.probability : null;
      answers[id] = p === null ? { type: 'refusal' } : { type: 'boolean', probability: p };
    } else {
      const s = typeof a.score === 'number' ? a.score : null;
      answers[id] = s === null ? { type: 'refusal' } : { type: 'score', score: s };
    }
  }
  return answers;
}

class JevDecisionPort implements DecisionPort {
  readonly model: string;
  private readonly cache = new Map<string, CachedAnswer>();
  private readonly timeoutMs: number;
  private readonly decisionModel: Experimental_DecisionModelV4;

  constructor(private readonly opts: DecisionPortOptions) {
    this.model = opts.model ?? getCbrEnv().JEV_MODEL ?? 'jev-1.14.0';
    this.timeoutMs = opts.timeoutMs ?? 15_000;
    this.loadCache();
    this.decisionModel = {
      specificationVersion: 'v4',
      provider: 'typesafe',
      modelId: this.model,
      supportedQuestionTypes: ['choice', 'boolean', 'score'],
      doDecide: async (options) => {
        const key0 = await this.opts.secrets.get('TYPESAFE_API_KEY');
        if (!key0) {
          return {
            answers: refusalFor(options.questions as unknown as Record<string, DecisionQuestion>) as Record<
              string,
              Experimental_DecisionModelV4Answer
            >,
            warnings: [{ type: 'other', message: 'TYPESAFE_API_KEY missing' }],
          };
        }
        const baseUrl = (this.opts.baseUrl ?? getCbrEnv().JEV_BASE_URL ?? 'https://api.typesafe.ai').replace(
          /\/$/,
          '',
        );
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        options.abortSignal?.addEventListener('abort', () => controller.abort(), { once: true });
        try {
          const stateText = typeof options.state === 'string' ? options.state : JSON.stringify(options.state);
          const resp = await proxyAwareFetch(`${baseUrl}/v1/systemone`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${key0}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(
              toSystemOneBody(this.model, {
                state: stateText,
                questions: options.questions as unknown as Record<string, DecisionQuestion>,
              }),
            ),
            signal: controller.signal,
          });
          if (!resp.ok) {
            return {
              answers: refusalFor(options.questions as unknown as Record<string, DecisionQuestion>) as Record<
                string,
                Experimental_DecisionModelV4Answer
              >,
              warnings: [{ type: 'other', message: `http_${resp.status}` }],
            };
          }
          const data = await resp.json();
          return {
            answers: parseAnswers(
              data,
              options.questions as unknown as Record<string, DecisionQuestion>,
            ) as Record<string, Experimental_DecisionModelV4Answer>,
            warnings: [],
          };
        } catch {
          return {
            answers: refusalFor(options.questions as unknown as Record<string, DecisionQuestion>) as Record<
              string,
              Experimental_DecisionModelV4Answer
            >,
            warnings: [{ type: 'other', message: 'request_failed' }],
          };
        } finally {
          clearTimeout(timer);
        }
      },
    };
  }

  private get cacheFile(): string | null {
    return this.opts.cacheDir ? path.join(this.opts.cacheDir, 'jev-decisions.json') : null;
  }

  private loadCache() {
    const file = this.cacheFile;
    if (!file || !fs.existsSync(file)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, CachedAnswer>;
      for (const [k, v] of Object.entries(parsed)) this.cache.set(k, v);
    } catch {
      /* 缓存损坏时按空缓存处理，不阻断主流程。 */
    }
  }

  private persistCache() {
    const file = this.cacheFile;
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.cache)), 'utf8');
    fs.renameSync(tmp, file);
  }

  private trace(record: Record<string, unknown>) {
    if (!this.opts.tracePath) return;
    fs.mkdirSync(path.dirname(this.opts.tracePath), { recursive: true });
    fs.appendFileSync(this.opts.tracePath, `${JSON.stringify(record)}\n`, 'utf8');
  }

  async decide(req: DecideRequest): Promise<DecideResult> {
    const started = Date.now();
    const key = hashRequest(req);
    const hit = this.cache.get(key);
    if (hit) {
      return { answers: hit.answers, model: hit.model, cached: true, latencyMs: 0 };
    }

    try {
      const result = await experimental_decide({
        model: this.decisionModel,
        state: req.state,
        questions: req.questions as Record<string, Experimental_DecisionModelV4Question>,
        abortSignal: req.abortSignal,
        maxRetries: 0,
      });
      const answers = result.answers as unknown as Record<string, DecisionAnswer>;
      const hasNonRefusal = Object.values(answers).some((a) => a.type !== 'refusal');
      const entry: CachedAnswer = { answers, model: this.model, at: new Date().toISOString() };
      if (hasNonRefusal) {
        this.cache.set(key, entry);
        this.persistCache();
      }
      this.trace({
        ts: entry.at,
        key,
        model: this.model,
        outcome: hasNonRefusal ? 'ok' : 'refusal',
        answers,
      });
      return { answers, model: this.model, cached: false, latencyMs: Date.now() - started };
    } catch {
      const answers = refusalFor(req.questions);
      this.trace({ ts: new Date().toISOString(), key, model: this.model, outcome: 'error', answers });
      return { answers, model: this.model, cached: false, latencyMs: Date.now() - started };
    }
  }
}

function refusalFor(questions: Record<string, DecisionQuestion>): Record<string, DecisionAnswer> {
  return Object.fromEntries(Object.keys(questions).map((id) => [id, { type: 'refusal' } as const]));
}

export function createDecisionPort(opts: DecisionPortOptions): DecisionPort {
  return new JevDecisionPort(opts);
}

/**
 * 从 decision 结果推导「离散控制流」判断。
 * 这是业务层唯一需要的解释层：refusal / 低概率 → undecided。
 */
export function interpretChoice(
  answer: DecisionAnswer | undefined,
  threshold = 0.6,
): { choice: string | null; confidence: number | null; undecided: boolean } {
  if (!answer || answer.type === 'refusal') {
    return { choice: null, confidence: null, undecided: true };
  }
  if (answer.type !== 'choice') {
    return { choice: null, confidence: null, undecided: true };
  }
  const confidence = answer.probabilities?.[answer.choice] ?? null;
  if (confidence !== null && confidence < threshold) {
    return { choice: null, confidence, undecided: true };
  }
  return { choice: answer.choice, confidence, undecided: false };
}

export interface JevVerdict {
  choice: 'confirmed' | 'refuted' | 'uncertain' | 'undecided';
  confidence: number | null;
  judge_available: boolean;
  rationale: string;
}

export async function verifyClaimWithPort(
  port: DecisionPort | undefined,
  claimText: string,
  evidenceText: string,
): Promise<JevVerdict> {
  if (!port) {
    return {
      choice: 'undecided',
      confidence: null,
      judge_available: false,
      rationale: '裁判不可用（未使用模型判断，无置信度）：未配置 DecisionPort，需人工审核。',
    };
  }
  const res = await port.decide({
    state: JSON.stringify({ claim: claimText, evidence: evidenceText }),
    questions: {
      verdict: {
        type: 'choice',
        instructions: '判断该风险主张是否得到所附证据的严格支持。',
        criteria: {
          confirmed: '证据明确支持该主张',
          refuted: '证据与该主张相矛盾',
          uncertain: '证据不足以判定',
        },
      },
    },
  });
  const ans = res.answers.verdict;
  if (!ans || ans.type !== 'choice') {
    return {
      choice: 'undecided',
      confidence: null,
      judge_available: false,
      rationale: '裁判不可用（未使用模型判断，无置信度）：返回非 choice 或拒绝，需人工审核。',
    };
  }
  const choice = ans.choice === 'confirmed' || ans.choice === 'refuted' ? ans.choice : 'uncertain';
  return {
    choice,
    confidence: ans.probabilities?.[ans.choice] ?? null,
    judge_available: true,
    rationale: `JEV 语义裁判 (${res.model}) 判定为 ${choice}`,
  };
}

export interface ClaimVerdictInput {
  claimId: string;
  claimText: string;
  evidenceText: string;
}

export interface ClaimVerdict {
  claim_id: string;
  choice: 'confirmed' | 'refuted' | 'uncertain' | 'undecided';
  confidence: number | null;
  judge_available: boolean;
  rationale: string;
}

/**
 * 批量主张语义核验（R2 统一走 DecisionPort）。
 *
 * 与逐个调用 JEV 相比：一次 `decide` 提交全部主张，显著降低串行延迟；
 * 缓存与 trace 由 DecisionPort 统一负责，离线重放与消融可直接复用。
 * 不可用 / 低置信度统一 `undecided`（绝不自动判 confirmed）。
 */
export async function verifyClaims(
  port: DecisionPort | undefined,
  claims: ClaimVerdictInput[],
  threshold = 0.6,
): Promise<ClaimVerdict[]> {
  if (claims.length === 0) return [];
  if (!port) {
    return claims.map((c) => ({
      claim_id: c.claimId,
      choice: 'undecided',
      confidence: null,
      judge_available: false,
      rationale: '决策层未配置（未使用模型判断，无置信度），需人工审核。',
    }));
  }

  const questions: Record<string, DecisionQuestion> = {};
  for (const c of claims) {
    questions[c.claimId] = {
      type: 'choice',
      instructions: '判断该风险主张是否得到所附证据的严格支持。',
      criteria: {
        confirmed: '证据明确支持该主张',
        refuted: '证据与该主张相矛盾',
        uncertain: '证据不足以判定',
      },
    };
  }

  const state = JSON.stringify(
    claims.map((c) => ({ id: c.claimId, claim: c.claimText, evidence: c.evidenceText })),
  );
  const res = await port.decide({ state, questions });

  return claims.map((c) => {
    const interpreted = interpretChoice(res.answers[c.claimId], threshold);
    if (interpreted.undecided || !interpreted.choice) {
      return {
        claim_id: c.claimId,
        choice: 'undecided',
        confidence: interpreted.confidence,
        judge_available: true,
        rationale: `决策层未能给出高置信判断（model=${res.model}），需人工审核。`,
      };
    }
    const choice =
      interpreted.choice === 'confirmed' || interpreted.choice === 'refuted'
        ? interpreted.choice
        : 'uncertain';
    return {
      claim_id: c.claimId,
      choice,
      confidence: interpreted.confidence,
      judge_available: true,
      rationale: `决策层 (${res.model}) 判定为 ${choice}`,
    };
  });
}
