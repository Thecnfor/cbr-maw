import type { DecisionCard, EvidenceItem } from '@cbr-maw/contracts';
import { AlertTriangle, CheckCircle2, ChevronRight, Download, FlaskConical, XCircle } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover';
import { Progress } from '../../components/ui/progress';
import { Separator } from '../../components/ui/separator';
import { Textarea } from '../../components/ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip';
import { type Annotation, briefUrl, caseFileUrl } from '../../lib/api';
import {
  CONFLICT_KIND,
  FACTOR_LABEL,
  getRiskMeta,
  RESOLVED_BY,
  ROLE_META,
  VERDICT_META,
} from './investigationUtils';

function shortId(id: string): string {
  return id.length > 14 ? `${id.slice(0, 12)}…` : id;
}

function buildVerificationChecks(card: DecisionCard) {
  return [
    {
      key: 'citation',
      ok: card.verification.citation_ok,
      label: '证据引用完整',
      detail: card.verification.citation_ok ? '所有数据观点都附带了对应证据' : '部分数据观点缺少证据引用',
    },
    {
      key: 'pit',
      ok: card.verification.pit_leakage_count === 0,
      label: '严格遵守时点限制',
      detail:
        card.verification.pit_leakage_count === 0
          ? '所有参考数据均不晚于当前分析日期'
          : `发现 ${card.verification.pit_leakage_count} 条晚于当前日期的数据`,
    },
    {
      key: 'numeric',
      ok: card.verification.numeric_consistency_ok,
      label: '数据前后一致',
      detail: card.verification.numeric_consistency_ok
        ? '结论中的数字与工具计算结果一致'
        : '结论中的数字与工具计算结果有出入',
    },
    {
      key: 'permission',
      ok: card.verification.permission_violations === 0,
      label: '访问权限合规',
      detail:
        card.verification.permission_violations === 0
          ? '三方均只在各自授权范围内读取数据'
          : `拦截到 ${card.verification.permission_violations} 次越权访问`,
    },
    {
      key: 'conflicts',
      ok: card.verification.unresolved_conflicts === 0,
      label: '分歧已理清',
      detail:
        card.verification.unresolved_conflicts === 0
          ? '各方分歧均已处理或明确保留立场'
          : `还有 ${card.verification.unresolved_conflicts} 处分歧待人工确认`,
    },
    {
      key: 'budget',
      ok: !card.verification.budget_truncated,
      label: '分析过程完整',
      detail: card.verification.budget_truncated
        ? '因达到调用上限提前结束，结论可能不完整'
        : '分析步骤与工具调用均顺利完成',
    },
  ];
}

function hitlLabel(status: DecisionCard['hitl_status']): string {
  if (status === 'pending') return '待人工复核';
  if (status === 'approved') return '已确认通过';
  if (status === 'overridden') return '已人工调整';
  if (status === 'rejected') return '已否决';
  return '无需复核';
}

