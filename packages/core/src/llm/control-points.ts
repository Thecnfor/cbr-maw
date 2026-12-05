import type { DecisionPort } from '../llm/decision-port.js';
import { interpretChoice } from '../llm/decision-port.js';

/**
 * JEV 统一决策层的其余控制点（harness-redesign §8.1）。
 *
 * 设计原则（fix.md #3）：
 * - **只接管真正非确定性的语义分支**；步数/字数/权限等级等确定性阈值留在本地；
 * - 每个函数都返回「决策 + 是否 undecided」：不可用或低置信度时交保守默认分支，
 *   绝不把低置信当成确定结论；
 * - 全部是纯函数 + 可选 port，可在离线重放与消融中独立开关。
 */

export interface Decision<T> {
  value: T;
  /** 是否由决策层给出（false 表示走了确定性默认分支）。 */
  decided: boolean;
  confidence: number | null;
  rationale: string;
}

/**
 * 探索停止判定：证据是否已充分，决定继续深挖还是收敛汇总。
 * 默认（undecided）保守继续，避免过早收敛漏掉关键证据。
 */
export async function shouldStopExploring(
  port: DecisionPort | undefined,
  input: { question: string; evidenceSummary: string; step: number; maxSteps: number },
  threshold = 0.6,
): Promise<Decision<boolean>> {
  // 确定性硬上限：达到最大步数无条件停止（不消耗 JEV）。
  if (input.step >= input.maxSteps) {
    return { value: true, decided: true, confidence: 1, rationale: '达到最大探索步数，强制收敛。' };
  }
  if (!port) {
    return { value: false, decided: false, confidence: null, rationale: '决策层未配置，保守继续探索。' };
  }
  const res = await port.decide({
    state: JSON.stringify({ question: input.question, evidence: input.evidenceSummary }),
    questions: {
      stop: {
        type: 'boolean',
        instructions: '判断当前证据是否已充分，足以收敛并给出结论。',
        criteria: { true: '证据充分，可收敛', false: '证据不足，应继续检索' },
      },
    },
  });
  const ans = res.answers.stop;
  if (!ans || ans.type !== 'boolean') {
    return { value: false, decided: false, confidence: null, rationale: '决策层未给出判断，保守继续。' };
  }
  const decided = ans.probability >= threshold;
  return {
    value: ans.probability >= 0.5,
    decided,
    confidence: ans.probability,
    rationale: decided
      ? `决策层判断可停止（p=${ans.probability.toFixed(2)}）。`
      : `决策层置信度不足（p=${ans.probability.toFixed(2)}），保守继续。`,
  };
}

/**
 * HITL 升级判定：判断当前动作/不确定性是否需触发人工审批。
 *
 * **硬约束**：`L1`/`L2` 由权限表静态强制触发，JEV 永远只能把模糊的 `L0`
 * 升级为人工，绝不能反向降级高危动作（fix.md #3）。
 */
export async function shouldEscalateToHuman(
  port: DecisionPort | undefined,
  input: { action: string; riskLevel: 'L0' | 'L1' | 'L2'; uncertainty: string },
  threshold = 0.6,
): Promise<Decision<boolean>> {
  // 静态高危：无条件升级，JEV 不可降级。
  if (input.riskLevel === 'L1' || input.riskLevel === 'L2') {
    return {
      value: true,
      decided: true,
      confidence: 1,
      rationale: `动作 ${input.action} 风险等级 ${input.riskLevel}，静态强制人工审批。`,
    };
  }
  if (!port) {
    return { value: false, decided: false, confidence: null, rationale: 'L0 动作且无决策层，默认放行。' };
  }
  const res = await port.decide({
    state: JSON.stringify({ action: input.action, uncertainty: input.uncertainty }),
    questions: {
      escalate: {
        type: 'boolean',
        instructions: '判断该 L0 动作是否存在足以要求人工复核的不确定性。',
        criteria: { true: '存在高风险不确定性，需人工', false: '风险可控，可自动执行' },
      },
    },
  });
  const ans = res.answers.escalate;
  if (!ans || ans.type !== 'boolean') {
    return { value: false, decided: false, confidence: null, rationale: '决策层未给出判断，默认放行。' };
  }
  const decided = ans.probability >= threshold;
  return {
    value: decided ? ans.probability >= 0.5 : false,
    decided,
    confidence: ans.probability,
    rationale: decided
      ? `决策层建议升级人工（p=${ans.probability.toFixed(2)}）。`
      : `决策层判断风险可控（p=${ans.probability.toFixed(2)}）。`,
  };
}

