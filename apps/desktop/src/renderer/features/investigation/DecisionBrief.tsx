import type { DecisionCard, EvidenceItem } from '@cbr-maw/contracts';
import { Badge, Button, Collapse, RiskBadge } from '@cbr-maw/design-system';
import { Building2, ChevronDown, ChevronRight, ShieldCheck, TrendingUp } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { askAssistant } from '../../lib/askAssistant';
import type { Annotation } from '../../lib/types';
import { EvidenceChip } from './EvidenceDrawer';

const ROLE_INK: Record<string, string> = {
  regulator: 'var(--role-regulator-ink)',
  institution: 'var(--role-institution-ink)',
  investor: 'var(--role-investor-ink)',
};

// 三主体用颜色＋图标即可区分；空间不足时优先保留图标，文字逐级缩短。
const ROLE_META: Record<string, { label: string; short: string; Icon: typeof ShieldCheck }> = {
  regulator: { label: '监管主体智能体', short: '监管', Icon: ShieldCheck },
  institution: { label: '机构主体智能体', short: '机构', Icon: Building2 },
  investor: { label: '投资主体智能体', short: '投资', Icon: TrendingUp },
};

const CONFLICT_KIND: Record<string, { label: string; tone: 'ok' | 'warn' | 'info' }> = {
  fact: { label: '事实分歧', tone: 'ok' },
  directional: { label: '方向分歧', tone: 'warn' },
  preference: { label: '偏好分歧', tone: 'info' },
  modality_conflict: { label: '模态冲突', tone: 'warn' },
};

const RESOLVED_BY: Record<string, string> = {
  tool_recompute: '工具重算',
  evidence_grade: '证据分级',
  hitl: '人工裁决',
  preserved_preference: '永久保留偏好',
  unresolved: '待人工裁决',
};

const FACTOR_LABEL: Record<string, string> = {
  evidenceCoverage: '证据覆盖',
  semanticPass: '语义核验',
  conflictClear: '冲突清晰',
  subjectAgreement: '主体一致',
  dataCoverage: '数据覆盖',
  judgeAvailable: '语义裁判',
};

interface DecisionBriefProps {
  card: DecisionCard;
  annotations: Annotation[];
  onInspectEvidence: (item: EvidenceItem) => void;
  onQuickAnnotate: (quote: string) => Promise<void>;
}

/**
 * 公文式交互决策案卷：结论头 + 三主体立场 + 三类分歧矩阵 + 损失与复现凭据，支持划词批注与问助手。
 */