const EvidenceChip: React.FC<{
  id: string;
  evidence: EvidenceItem[];
  onInspect: (item: EvidenceItem) => void;
}> = ({ id, evidence, onInspect }) => {
  const item = evidence.find((e) => e.evidence_id === id);
  if (!item) {
    return (
      <span className="inline-flex h-5 items-center font-mono text-[11px] text-[var(--ds-color-text-muted)]">
        [{shortId(id)}]
      </span>
    );
  }
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`展开证据 ${item.evidence_id}`}
              className="inline-flex h-5 cursor-pointer items-center rounded-[6px] bg-[var(--ds-color-accent-subtle)] px-1.5 font-mono text-[11px] font-medium text-[var(--ds-color-accent)] transition-colors hover:bg-[var(--ds-color-accent-emphasis)] hover:text-white"
            >
              [{shortId(item.evidence_id)}]
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent className="light-web-theme" data-accessibility="enhanced" side="top">
          {item.title ?? item.tool ?? item.evidence_id} · 点击查看来源摘要
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        side="top"
        align="start"
        className="light-web-theme w-[280px]"
        data-accessibility="enhanced"
      >
        <div className="line-clamp-2 text-[13px] font-semibold text-[var(--ds-color-heading)]">
          {item.title ?? item.tool ?? item.evidence_id}
        </div>
        <dl className="mt-2 space-y-1 border-t border-[var(--ds-color-border-subtle)] pt-2 text-[12px]">
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--ds-color-text-muted)]">来源工具</dt>
            <dd className="font-mono text-[var(--ds-color-text-secondary)]">{item.tool ?? item.kind}</dd>
          </div>
          {typeof item.value === 'number' ? (
            <div className="flex justify-between gap-2">
              <dt className="text-[var(--ds-color-text-muted)]">数值</dt>
              <dd className="font-mono font-semibold text-[var(--ds-color-heading)] tabular-nums">
                {item.value}
                {item.unit ?? ''}
              </dd>
            </div>
          ) : null}
          <div className="flex justify-between gap-2">
            <dt className="text-[var(--ds-color-text-muted)]">数据日期</dt>
            <dd className="font-mono text-[var(--ds-color-text-secondary)]">{item.as_of.slice(0, 10)}</dd>
          </div>
        </dl>
        <SituationSpecularButton size="sm" className="mt-2.5 h-7 w-full" onClick={() => onInspect(item)}>
          查看完整来源与凭据
        </SituationSpecularButton>
      </PopoverContent>
    </Popover>
  );
};

