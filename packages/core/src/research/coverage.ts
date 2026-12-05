/**
 * 覆盖度分级与置信度推导。
 *
 * 两个必须分开的系统级事实：
 * 1. **覆盖度**是数据完整性的客观度量（6 维里可用几维、序列是否陈旧）。
 * 2. **置信度**是这次结论有多可信，必须随证据变化，不能是常数。
 *
 * 历史实现把置信度写成 `quantVerified ? 0.82 : 0.42`，对金融客户不可辩护：
 * 3 条序列和 23 条序列得到的置信度完全一样。这里改为结构化加权，每一项
 * 都能从决策卡已有字段算出来，并且可以展开给客户看。
 */

export const CFSI_DIMENSIONS = ['equity', 'bond', 'crossborder', 'credit', 'fx', 'global'] as const;
export type CfsiDimension = (typeof CFSI_DIMENSIONS)[number];

export interface CoverageInput {
  /** 当日可用维度（来自 cfsi.compute 的 dims keys）。 */
  availableDims: string[];
  /** 当日缺失维度（来自 missing_dims）。 */
  missingDims: string[];
  /** 序列陈旧情况：超过阈值的序列数 / 总数。 */
  staleSeries?: number;
  totalSeries?: number;
}

export type CoverageTier = 'official' | 'reference' | 'insufficient';

export interface CoverageAssessment {
  tier: CoverageTier;
  /** 已覆盖维度数 / 6。 */
  dimsCovered: number;
  dimsTotal: number;
  ratio: number;
  /** 是否允许产生告警、是否进命中台账。 */
  alertEligible: boolean;
  ledgerEligible: boolean;
  /** 给人看的一句话判定。 */
  label: string;
  /** 缺口明细，驱动"可操作缺口卡片"。 */
  gaps: Array<{ dimension: string; reason: string; action: 'collect' | 'upload' }>;
}

/**
 * 维度 → 驱动序列（用于告诉用户"去补哪条数据"）。
 * 与 kernel 的 CFSI 维度定义一致。
 */
export const DIMENSION_SERIES: Record<CfsiDimension, { series: string[]; label: string }> = {
  equity: { series: ['market.cn_equity.csi300', 'market.cn_equity.csi500'], label: '股票市场压力' },
  bond: {
    series: ['market.cn_bond.cgb_10y', 'market.cn_bond.cgb_2y', 'market.cn_bond.repo_7d'],
    label: '债券与资金面压力',
  },
  crossborder: {
    series: [
      'crossborder.flows.northbound_net',
      'crossborder.flows.southbound_net',
      'crossborder.flows.ah_premium',
    ],
    label: '跨境资金压力',
  },
  credit: { series: ['rates.credit.aa_spread'], label: '信用风险溢价' },
  fx: { series: ['market.fx.usdcny', 'market.fx.usdcnh'], label: '人民币汇率压力' },
  global: {
    series: ['market.global.vix', 'market.global.sp500', 'market.global.us10y'],
    label: '全球风险传导',
  },
};

export function assessCoverage(input: CoverageInput): CoverageAssessment {
  const available = new Set(input.availableDims);
  const dimsCovered = CFSI_DIMENSIONS.filter((d) => available.has(d)).length;
  const ratio = dimsCovered / CFSI_DIMENSIONS.length;

  // 分级门槛：
  //   >= 5/6 → official（正式，可告警、可进台账）
  //   3~4/6 → reference（参考级，只展示数值，不告警、不进台账）
  //   < 3/6 → insufficient（拒绝出结论）
  const tier: CoverageTier = dimsCovered >= 5 ? 'official' : dimsCovered >= 3 ? 'reference' : 'insufficient';

  const gaps = input.missingDims
    .filter((d): d is CfsiDimension => (CFSI_DIMENSIONS as readonly string[]).includes(d))
    .map((dimension) => {
      const spec = DIMENSION_SERIES[dimension];
      // 该维度所有驱动序列都从未入库 → 去采集；否则说明部分有数据、需补上传。
      return {
        dimension,
        reason: `${spec.label}缺少可用输入序列（驱动：${spec.series.join(' / ')}）`,
        action: 'collect' as const,
      };
    });

  const label =
    tier === 'official'
      ? `正式口径 · ${dimsCovered}/6 维（可产生告警）`
      : tier === 'reference'
        ? `参考级 · ${dimsCovered}/6 维（不产生告警、不进命中台账）`
        : `数据不足 · ${dimsCovered}/6 维（拒绝出结论）`;

  return {
    tier,
    dimsCovered,
    dimsTotal: CFSI_DIMENSIONS.length,
    ratio,
    alertEligible: tier === 'official',
    ledgerEligible: tier === 'official',
    label,
    gaps,
  };
}