export const DecisionBrief: React.FC<DecisionBriefProps> = ({ card, onInspectEvidence, onQuickAnnotate }) => {
  const [confOpen, setConfOpen] = useState(false);
  const [claimsOpen, setClaimsOpen] = useState<Record<string, boolean>>({});
  const [lossOpen, setLossOpen] = useState(false);
  const [selectionMenu, setSelectionMenu] = useState<{ text: string; top: number; left: number } | null>(
    null,
  );

  const handleMouseUp = () => {
    const sel = window.getSelection();
    const txt = sel ? sel.toString().trim() : '';
    if (txt.length >= 4 && sel && sel.rangeCount > 0) {
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      setSelectionMenu({
        text: txt.slice(0, 120),
        top: Math.max(54, rect.top - 40),
        left: Math.min(window.innerWidth - 200, Math.max(16, rect.left)),
      });
    } else {
      setSelectionMenu(null);
    }
  };

  return (
    /* biome-ignore lint/a11y/noStaticElementInteractions: 文档划词批注交互 */
    <article className="space-y-6" onMouseUp={handleMouseUp}>
      {selectionMenu ? (
        <div
          style={{ top: selectionMenu.top, left: selectionMenu.left }}
          className="fixed z-[var(--z-overlay)] flex items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--surface-overlay)] p-1 shadow-[var(--shadow-e2)]"
        >
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              const quote = selectionMenu.text;
              setSelectionMenu(null);
              void onQuickAnnotate(quote);
            }}
          >
            添加批注
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              const quote = selectionMenu.text;
              setSelectionMenu(null);
              void askAssistant(`请核查这段结论的证据依据：「${quote}」`);
            }}
          >
            问助手
          </Button>
        </div>
      ) : null}

      {/* 1. 结论头 */}
      <header className="border-b border-[var(--border-subtle)] pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <RiskBadge level={card.risk_level} />
          <span className="meta">
            {card.as_of.slice(0, 10)} · {card.mode}
          </span>
          {card.hitl_status === 'pending' ? (
            <Badge tone="warn" pill={false}>
              待人工复核
            </Badge>
          ) : null}
        </div>
        <h1 className="mt-2 text-title font-semibold leading-snug text-pretty text-[var(--text-primary)]">
          {card.headline}
        </h1>
        <p className="mt-1 text-meta text-[var(--text-tertiary)]">
          划选下方任意正文句子可就地添加批注或派单给助手核查。
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3.5 py-2.5 text-dense">
          <div>
            <span className="meta mr-1.5">CFSI 分位</span>
            <span className="font-mono-code font-semibold text-[var(--text-primary)]">
              {typeof card.cfsi_value === 'number' ? card.cfsi_value.toFixed(1) : '—'}
            </span>
          </div>
          <div>
            <span className="meta mr-1.5">提前期</span>
            <span className="font-mono-code font-semibold text-[var(--text-primary)]">
              {card.lead_time_days} 日
            </span>
          </div>
          <div>
            <span className="meta mr-1.5">5/10/20 日高压概率</span>
            <span className="font-mono-code text-[var(--text-primary)]">
              {([card.horizon_probs.h5, card.horizon_probs.h10, card.horizon_probs.h20] as const)
                .map((v) => (typeof v === 'number' ? `${(v * 100).toFixed(1)}%` : '—'))
                .join(' / ')}
            </span>
          </div>
          <Button
            variant="text"
            size="sm"
            className="ml-auto"
            onClick={() => setConfOpen((v) => !v)}
            aria-expanded={confOpen}
          >
            综合置信度 <span className="font-mono-code font-semibold">{card.confidence.toFixed(2)}</span>
            {confOpen ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}
          </Button>
        </div>

        <Collapse open={confOpen && Boolean(card.confidence_breakdown)}>
          {card.confidence_breakdown ? (
            <div className="mt-2 grid grid-cols-2 gap-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] p-3 text-meta @2xl:grid-cols-3">
              {Object.entries(card.confidence_breakdown.factors).map(([k, val]) => {
                const w =
                  card.confidence_breakdown?.weights?.[k as keyof typeof card.confidence_breakdown.weights] ??
                  0;
                return (
                  <div key={k} className="flex items-center justify-between gap-2">
                    <span className="text-[var(--text-secondary)]">{FACTOR_LABEL[k] ?? k}</span>
                    <span className="font-mono-code text-[var(--text-primary)]">
                      {val.toFixed(2)} × {w.toFixed(2)}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : null}
        </Collapse>
      </header>

      {/* 2. 三主体立场与主张 */}
      <section className="space-y-2.5">
        <h2 className="text-dense font-semibold text-[var(--text-primary)]">三主体立场与证据主张</h2>
        <div className="grid grid-cols-1 gap-3 @3xl:grid-cols-3">
          {card.role_cards.map((rc) => {
            const expanded = Boolean(claimsOpen[rc.role]);
            const meta = ROLE_META[rc.role] ?? {
              label: rc.display_name,
              short: rc.display_name.slice(0, 2),
              Icon: Building2,
            };
            return (
              <div
                key={rc.role}
                className="@container flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className="flex min-w-0 items-center gap-1.5 text-dense font-semibold"
                    style={{ color: ROLE_INK[rc.role] ?? 'var(--text-primary)' }}
                  >
                    <meta.Icon className="size-3.5 shrink-0" strokeWidth={1.7} />
                    <span className="hidden truncate @[12rem]:inline">{meta.label}</span>
                    <span className="hidden truncate @[6rem]:inline @[12rem]:hidden">{meta.short}</span>
                  </span>
                  <RiskBadge level={rc.risk_level} />
                </div>
                <div className="text-dense text-[var(--text-primary)]">
                  建议动作：<span className="font-semibold">{rc.action_label_zh}</span>
                </div>
                {rc.action_revised ? (
                  <div className="text-meta text-[var(--info-ink)]">
                    协调修正：{rc.action_revised.from} → {rc.action_revised.to}
                  </div>
                ) : null}
                <p className="text-meta leading-relaxed text-pretty text-[var(--text-secondary)]">
                  {rc.action_rationale}
                </p>
                <Button
                  variant="text"
                  size="sm"
                  className="self-start px-0 text-meta"
                  onClick={() => setClaimsOpen((prev) => ({ ...prev, [rc.role]: !expanded }))}
                >
                  {expanded ? '收起' : '展开'}主张与证据 ({rc.claims.length})
                </Button>
                <Collapse
                  open={expanded}
                  contentClassName="space-y-1.5 border-t border-[var(--border-subtle)] pt-2"
                >
                  {rc.claims.map((cl) => (
                    <div key={cl.claim_id} className="text-meta leading-relaxed text-[var(--text-secondary)]">
                      <span>{cl.text}</span>{' '}
                      {cl.evidence_ids.map((eid) => (
                        <EvidenceChip
                          key={eid}
                          id={eid}
                          evidence={card.evidence}
                          onInspect={onInspectEvidence}
                        />
                      ))}
                    </div>
                  ))}
                </Collapse>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. 跨主体分歧矩阵 */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-dense font-semibold text-[var(--text-primary)]">跨主体分歧与处置</h2>
          <span className="meta">偏好差异永久保留</span>
        </div>
        {card.conflicts.length === 0 ? (
          <p className="text-dense text-[var(--text-tertiary)]">本次研判未识别到跨主体分歧。</p>
        ) : (
          <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)]">
            {card.conflicts.map((c) => {
              const meta = CONFLICT_KIND[c.kind] ?? { label: c.kind, tone: 'warn' as const };
              return (
                <div key={c.conflict_id} className="space-y-1.5 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone={meta.tone} pill={false}>
                      {meta.label}
                    </Badge>
                    <span className="meta">{c.roles_involved.join(' ↔ ')}</span>
                  </div>
                  <div className="text-dense font-medium text-[var(--text-primary)]">{c.topic}</div>
                  <div className="text-meta text-[var(--text-secondary)]">
                    {RESOLVED_BY[c.resolved_by] ?? c.resolved_by}
                    {c.resolution_note ? `：${c.resolution_note}` : ''}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. 行动损失与复现凭据（默认折叠） */}
      <section className="border-t border-[var(--border-subtle)] pt-3">
        <Button
          variant="text"
          size="sm"
          className="px-0"
          onClick={() => setLossOpen((v) => !v)}
          aria-expanded={lossOpen}
        >
          <ChevronDown
            className={`size-3.5 transition-transform duration-[var(--dur-base)] ease-[var(--ease-out)] ${
              lossOpen ? 'rotate-180' : ''
            }`}
          />
          行动损失分解与复现凭据
        </Button>
        <Collapse open={lossOpen}>
          <div className="mt-2 grid grid-cols-2 gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] p-3 text-meta @2xl:grid-cols-4">
            <div>
              <div className="text-[var(--text-tertiary)]">行动损失</div>
              <div className="mt-0.5 font-mono-code text-dense text-[var(--text-primary)]">
                {card.loss.weighted_action_loss.toFixed(3)}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-tertiary)]">未决冲突惩罚</div>
              <div className="mt-0.5 font-mono-code text-dense text-[var(--text-primary)]">
                {card.loss.unresolved_conflict_penalty.toFixed(3)}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-tertiary)]">协同成本</div>
              <div className="mt-0.5 font-mono-code text-dense text-[var(--text-primary)]">
                {card.loss.coordination_cost.toFixed(3)}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-tertiary)]">成本调整目标</div>
              <div className="mt-0.5 font-mono-code text-dense text-[var(--text-primary)]">
                {card.loss.cost_adjusted_objective.toFixed(3)}
              </div>
            </div>
          </div>
        </Collapse>
      </section>
    </article>
  );
};
