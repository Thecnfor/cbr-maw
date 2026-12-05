import type { DecisionCard } from '@cbr-maw/contracts';

/**
 * 评测硬门槛（harness-redesign §13.2）。
 *
 * 四项一票否决的硬指标，用于证明「新方法真的更好」而非看起来更好：
 * 1. PIT 未来泄漏数必须 = 0；
 * 2. LLM 自产数值数必须 = 0（数值主张必须绑定确定性工具证据）；
 * 3. 正式 claim 证据绑定率必须 = 100%；
 * 4. 越权工具/信息访问数必须 = 0。
 *
 * 这是纯函数、零网络、零 LLM 的确定性判定，可直接在 CI 对离线重放的
 * 决策卡批量执行，任一卡片触发硬门槛即整体判不通过。
 */

export type GateId =
  | 'pit_leakage'
  | 'llm_literal_numbers'
  | 'claim_evidence_binding'
  | 'permission_violations';

export interface GateResult {
  id: GateId;
  label: string;
  passed: boolean;
  /** 违规计数（binding 门为未绑定数）。 */
  violations: number;
  /** 人读的一句话结论。 */
  detail: string;
  /** 违规样本（最多 5 条），便于定位。 */
  samples: string[];
}

export interface EvaluationReport {
  cards: number;
  passed: boolean;
  gates: GateResult[];
  /** 触发的硬门槛 id 列表；空表示全过。 */
  failed: GateId[];
}

/** 单卡：数值主张必须绑定「工具证据」（kind=tool 且带数值）。 */
function llmLiteralNumbers(card: DecisionCard): string[] {
  const toolEvidence = new Set(
    card.evidence.filter((e) => e.kind === 'tool' && typeof e.value === 'number').map((e) => e.evidence_id),
  );
  const offenders: string[] = [];
  for (const rc of card.role_cards) {
    for (const claim of rc.claims) {
      if (claim.claim_type !== 'numeric') continue;
      const hasTool = claim.evidence_ids.some((id) => toolEvidence.has(id));
      if (!hasTool) offenders.push(`${card.run_id}/${claim.claim_id}`);
    }
  }
  return offenders;
}

/** 单卡：每条正式主张都必须绑定至少一条存在于证据池的证据。 */
function unboundClaims(card: DecisionCard): string[] {
  const pool = new Set(card.evidence.map((e) => e.evidence_id));
  const offenders: string[] = [];
  for (const rc of card.role_cards) {
    for (const claim of rc.claims) {
      const bound = claim.evidence_ids.some((id) => pool.has(id));
      if (!bound) offenders.push(`${card.run_id}/${claim.claim_id}`);
    }
  }
  return offenders;
}

function sample(list: string[]): string[] {
  return list.slice(0, 5);
}

/** 对一批决策卡执行四项硬门槛判定。 */
export function evaluateCards(cards: DecisionCard[]): EvaluationReport {
  const pitOffenders: string[] = [];
  const literalOffenders: string[] = [];
  const bindingOffenders: string[] = [];
  const permissionOffenders: string[] = [];

  for (const card of cards) {
    if ((card.verification?.pit_leakage_count ?? 0) > 0) {
      pitOffenders.push(`${card.run_id}(${card.verification.pit_leakage_count})`);
    }
    literalOffenders.push(...llmLiteralNumbers(card));
    bindingOffenders.push(...unboundClaims(card));
    if ((card.verification?.permission_violations ?? 0) > 0) {
      permissionOffenders.push(`${card.run_id}(${card.verification.permission_violations})`);
    }
  }

  const gates: GateResult[] = [
    {
      id: 'pit_leakage',
      label: 'PIT 未来泄漏数 = 0',
      passed: pitOffenders.length === 0,
      violations: pitOffenders.length,
      detail: pitOffenders.length === 0 ? '无未来信息泄漏。' : `${pitOffenders.length} 张卡存在 PIT 泄漏。`,
      samples: sample(pitOffenders),
    },
    {
      id: 'llm_literal_numbers',
      label: 'LLM 自产数值数 = 0',
      passed: literalOffenders.length === 0,
      violations: literalOffenders.length,
      detail:
        literalOffenders.length === 0
          ? '所有数值主张均绑定确定性工具证据。'
          : `${literalOffenders.length} 条数值主张未绑定工具证据。`,
      samples: sample(literalOffenders),
    },
    {
      id: 'claim_evidence_binding',
      label: 'claim 证据绑定率 = 100%',
      passed: bindingOffenders.length === 0,
      violations: bindingOffenders.length,
      detail:
        bindingOffenders.length === 0
          ? '所有主张均绑定有效证据。'
          : `${bindingOffenders.length} 条主张未绑定有效证据。`,
      samples: sample(bindingOffenders),
    },
    {
      id: 'permission_violations',
      label: '越权访问数 = 0',
      passed: permissionOffenders.length === 0,
      violations: permissionOffenders.length,
      detail:
        permissionOffenders.length === 0
          ? '无越权工具/信息访问。'
          : `${permissionOffenders.length} 张卡存在越权访问。`,
      samples: sample(permissionOffenders),
    },
  ];

  const failed = gates.filter((g) => !g.passed).map((g) => g.id);
  return { cards: cards.length, passed: failed.length === 0, gates, failed };
}