export interface ConfidenceFactors {
  /** 证据覆盖：有数值的工具证据数 / 期望数（按主体数 × 每主体工具数估算）。 */
  evidenceCoverage: number;
  /** 语义核验通过率：confirmed / 全部核验（uncertain 记 0.5）。 */
  semanticPass: number;
  /** 无未决冲突：1 - resolved=false 占比。 */
  conflictClear: number;
  /** 主体一致度：三主体行动相同为 1，全不同为 0。 */
  subjectAgreement: number;
  /** 数据覆盖：来自 assessCoverage().ratio。 */
  dataCoverage: number;
  /** 裁判可用：JEV 是否真实参与（回退时给低权重）。 */
  judgeAvailable: number;
}

export interface ConfidenceBreakdown {
  confidence: number;
  factors: ConfidenceFactors;
  /** 各因子权重，用于界面展示"为什么是这个数"。 */
  weights: ConfidenceFactors;
  /** 拉低置信度的主要原因，供界面直接说明。 */
  limiting: string[];
}

/** 权重合计为 1；证据与数据覆盖最重要。 */
export const CONFIDENCE_WEIGHTS: ConfidenceFactors = {
  evidenceCoverage: 0.26,
  semanticPass: 0.2,
  conflictClear: 0.14,
  subjectAgreement: 0.12,
  dataCoverage: 0.18,
  judgeAvailable: 0.1,
};

const CONFIDENCE_LABELS: Record<keyof ConfidenceFactors, string> = {
  evidenceCoverage: '证据覆盖',
  semanticPass: '语义核验通过率',
  conflictClear: '冲突清晰度',
  subjectAgreement: '主体一致度',
  dataCoverage: '数据覆盖度',
  judgeAvailable: '语义裁判可用性',
};

export function deriveConfidence(factors: ConfidenceFactors): ConfidenceBreakdown {
  let score = 0;
  for (const key of Object.keys(CONFIDENCE_WEIGHTS) as Array<keyof ConfidenceFactors>) {
    const raw = factors[key];
    const clamped = Number.isFinite(raw) ? Math.min(1, Math.max(0, raw)) : 0;
    score += clamped * CONFIDENCE_WEIGHTS[key];
  }

  // FR-05 的硬约束保留：没有任何定量工具证据时，置信度不得超过 0.45。
  if (factors.evidenceCoverage <= 0) score = Math.min(score, 0.45);

  const limiting: string[] = [];
  for (const key of Object.keys(CONFIDENCE_WEIGHTS) as Array<keyof ConfidenceFactors>) {
    if (factors[key] < 0.6) {
      limiting.push(`${CONFIDENCE_LABELS[key]}偏低（${(factors[key] * 100).toFixed(0)}%）`);
    }
  }

  return {
    confidence: Number(score.toFixed(3)),
    factors,
    weights: CONFIDENCE_WEIGHTS,
    limiting,
  };
}

/** 从决策卡字段推导各因子（不引入新数据源）。 */
export function factorsFromCard(card: {
  evidence: Array<{ kind: string; value?: number | null }>;
  semantic_checks: Array<{ verdict: string; judge_available?: boolean }>;
  conflicts: Array<{ resolved: boolean }>;
  role_cards: Array<{ recommended_action: string }>;
  coverage?: { ratio: number };
}): ConfidenceFactors {
  const toolEvidence = card.evidence.filter((e) => e.kind === 'tool').length;
  // 期望值：三主体 × 4 个确定性工具。
  const expectedEvidence = 12;
  const evidenceCoverage = Math.min(1, toolEvidence / expectedEvidence);

  const checks = card.semantic_checks;
  const semanticPass =
    checks.length === 0
      ? 0
      : checks.reduce(
          (s, c) =>
            s +
            (c.verdict === 'confirmed'
              ? 1
              : c.verdict === 'uncertain'
                ? 0.5
                : // undecided 表示裁判未给出判断，既不加分也不当作通过。
                  0),
          0,
        ) / checks.length;

  const conflictClear =
    card.conflicts.length === 0 ? 1 : card.conflicts.filter((c) => c.resolved).length / card.conflicts.length;

  const actions = card.role_cards.map((r) => r.recommended_action);
  const uniq = new Set(actions).size;
  const subjectAgreement =
    actions.length === 0 ? 0 : actions.length === 1 ? 1 : 1 - (uniq - 1) / Math.max(1, actions.length - 1);

  const judgeAvailable = checks.some((c) => c.judge_available) ? 1 : 0;
  const dataCoverage = card.coverage?.ratio ?? 0;

  return { evidenceCoverage, semanticPass, conflictClear, subjectAgreement, dataCoverage, judgeAvailable };
}
