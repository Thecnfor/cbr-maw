import type {
  Attribution,
  CardDelta,
  ConclusionDelta,
  DataLayerDelta,
  DecisionCard,
  HorizonDelta,
} from '@cbr-maw/contracts';

import { ACTION_ZH } from '../agents/r2-r5-stages.js';

const actionZh = (action: string) => (ACTION_ZH as Record<string, string>)[action] ?? '其他动作';

export type { Attribution, CardDelta, ConclusionDelta, DataLayerDelta, HorizonDelta };

/**
 * 三层差异：数据层 / 结论层 / 归因。
 *
 * 设计约束：
 * - 差异必须**可验证**，不能是 LLM 编的故事。归因只允许建立在
 *   「证据编号集合的增减 + 该编号的实际数值」之上。
 * - 无实质变化时明确静默，不制造噪音告警。
 */

const EMPTY_HORIZONS: HorizonDelta = { h5: null, h10: null, h20: null };

function evidenceSeriesKey(card: DecisionCard, id: string): string | null {
  const ev = card.evidence.find((e) => e.evidence_id === id);
  if (!ev) return null;
  // 工具证据用 tool 名区分；kb 证据用来源+定位区分；信号单列。
  if (ev.kind === 'tool') return `tool:${ev.tool ?? 'unknown'}`;
  if (ev.kind === 'kb') return `kb:${ev.source ?? 'unknown'}:${ev.locator ?? ''}`;
  return `signal:${ev.tool ?? 'signal'}`;
}

function numDelta(from: number | null | undefined, to: number | null | undefined): number | null {
  if (typeof from !== 'number' || typeof to !== 'number') return null;
  return Number((to - from).toFixed(4));
}

/** 变化幅度阈值：低于此值视为噪声。 */
export const MATERIALITY = {
  probability: 0.05,
  confidence: 0.05,
};