/**
 * OSINT 抓取相关性评分：过滤低相关网页/命中片段，避免噪音进主上下文。
 * 返回 0–1 相关性；未配置决策层时保守返回 1（不过滤），由上游阈值兜底。
 */
export async function scoreRelevance(
  port: DecisionPort | undefined,
  input: { query: string; text: string },
): Promise<Decision<number>> {
  if (!port) {
    return { value: 1, decided: false, confidence: null, rationale: '决策层未配置，默认不过滤。' };
  }
  const res = await port.decide({
    state: JSON.stringify({ query: input.query, text: input.text.slice(0, 2000) }),
    questions: {
      relevance: {
        type: 'score',
        instructions: '评估该文本与查询主题的相关性（0 完全不相关，1 高度相关）。',
        criteria: ['主题一致性', '信息增量', '时效性'],
      },
    },
  });
  const ans = res.answers.relevance;
  if (!ans || ans.type !== 'score') {
    return { value: 1, decided: false, confidence: null, rationale: '决策层未给出评分，默认不过滤。' };
  }
  return {
    value: Math.min(1, Math.max(0, ans.score)),
    decided: true,
    confidence: null,
    rationale: `决策层相关性评分 ${ans.score.toFixed(2)}。`,
  };
}

export const UI_TEMPLATES = [
  'metric_card',
  'comparison_table',
  'timeline',
  'transmission_chain',
  'evidence_card',
] as const;
export type UiTemplate = (typeof UI_TEMPLATES)[number];

/**
 * 动态 UI 模板路由：在对比表、时间线、传导链、证据卡等模板间择优。
 * 未配置决策层时按内容特征走确定性启发式，保证仍有合理默认。
 */
export async function chooseUiTemplate(
  port: DecisionPort | undefined,
  input: { intent: string; payloadShape: string },
): Promise<Decision<UiTemplate>> {
  const heuristic = (): UiTemplate => {
    const s = `${input.intent} ${input.payloadShape}`.toLowerCase();
    if (/(对比|比较|comparison|table)/.test(s)) return 'comparison_table';
    if (/(时间|timeline|历史|序列)/.test(s)) return 'timeline';
    if (/(传导|链路|chain|路径)/.test(s)) return 'transmission_chain';
    if (/(证据|evidence|引用)/.test(s)) return 'evidence_card';
    return 'metric_card';
  };

  if (!port) {
    return {
      value: heuristic(),
      decided: false,
      confidence: null,
      rationale: '决策层未配置，使用启发式模板。',
    };
  }
  const res = await port.decide({
    state: JSON.stringify(input),
    questions: {
      template: {
        type: 'choice',
        instructions: '为该回答选择最合适的展示模板。',
        criteria: Object.fromEntries(UI_TEMPLATES.map((t) => [t, t])),
      },
    },
  });
  const interpreted = interpretChoice(res.answers.template);
  if (interpreted.undecided || !interpreted.choice) {
    return {
      value: heuristic(),
      decided: false,
      confidence: interpreted.confidence,
      rationale: '决策层置信度不足，回退启发式模板。',
    };
  }
  const choice = UI_TEMPLATES.includes(interpreted.choice as UiTemplate)
    ? (interpreted.choice as UiTemplate)
    : heuristic();
  return {
    value: choice,
    decided: true,
    confidence: interpreted.confidence,
    rationale: `决策层选择模板 ${choice}。`,
  };
}
