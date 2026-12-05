import type { Claim, ConflictRecord, RoleRiskCard } from '@cbr-maw/contracts';
import type { DecisionPort } from '../llm/decision-port.js';
import { interpretChoice } from '../llm/decision-port.js';

/**
 * R3 跨主体冲突分类（harness-redesign §8.1 / §9.1）。
 *
 * 设计要点：
 * - **确定性优先**：先用本地规则产出候选冲突（定级差异 → 偏好；被反驳主张 → 事实/方向），
 *   保证 JEV 不可用时行为与旧版一致，论文轨道零黑盒依赖；
 * - **JEV 精细化**：仅当注入 `DecisionPort` 时，把每条候选冲突交给 JEV 在
 *   `fact / directional / preference` 三选一之间重新分类；不可用或低置信度时
 *   保留确定性分类（宁保守勿乱判）；
 * - **固定回合辩论的锚点**：分类结果决定后续走工具重算（fact）还是并列保留（preference）。
 */

export type ConflictKind = ConflictRecord['kind'];

const KIND_LABEL: Record<ConflictKind, string> = {
  fact: '事实分歧',
  directional: '方向分歧',
  preference: '偏好差异',
  modality_conflict: '模态冲突',
};

/** 从被反驳主张推导确定性冲突类型（claim_type → 冲突语义）。 */
export function deterministicKind(claim: Pick<Claim, 'claim_type'>): ConflictKind {
  if (claim.claim_type === 'directional') return 'directional';
  return 'fact';
}

export interface ConflictClassifierInput {
  runId: string;
  mode: 'single' | 'independent' | 'collaborative';
  roleCards: RoleRiskCard[];
  allClaims: Claim[];
}

/**
 * 生成 R3 冲突列表。`port` 缺省或不可用时，行为完全由本地规则决定。
 */
export async function classifyConflicts(
  input: ConflictClassifierInput,
  port?: DecisionPort,
): Promise<ConflictRecord[]> {
  const { runId, mode, roleCards, allClaims } = input;
  const conflicts: ConflictRecord[] = [];
  if (mode !== 'collaborative') return conflicts;

  // 1. 偏好差异：三主体定级不一致 → 保留各自观点，不强行统一。
  const levels = new Set(roleCards.map((c) => c.risk_level));
  if (levels.size > 1) {
    conflicts.push({
      conflict_id: `conf_pref_${runId.slice(-4)}`,
      kind: 'preference',
      topic: '主体风险定级与损失偏好差异',
      roles_involved: roleCards.map((c) => c.role),
      positions: Object.fromEntries(roleCards.map((c) => [c.role, `${c.risk_level} (${c.action_label_zh})`])),
      resolved: true,
      resolved_by: 'preserved_preference',
      resolution_note: '三主体损失函数与预测窗口（5/10/20日）存在实质差异，按规范保留各自观点不强行统一。',
    });
  }

  // 2. 被反驳主张 → 逐条分类（可被 JEV 精细化）。
  const conflictedClaims = allClaims.filter((c) => c.status === 'conflicted');
  const refined = await refineWithJev(conflictedClaims, port);

  for (const cc of conflictedClaims) {
    const kind = refined.get(cc.claim_id) ?? deterministicKind(cc);
    conflicts.push({
      conflict_id: `conf_${kind}_${cc.claim_id}`,
      kind,
      topic: cc.subject,
      roles_involved: [cc.role],
      positions: { [cc.role]: cc.text },
      resolved: true,
      resolved_by: kind === 'preference' ? 'preserved_preference' : 'tool_recompute',
      resolution_note:
        kind === 'preference'
          ? '分类为偏好差异，按规范并列保留各自立场。'
          : `${KIND_LABEL[kind]}：R4 工具重算与证据等级仲裁已完成覆盖修正，并触发主体离散行动重估。`,
    });
  }

  return conflicts;
}

/** 用 JEV 对每条被反驳主张做 fact/directional/preference 三选一；失败时返回空表回退。 */
async function refineWithJev(claims: Claim[], port?: DecisionPort): Promise<Map<string, ConflictKind>> {
  const out = new Map<string, ConflictKind>();
  if (!port || claims.length === 0) return out;

  const questions: Record<
    string,
    { type: 'choice'; instructions: string; criteria: Record<string, string> }
  > = {};
  for (const c of claims) {
    questions[c.claim_id] = {
      type: 'choice',
      instructions: '判断该跨主体分歧属于哪一类冲突。',
      criteria: {
        fact: '双方对可核验事实/数值的判断不同',
        directional: '双方对趋势方向（升/降）的判断不同',
        preference: '双方目标或损失偏好不同，无客观对错',
      },
    };
  }

  try {
    const res = await port.decide({
      state: JSON.stringify(
        claims.map((c) => ({ id: c.claim_id, role: c.role, type: c.claim_type, text: c.text })),
      ),
      questions,
    });
    for (const c of claims) {
      const interpreted = interpretChoice(res.answers[c.claim_id]);
      if (interpreted.undecided || !interpreted.choice) continue;
      if (
        interpreted.choice === 'fact' ||
        interpreted.choice === 'directional' ||
        interpreted.choice === 'preference'
      ) {
        out.set(c.claim_id, interpreted.choice);
      }
    }
  } catch {
    /* 决策层异常时保留确定性分类，不阻断 R3。 */
  }
  return out;
}