export function computeDelta(prev: DecisionCard | null, curr: DecisionCard): CardDelta {
  if (!prev) {
    return {
      has_baseline: false,
      data: {
        new_series: [],
        coverage_from: null,
        coverage_to: curr.coverage?.ratio ?? null,
        dims_from: null,
        dims_to: curr.coverage?.dims_covered ?? null,
      },
      conclusions: {
        risk_level: null,
        confidence: null,
        horizons: EMPTY_HORIZONS,
        actions: [],
        conflicts_added: 0,
        conflicts_resolved: 0,
        new_kb_citations: 0,
      },
      attributions: [],
      material: true,
      quiet_reason: undefined,
    };
  }

  // ---- 数据层 ----
  const prevKeys = new Set(
    prev.evidence.map((e) => evidenceSeriesKey(prev, e.evidence_id)).filter((k): k is string => k !== null),
  );
  const currKeys = new Set(
    curr.evidence.map((e) => evidenceSeriesKey(curr, e.evidence_id)).filter((k): k is string => k !== null),
  );
  const newSeries = [...currKeys].filter((k) => !prevKeys.has(k));

  // ---- 结论层 ----
  const riskLevel =
    prev.risk_level !== curr.risk_level ? { from: prev.risk_level, to: curr.risk_level } : null;

  const confidenceDelta =
    Math.abs(curr.confidence - prev.confidence) >= MATERIALITY.confidence
      ? { from: prev.confidence, to: curr.confidence }
      : null;

  const horizons: HorizonDelta = {
    h5: numDelta(prev.horizon_probs.h5, curr.horizon_probs.h5),
    h10: numDelta(prev.horizon_probs.h10, curr.horizon_probs.h10),
    h20: numDelta(prev.horizon_probs.h20, curr.horizon_probs.h20),
  };

  const prevActions = new Map(prev.role_cards.map((r) => [r.role, r.recommended_action]));
  const actions = curr.role_cards
    .map((r) => ({ role: r.role, from: prevActions.get(r.role) ?? '—', to: r.recommended_action }))
    .filter((a) => a.from !== a.to);

  const prevConflictIds = new Set(prev.conflicts.map((c) => c.conflict_id));
  const conflictsAdded = curr.conflicts.filter(
    (c) => !prevConflictIds.has(c.conflict_id) && !c.resolved,
  ).length;
  const conflictsResolved = curr.conflicts.filter(
    (c) => !prevConflictIds.has(c.conflict_id) && c.resolved,
  ).length;

  const prevKb = new Set(prev.evidence.filter((e) => e.kind === 'kb').map((e) => e.evidence_id));
  const newKb = curr.evidence.filter((e) => e.kind === 'kb' && !prevKb.has(e.evidence_id)).length;

  // ---- 归因 ----
  const attributions: Attribution[] = [];
  if (newSeries.length > 0) {
    const ids = curr.evidence
      .filter((e) => newSeries.includes(evidenceSeriesKey(curr, e.evidence_id) ?? ''))
      .map((e) => e.evidence_id);
    attributions.push({
      target: '数据层',
      evidence_ids: ids,
      statement: `相较上次研判新增 ${newSeries.length} 类证据来源：${newSeries.join('、')}`,
    });
  }
  if (riskLevel) {
    attributions.push({
      target: '风险等级',
      evidence_ids: curr.evidence.filter((e) => e.kind === 'tool').map((e) => e.evidence_id),
      statement: `等级由 ${riskLevel.from} 变为 ${riskLevel.to}；依据为本次定量证据（${curr.evidence.filter((e) => e.kind === 'tool').length} 条工具证据）`,
    });
  }
  for (const a of actions) {
    const roleCard = curr.role_cards.find((r) => r.role === a.role);
    attributions.push({
      target: `主体行动 · ${roleCard?.display_name ?? a.role}`,
      evidence_ids: roleCard?.claims.flatMap((c) => c.evidence_ids).slice(0, 5) ?? [],
      statement: `${roleCard?.display_name ?? a.role} 的离散行动由 ${actionZh(a.from)} 改为 ${actionZh(a.to)}`,
    });
  }
  if (conflictsAdded > 0) {
    attributions.push({
      target: '冲突',
      evidence_ids: [],
      statement: `新增 ${conflictsAdded} 项未决跨主体冲突`,
    });
  }

  // ---- 实质性判定 ----
  const horizonMoved = [horizons.h5, horizons.h10, horizons.h20].some(
    (d) => d !== null && Math.abs(d) >= MATERIALITY.probability,
  );
  const material =
    Boolean(riskLevel) ||
    actions.length > 0 ||
    conflictsAdded > 0 ||
    horizonMoved ||
    Boolean(confidenceDelta);

  let quietReason: string | undefined;
  if (!material) {
    const bits: string[] = [];
    if (newSeries.length > 0) bits.push(`数据更新（${newSeries.length} 类证据来源）`);
    if (newKb > 0) bits.push(`新增 ${newKb} 条引文`);
    quietReason =
      bits.length > 0
        ? `${bits.join('、')}，但风险等级、三主体行动与分期限概率均未出现实质变化`
        : '自上次研判以来无新证据，风险等级、三主体行动与分期限概率均未变化';
  }

  return {
    has_baseline: true,
    baseline_run_id: prev.run_id,
    baseline_at: prev.created_at,
    data: {
      new_series: newSeries,
      coverage_from: prev.coverage?.ratio ?? null,
      coverage_to: curr.coverage?.ratio ?? null,
      dims_from: prev.coverage?.dims_covered ?? null,
      dims_to: curr.coverage?.dims_covered ?? null,
    },
    conclusions: {
      risk_level: riskLevel,
      confidence: confidenceDelta,
      horizons,
      actions,
      conflicts_added: conflictsAdded,
      conflicts_resolved: conflictsResolved,
      new_kb_citations: newKb,
    },
    attributions,
    material,
    quiet_reason: quietReason,
  };
}

/** 通知标题：只放变化，不放整份报告。 */
export function notificationSummary(delta: CardDelta, card: DecisionCard): { title: string; body: string } {
  if (!delta.material) {
    return { title: '无实质变化', body: delta.quiet_reason ?? '自上次研判以来无实质变化' };
  }
  const parts: string[] = [];
  if (delta.conclusions.risk_level) {
    parts.push(`等级 ${delta.conclusions.risk_level.from} → ${delta.conclusions.risk_level.to}`);
  }
  for (const a of delta.conclusions.actions.slice(0, 2)) {
    parts.push(`${a.role} ${a.from} → ${a.to}`);
  }
  if (delta.conclusions.conflicts_added > 0) {
    parts.push(`新增 ${delta.conclusions.conflicts_added} 项未决冲突`);
  }
  return {
    title: `${card.as_of.slice(0, 10)} 风险变化：${card.risk_level.toUpperCase()}`,
    body: parts.join('；') || card.headline,
  };
}