export const DecisionHero: React.FC<{
  card: DecisionCard | null;
  onJumpSection: (id: string) => void;
  onOpenResearch: () => void;
}> = ({ card, onJumpSection, onOpenResearch }) => {
  if (!card) {
    return null;
  }

  const riskMeta = getRiskMeta(card.risk_level);
  const failedCount = buildVerificationChecks(card).filter((c) => !c.ok).length;

  return (
    <section
      aria-label="研判结论摘要"
      className="space-y-4 border-b border-[var(--ds-color-border-subtle)] pb-5"
    >
      {/* 顶部定级、状态与唯一导出栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={riskMeta.badgeVariant} className="h-[24px] px-2.5">
            {riskMeta.short}
          </Badge>
          <span className="text-[12px] font-medium text-[var(--ds-color-text-secondary)]">
            {riskMeta.label}
          </span>
          <Separator orientation="vertical" className="mx-0.5 h-3.5" />
          <Badge variant="secondary" className="h-6 font-mono text-[11px] tabular-nums">
            CFSI {card.cfsi_value?.toFixed(1) ?? '—'}
          </Badge>
          <Badge
            variant={
              card.hitl_status === 'pending'
                ? 'orange'
                : card.hitl_status === 'rejected'
                  ? 'destructive'
                  : card.hitl_status === 'approved' || card.hitl_status === 'overridden'
                    ? 'green'
                    : 'secondary'
            }
            className="h-6 px-2.5 text-[11px]"
          >
            {hitlLabel(card.hitl_status)}
          </Badge>
          <span className="font-mono text-[11px] text-[var(--ds-color-text-muted)]">
            #{card.run_id.slice(-8)} · {card.as_of.slice(0, 10)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['md', 'json', 'jsonl'] as const).map((fmt) => (
            <Button
              key={fmt}
              asChild
              variant="outline"
              size="xs"
              className="h-7 min-w-[46px] font-mono uppercase"
            >
              <a href={briefUrl(card.run_id, fmt)} download={`${card.run_id}.${fmt}`}>
                <Download className="size-3" />
                {fmt}
              </a>
            </Button>
          ))}
          <Button asChild variant="secondary" size="xs" className="h-7 px-2.5 font-mono">
            <a href={caseFileUrl(card.run_id)} download={`${card.run_id}.case.json`}>
              案卷
            </a>
          </Button>
          <SituationSpecularButton variant="ghost" size="sm" className="h-7 px-2.5" onClick={onOpenResearch}>
            <FlaskConical className="size-3.5" />
            去实验对比
          </SituationSpecularButton>
        </div>
      </div>

      {/* 主结论 + 无框 4 列置信度/未来概率带 */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_392px]">
        <div className="min-w-0 space-y-2.5">
          <p className="max-w-[70ch] text-balance font-[family-name:var(--ds-font-ui)] text-[18px] leading-[27px] font-semibold text-[var(--ds-color-heading)]">
            {card.headline}
          </p>

          <nav
            aria-label="研判案卷分区定位"
            className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]"
          >
            {[
              ['investigation-process', '推演过程'],
              ['investigation-chat', '追问对话'],
              ['dossier-roles', `三方观点 (${card.role_cards.length})`],
              ...(card.conflicts.length > 0
                ? [['dossier-conflicts', `分歧处理 (${card.conflicts.length})`]]
                : []),
              [
                'dossier-verification',
                `质量核验 (${failedCount === 0 ? '全通过' : `${failedCount} 项异常`})`,
              ],
            ].map(([target, label]) => (
              <button
                key={target}
                type="button"
                onClick={() => onJumpSection(target)}
                className="cursor-pointer font-medium text-[var(--ds-color-text-muted)] transition-colors hover:text-[var(--ds-color-accent)] hover:underline"
              >
                {label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => onJumpSection('dossier-hitl')}
              className={`inline-flex cursor-pointer items-center gap-0.5 font-medium transition-colors hover:underline ${
                card.hitl_status === 'pending'
                  ? 'text-[var(--ds-color-badge-orange)]'
                  : 'text-[var(--ds-color-accent)]'
              }`}
            >
              {card.hitl_status === 'pending' ? '立即人工复核' : '复核与备注'}
              <ChevronRight className="size-3.5" />
            </button>
          </nav>
        </div>

        {/* 右侧 4 项指标细线分隔条 */}
        <dl className="grid grid-cols-2 divide-x divide-y divide-[var(--ds-color-border-subtle)] rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] sm:grid-cols-4 sm:divide-y-0">
          {(
            [
              ['综合置信度', `${(card.confidence * 100).toFixed(0)}%`, true],
              [
                '5日高风险',
                typeof card.horizon_probs.h5 === 'number'
                  ? `${(card.horizon_probs.h5 * 100).toFixed(1)}%`
                  : '—',
                false,
              ],
              [
                '10日高风险',
                typeof card.horizon_probs.h10 === 'number'
                  ? `${(card.horizon_probs.h10 * 100).toFixed(1)}%`
                  : '—',
                false,
              ],
              [
                '20日高风险',
                typeof card.horizon_probs.h20 === 'number'
                  ? `${(card.horizon_probs.h20 * 100).toFixed(1)}%`
                  : '—',
                false,
              ],
            ] as const
          ).map(([label, value, highlight]) => (
            <div key={label} className="px-3 py-2.5">
              <dt className="text-[11px] text-[var(--ds-color-text-muted)]">{label}</dt>
              <dd
                className={`mt-0.5 font-[family-name:var(--ds-font-display)] text-[18px] leading-6 font-bold tabular-nums ${
                  highlight ? 'text-[var(--ds-color-accent)]' : 'text-[var(--ds-color-heading)]'
                }`}
              >
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
};

export const DecisionDossier: React.FC<{
  card: DecisionCard | null;
  annotations: Annotation[];
  reviewComment: string;
  setReviewComment: (v: string) => void;
  hitlBusy: boolean;
  hitlMsg: string | null;
  onHitl: (status: 'approved' | 'rejected' | 'overridden') => void;
  annBusy: boolean;
  onAddAnnotation: (text: string) => Promise<boolean>;
  onInspectEvidence: (item: EvidenceItem) => void;
  onRerun: () => void;
  onGoLibrary: () => void;
  onGoSettings: () => void;
}> = ({
  card,
  annotations,
  reviewComment,
  setReviewComment,
  hitlBusy,
  hitlMsg,
  onHitl,
  annBusy,
  onAddAnnotation,
  onInspectEvidence,
  onRerun,
  onGoLibrary,
  onGoSettings,
}) => {
  const [annText, setAnnText] = useState('');

  if (!card) {
    return null;
  }

  const factors = card.confidence_breakdown?.factors;
  const weights = card.confidence_breakdown?.weights;
  const checks = buildVerificationChecks(card);
  const failedChecks = checks.filter((c) => !c.ok);
  const pendingHitl = card.hitl_status === 'pending';

  return (
    <div className="space-y-6">
      {/* Band 1: 三主体独立结论与证据锚点 (开放 3 列左色标带，无厚卡片墙) */}
      <section
        id="dossier-roles"
        aria-label="三主体结论与证据"
        className="scroll-mt-[72px] space-y-3 border-b border-[var(--ds-color-border-subtle)] pb-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="font-[family-name:var(--ds-font-ui)] text-[15px] leading-6 font-semibold text-[var(--ds-color-heading)]">
              各方观点与依据
            </h2>
            <Badge variant="secondary" className="h-5 px-2 text-[11px]">
              {card.role_cards.length} 方
            </Badge>
          </div>
          <span className="text-[12px] text-[var(--ds-color-text-muted)]">
            点击蓝色证据编号，即可查看数据来源与核验详情
          </span>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {card.role_cards.map((rc) => {
            const rMeta = ROLE_META[rc.role];
            return (
              <div
                key={rc.role}
                className="flex min-w-0 flex-col justify-between border-l-[3px] pl-4"
                style={{ borderLeftColor: rMeta?.color ?? 'var(--ds-color-accent)' }}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-[family-name:var(--ds-font-ui)] text-[15px] font-semibold text-[var(--ds-color-heading)]">
                      {rc.display_name}
                    </span>
                    <Badge
                      variant={rMeta?.badgeVariant ?? 'default'}
                      className="h-6 px-2.5 font-mono text-[11px]"
                    >
                      {rc.action_label_zh} · {rc.recommended_action}
                    </Badge>
                  </div>

                  <p className="mt-2 text-[13px] leading-[20px] text-[var(--ds-color-text-secondary)]">
                    {rc.action_rationale}
                  </p>

                  {rc.action_revised ? (
                    <div className="mt-2.5 rounded-[var(--ds-radius-button)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] px-2.5 py-1.5 text-[11px] text-[var(--ds-color-text-muted)]">
                      建议调整 {rc.action_revised.from} → {rc.action_revised.to}：{rc.action_revised.reason}
                    </div>
                  ) : null}
                </div>

                {rc.claims.length > 0 ? (
                  <ul className="mt-3.5 space-y-2 border-t border-[var(--ds-color-border-subtle)] pt-3">
                    {rc.claims.slice(0, 4).map((cl) => (
                      <li key={cl.claim_id} className="flex items-start justify-between gap-2 text-[12px]">
                        <span className="leading-[18px] text-[var(--ds-color-text-secondary)]">
                          {cl.text}
                        </span>
                        <span className="flex shrink-0 flex-wrap gap-1">
                          {cl.evidence_ids.slice(0, 2).map((id) => (
                            <EvidenceChip
                              key={id}
                              id={id}
                              evidence={card.evidence}
                              onInspect={onInspectEvidence}
                            />
                          ))}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>

      {/* Band 2: 跨主体分歧 (全站唯一分歧展示区) */}
      {card.conflicts.length > 0 ? (
        <section
          id="dossier-conflicts"
          aria-label="跨主体分歧"
          className="scroll-mt-[72px] space-y-3 border-b border-[var(--ds-color-border-subtle)] pb-6"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-[family-name:var(--ds-font-ui)] text-[15px] leading-6 font-semibold text-[var(--ds-color-heading)]">
              各方分歧与处理结果
            </h2>
            <span className="text-[12px] text-[var(--ds-color-text-muted)]">
              {card.conflicts.filter((c) => c.resolved).length}/{card.conflicts.length} 已处理
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {card.conflicts.map((c) => (
              <div
                key={c.conflict_id}
                className="flex flex-col justify-between rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] p-3.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant={c.resolved ? 'green' : 'orange'} className="h-5 px-2 text-[11px]">
                      {CONFLICT_KIND[c.kind] ?? c.kind}
                    </Badge>
                    <span className="text-[12px] text-[var(--ds-color-text-muted)]">
                      {c.roles_involved.map((r) => ROLE_META[r]?.label ?? r).join(' ↔ ')}
                    </span>
                  </div>
                  <div className="mt-2 text-[14px] font-medium text-[var(--ds-color-heading)]">{c.topic}</div>
                  <dl className="mt-2 space-y-1.5 text-[12px]">
                    {Object.entries(c.positions).map(([role, position]) => (
                      <div key={role} className="flex gap-2">
                        <dt className="w-12 shrink-0 font-medium text-[var(--ds-color-text-muted)]">
                          {ROLE_META[role]?.label ?? role}
                        </dt>
                        <dd className="leading-[18px] text-[var(--ds-color-text-secondary)]">{position}</dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="mt-3 flex items-center gap-1.5 border-t border-[var(--ds-color-border-subtle)] pt-2.5 text-[12px] text-[var(--ds-color-text-muted)]">
                  {c.resolved ? (
                    <CheckCircle2 className="size-3.5 shrink-0 text-[var(--ds-color-badge-green)]" />
                  ) : (
                    <AlertTriangle className="size-3.5 shrink-0 text-[var(--ds-color-badge-orange)]" />
                  )}
                  <span>
                    {RESOLVED_BY[c.resolved_by] ?? c.resolved_by}
                    {c.resolution_note ? ` · ${c.resolution_note}` : ''}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Band 3: 置信度 / 损失指标 + R5 六维核验开放双栏 */}
      <section
        aria-label="置信度分解与 R5 核验"
        className="grid grid-cols-1 gap-6 border-b border-[var(--ds-color-border-subtle)] pb-6 lg:grid-cols-12"
      >
        {/* 左栏 (5 cols): 置信度分解 + 行动映射损失 */}
        <div id="dossier-confidence" className="min-w-0 scroll-mt-[72px] space-y-4 lg:col-span-5">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="font-[family-name:var(--ds-font-ui)] text-[15px] font-semibold text-[var(--ds-color-heading)]">
                置信度构成
              </h2>
              <span className="font-mono text-[13px] font-semibold text-[var(--ds-color-accent)] tabular-nums">
                {card.confidence.toFixed(2)}
              </span>
            </div>
            {!factors || !weights ? (
              <p className="text-[12px] text-[var(--ds-color-text-muted)]">本次未提供置信度细分明细。</p>
            ) : (
              <div className="space-y-2.5 rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] p-3">
                {Object.entries(factors).map(([key, value]) => {
                  const weight = weights[key as keyof typeof weights] ?? 0;
                  const indicatorColor =
                    value >= 0.75
                      ? 'bg-[var(--ds-color-badge-green)]'
                      : value >= 0.5
                        ? 'bg-[var(--ds-color-badge-purple)]'
                        : 'bg-[var(--ds-color-badge-orange)]';
                  return (
                    <div key={key} className="min-h-[26px]">
                      <div className="flex items-center justify-between text-[12px]">
                        <span className="text-[var(--ds-color-text-secondary)]">
                          {FACTOR_LABEL[key] ?? key}
                        </span>
                        <span className="font-mono text-[11px] text-[var(--ds-color-text-muted)] tabular-nums">
                          {value.toFixed(2)} × {weight.toFixed(2)}
                        </span>
                      </div>
                      <Progress
                        value={value * 100}
                        className="mt-1 h-1.5"
                        indicatorClassName={indicatorColor}
                      />
                    </div>
                  );
                })}
                {card.confidence_breakdown?.limiting && card.confidence_breakdown.limiting.length > 0 ? (
                  <div className="border-t border-[var(--ds-color-border-subtle)] pt-2 text-[11px] text-[var(--ds-color-text-muted)]">
                    主要拉低项：{card.confidence_breakdown.limiting.join('；')}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="space-y-2.5">
            <h3 className="text-[14px] font-medium text-[var(--ds-color-heading)]">决策损失评估</h3>
            <dl className="grid grid-cols-2 gap-2.5">
              {(
                [
                  ['行动判断损失', card.loss.weighted_action_loss],
                  ['未决分歧代价', card.loss.unresolved_conflict_penalty],
                  ['协同沟通成本', card.loss.coordination_cost],
                  ['综合目标损失', card.loss.cost_adjusted_objective],
                ] as const
              ).map(([label, value]) => (
                <div
                  key={label}
                  className="rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] px-3 py-2"
                >
                  <dt className="text-[11px] text-[var(--ds-color-text-muted)]">{label}</dt>
                  <dd className="mt-0.5 font-mono text-[15px] font-semibold text-[var(--ds-color-heading)] tabular-nums">
                    {value.toFixed(3)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>

        {/* 右栏 (7 cols): R5 六维核验清单 + 语义双轨核验 */}
        <div id="dossier-verification" className="min-w-0 scroll-mt-[72px] space-y-4 lg:col-span-7">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="font-[family-name:var(--ds-font-ui)] text-[15px] font-semibold text-[var(--ds-color-heading)]">
                质量与合规检查 (R5)
              </h2>
              <Badge variant={failedChecks.length === 0 ? 'green' : 'orange'} className="h-5 text-[11px]">
                {failedChecks.length === 0 ? '全部通过' : `${failedChecks.length} 项未通过`}
              </Badge>
            </div>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {checks.map((check) => (
                <li
                  key={check.key}
                  className="flex min-h-[54px] items-start gap-2 rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] p-2.5"
                >
                  {check.ok ? (
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[var(--ds-color-badge-green)]" />
                  ) : (
                    <XCircle className="mt-0.5 size-4 shrink-0 text-[var(--ds-color-badge-orange)]" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-[var(--ds-color-heading)]">
                      {check.label}
                    </div>
                    <div className="text-[11px] leading-[16px] text-[var(--ds-color-text-muted)]">
                      {check.detail}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
            {failedChecks.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {failedChecks.some((c) => c.key === 'citation' || c.key === 'numeric' || c.key === 'pit') ? (
                  <SituationSpecularButton variant="secondary" size="sm" onClick={onRerun}>
                    重新运行核验
                  </SituationSpecularButton>
                ) : null}
                {failedChecks.some((c) => c.key === 'permission') ? (
                  <SituationSpecularButton variant="secondary" size="sm" onClick={onGoSettings}>
                    检查访问权限
                  </SituationSpecularButton>
                ) : null}
                {card.coverage && card.coverage.tier !== 'official' ? (
                  <SituationSpecularButton variant="secondary" size="sm" onClick={onGoLibrary}>
                    补充缺失数据
                  </SituationSpecularButton>
                ) : null}
              </div>
            ) : null}
          </div>

          {card.semantic_checks.length > 0 ? (
            <details
              className="group rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] p-3"
              open={card.semantic_checks.length <= 4}
            >
              <summary className="flex cursor-pointer list-none items-center justify-between text-[13px] font-medium text-[var(--ds-color-heading)]">
                <span>观点语义核对明细（{card.semantic_checks.length} 条）</span>
                <span className="text-[11px] font-normal text-[var(--ds-color-text-muted)]">
                  点击展开或收起
                </span>
              </summary>
              <ul className="mt-2.5 grid grid-cols-1 gap-2 md:grid-cols-2">
                {card.semantic_checks.slice(0, 8).map((s) => {
                  const meta = VERDICT_META[s.verdict] ?? VERDICT_META.uncertain;
                  return (
                    <li
                      key={s.claim_id}
                      className="flex min-h-[48px] items-start gap-2 rounded-[var(--ds-radius-button)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface)] p-2.5 text-[12px]"
                    >
                      <Badge variant={meta.badgeVariant} className="mt-0.5 h-5 shrink-0 px-1.5 text-[10px]">
                        {meta.label}
                      </Badge>
                      <span className="leading-[18px] text-[var(--ds-color-text-secondary)]">
                        {s.rationale || s.claim_id}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </details>
          ) : null}
        </div>
      </section>

      {/* Band 4: 人工裁决 (按需展开表单) 与研判标注 (删除重复导出条，非待裁决态合并为全宽标注区) */}
      <section
        id="dossier-hitl"
        aria-label="裁决与研判标注"
        className={`scroll-mt-[72px] ${pendingHitl ? 'grid grid-cols-1 gap-6 lg:grid-cols-12' : 'space-y-3'}`}
      >
        {pendingHitl ? (
          <div className="min-w-0 space-y-2.5 lg:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-[family-name:var(--ds-font-ui)] text-[15px] font-semibold text-[var(--ds-color-heading)]">
                人工复核确认
              </h2>
              {card.hitl_reasons.length > 0 ? (
                <span className="text-[11px] text-[var(--ds-color-text-muted)]">
                  {card.hitl_reasons.length} 项触发原因
                </span>
              ) : null}
            </div>

            <div className="space-y-2.5 rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-badge-orange-border)] bg-[var(--ds-color-badge-orange-bg)] p-3.5">
              <ul className="space-y-1 text-[12px] text-[var(--ds-color-badge-orange)]">
                {card.hitl_reasons.map((r) => (
                  <li key={r}>· {r}</li>
                ))}
              </ul>
              <Textarea
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                placeholder="填写复核说明（选填，提交后将保存至本地记录）"
                aria-label="复核说明"
                className="h-[80px] bg-[var(--ds-color-surface)]"
              />
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['approved', '确认通过', 'primary'],
                    ['overridden', '人工调整', 'secondary'],
                    ['rejected', '驳回', 'destructive'],
                  ] as const
                ).map(([status, label, variant]) => (
                  <SituationSpecularButton
                    key={status}
                    variant={variant}
                    className="h-9 w-full"
                    disabled={hitlBusy}
                    onClick={() => onHitl(status)}
                  >
                    {label}
                  </SituationSpecularButton>
                ))}
              </div>
              {hitlMsg ? (
                <p className="text-[12px] font-medium text-[var(--ds-color-heading)]">{hitlMsg}</p>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className={`min-w-0 space-y-3 ${pendingHitl ? 'lg:col-span-7' : ''}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-[family-name:var(--ds-font-ui)] text-[15px] font-semibold text-[var(--ds-color-heading)]">
                复核与分析备注
              </h2>
              {!pendingHitl ? (
                <Badge
                  variant={
                    card.hitl_status === 'rejected'
                      ? 'destructive'
                      : card.hitl_status === 'none'
                        ? 'secondary'
                        : 'green'
                  }
                  className="h-5 px-2 text-[11px]"
                >
                  复核状态：{hitlLabel(card.hitl_status)}
                </Badge>
              ) : null}
            </div>
            <span className="text-[11px] text-[var(--ds-color-text-muted)]">{annotations.length} 条备注</span>
          </div>

          <div className="flex items-center gap-2">
            <Input
              value={annText}
              onChange={(e) => setAnnText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (!annText.trim()) return;
                  void onAddAnnotation(annText.trim()).then((ok) => {
                    if (ok) setAnnText('');
                  });
                }
              }}
              aria-label="添加分析备注"
              placeholder="写下你的判断、疑问或后续跟进要点…"
              className="h-9 flex-1"
            />
            <SituationSpecularButton
              variant="secondary"
              className="h-9 w-[80px] shrink-0"
              disabled={annBusy || !annText.trim()}
              onClick={() => {
                void onAddAnnotation(annText.trim()).then((ok) => {
                  if (ok) setAnnText('');
                });
              }}
            >
              添加
            </SituationSpecularButton>
          </div>

          {annotations.length > 0 ? (
            <ul className={`grid grid-cols-1 gap-2 ${pendingHitl ? 'sm:grid-cols-2' : 'md:grid-cols-3'}`}>
              {annotations
                .slice(-8)
                .reverse()
                .map((a) => (
                  <li
                    key={a.id}
                    className="min-h-[52px] rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] px-3 py-2 text-[12px]"
                  >
                    <div className="font-mono text-[10px] text-[var(--ds-color-text-muted)]">
                      {a.created_at.slice(5, 16).replace('T', ' ')}
                    </div>
                    <div className="mt-0.5 text-[var(--ds-color-text-secondary)]">{a.text}</div>
                  </li>
                ))}
            </ul>
          ) : (
            <div className="rounded-[var(--ds-radius-panel)] border border-dashed border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] px-3 py-3 text-center text-[12px] text-[var(--ds-color-text-muted)]">
              暂无备注，添加后会自动关联到当前研判记录。
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
