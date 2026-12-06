import type { DecisionCard } from '@cbr-maw/contracts';
import { Alert, Button, EmptyState, RiskBadge, StatusDot, Tooltip } from '@cbr-maw/design-system';
import { AlertTriangle, ArrowRight, ArrowUpRight, Clock, GitBranch, ShieldAlert, Users } from 'lucide-react';
import React from 'react';
import type { InvestigationSummary, SituationActorSnapshot } from '../../lib/types';

const MODE_LABEL: Record<string, string> = {
  collaborative: '三主体协同',
  independent: '三主体独立对照',
  single: '单智能体基准',
};

export function fmtAgo(iso: string | null | undefined): string {
  if (!iso) return '尚未运行';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} 小时前`;
  return `${Math.round(h / 24)} 天前`;
}

interface SituationDetailsProps {
  actorSnapshot: SituationActorSnapshot | null | undefined;
  latest: DecisionCard | null | undefined;
  investigations: InvestigationSummary[];
  transmission: string[];
  drivers: Array<{ name?: string; contribution?: number }>;
  pendingTriage: boolean;
  openRun: (runId: string) => void;
  setSpace: (space: 'investigation') => void;
}

export const SituationDetails: React.FC<SituationDetailsProps> = ({
  actorSnapshot,
  latest,
  investigations,
  transmission,
  drivers,
  pendingTriage,
  openRun,
  setSpace,
}) => (
  <>
    {/* 三主体影响：1px 横线分段，去外框三列并排 */}
    <section className="border-t border-[var(--border-subtle)] pt-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="size-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} />
          <h2 className="text-dense font-semibold text-[var(--text-primary)]">三主体影响</h2>
          <span className="meta">
            {actorSnapshot ? `${actorSnapshot.as_of.slice(0, 10)} 研判` : '尚无论断'}
          </span>
        </div>
        {actorSnapshot ? (
          <Button variant="ghost" size="sm" onClick={() => openRun(actorSnapshot.run_id)}>
            查看决策卡
            <ArrowUpRight className="size-3" strokeWidth={1.6} />
          </Button>
        ) : null}
      </div>

      {!actorSnapshot || actorSnapshot.cards.length === 0 ? (
        <EmptyState
          icon={<Users className="size-6" strokeWidth={1.5} />}
          title="尚未研判三主体影响"
          description="完成一次研判后，这里按监管、机构、投资者展示影响与建议动作。"
          action={
            <Button variant="secondary" size="sm" onClick={() => setSpace('investigation')}>
              发起研判
            </Button>
          }
        />
      ) : (
        <>
          {actorSnapshot.stale ? (
            <Alert
              tone="warn"
              className="mb-3"
              icon={<AlertTriangle className="size-3.5" strokeWidth={1.6} />}
              title="结论可能陈旧"
            >
              结论来自 {actorSnapshot.as_of.slice(0, 10)} 的研判，与当前时点不一致。
            </Alert>
          ) : null}
          <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-3">
            {actorSnapshot.cards.map((card) => (
              <button
                key={card.role}
                type="button"
                onClick={() => openRun(actorSnapshot.run_id)}
                className="flex flex-col gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-2.5 text-left transition-colors duration-[var(--dur-fast)] hover:border-[var(--border-strong)] hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-dense font-semibold text-[var(--text-primary)]">
                    {card.display_name}
                  </span>
                  <RiskBadge level={card.risk_level as never} />
                </div>
                <div className="text-dense text-[var(--text-primary)]">
                  建议动作：<span className="font-medium">{card.action_label_zh}</span>
                </div>
                <p className="line-clamp-2 text-meta leading-relaxed text-pretty text-[var(--text-secondary)]">
                  {card.action_rationale}
                </p>
                <span className="meta">期限 {card.horizon_days} 日</span>
              </button>
            ))}
          </div>
        </>
      )}
    </section>

    {/* 传导驱动与最近研判：1px 横线分段，左 60% / 右 40% */}
    <section className="grid grid-cols-1 gap-6 border-t border-[var(--border-subtle)] pt-4 @4xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <div>
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitBranch className="size-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} />
            <h2 className="text-dense font-semibold text-[var(--text-primary)]">跨市场传导与主导驱动</h2>
            {latest ? <span className="meta">{latest.as_of.slice(0, 10)}</span> : null}
          </div>
          {latest ? (
            <Button variant="ghost" size="sm" onClick={() => openRun(latest.run_id)}>
              查看决策卡
              <ArrowUpRight className="size-3" strokeWidth={1.6} />
            </Button>
          ) : null}
        </div>

        {transmission.length === 0 ? (
          <EmptyState
            icon={<GitBranch className="size-6" strokeWidth={1.5} />}
            title="尚未生成传导链"
            description="完成一次研判后，这里显示驱动链、主导因素与模态贡献。"
            action={
              <Button variant="secondary" size="sm" onClick={() => setSpace('investigation')}>
                发起研判
              </Button>
            }
          />
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {transmission.map((node, index) => (
                <React.Fragment key={`${node}-${index}`}>
                  <span className="rounded-md border border-[var(--border-default)] bg-[var(--surface-base)] px-2.5 py-1 text-dense text-[var(--text-primary)]">
                    {node}
                  </span>
                  {index < transmission.length - 1 ? (
                    <ArrowRight
                      className="size-3.5 shrink-0 text-[var(--text-tertiary)]"
                      strokeWidth={1.6}
                      aria-hidden
                    />
                  ) : null}
                </React.Fragment>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-4 border-t border-[var(--border-subtle)] pt-3 @lg:grid-cols-2">
              <div>
                <div className="text-meta text-[var(--text-tertiary)]">主导驱动贡献</div>
                {drivers.length === 0 ? (
                  <p className="mt-1 text-dense text-[var(--text-tertiary)]">暂无可用的驱动分解。</p>
                ) : (
                  <ul className="mt-1.5 space-y-1">
                    {drivers.map((d, i) => (
                      <li key={i} className="flex items-center justify-between gap-2 text-dense">
                        <span className="truncate text-[var(--text-secondary)]">
                          {d.name ?? `驱动 ${i + 1}`}
                        </span>
                        <span className="shrink-0 font-mono-code text-meta tabular-nums text-[var(--text-primary)]">
                          {(d.contribution ?? 0).toFixed(3)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <div className="text-meta text-[var(--text-tertiary)]">模态贡献与校验</div>
                <div className="mt-1.5 flex items-center gap-4 text-dense text-[var(--text-secondary)]">
                  <span className="font-mono-code">
                    数值{' '}
                    {typeof latest?.modality_contrib?.numeric === 'number'
                      ? latest.modality_contrib.numeric.toFixed(2)
                      : '—'}
                  </span>
                  <span className="font-mono-code">
                    文本{' '}
                    {typeof latest?.modality_contrib?.text === 'number'
                      ? latest.modality_contrib.text.toFixed(2)
                      : '—'}
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-meta text-[var(--text-tertiary)]">
                  <span>定量校验</span>
                  <StatusDot
                    tone={latest?.quantitative_verified ? 'ok' : 'warn'}
                    label={latest?.quantitative_verified ? '通过' : '未通过'}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      <div>
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="size-3.5 text-[var(--text-tertiary)]" strokeWidth={1.6} />
            <h2 className="text-dense font-semibold text-[var(--text-primary)]">最近研判记录</h2>
            <span className="meta">{investigations.length} 次</span>
          </div>
          <Button variant="ghost" size="sm" onClick={() => setSpace('investigation')}>
            全部案卷
          </Button>
        </div>

        {pendingTriage && latest ? (
          <Alert
            tone="warn"
            className="mb-2.5"
            icon={<AlertTriangle className="size-3.5" strokeWidth={1.6} />}
            title="最近一次研判需要人工裁决"
            action={
              <Button variant="secondary" size="sm" onClick={() => openRun(latest.run_id)}>
                去裁决
              </Button>
            }
          >
            {latest.hitl_status === 'pending'
              ? latest.hitl_reasons.slice(0, 2).join('；') || '存在未决冲突或核验未通过。'
              : `仍有 ${latest.verification.unresolved_conflicts} 项冲突未解决。`}
          </Alert>
        ) : null}

        {investigations.length === 0 ? (
          <EmptyState
            icon={<Clock className="size-6" strokeWidth={1.5} />}
            title="还没有研判记录"
            description="完成第一次研判后，这里按时间记录结论与定级。"
            action={
              <Button variant="secondary" size="sm" onClick={() => setSpace('investigation')}>
                开始第一次研判
              </Button>
            }
          />
        ) : (
          <ol className="space-y-1">
            {investigations.slice(0, 5).map((run) => (
              <li key={run.run_id}>
                <button
                  type="button"
                  onClick={() => openRun(run.run_id)}
                  className="flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-2 text-left transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-dense text-[var(--text-primary)]">{run.headline}</div>
                    <div className="meta mt-0.5">
                      {run.as_of.slice(0, 10)} · {MODE_LABEL[run.mode] ?? run.mode} · {fmtAgo(run.created_at)}
                    </div>
                  </div>
                  <RiskBadge level={run.risk_level} />
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>

    <footer className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[var(--border-subtle)] pt-3 text-meta text-[var(--text-tertiary)]">
      <Tooltip content="训练期经验 CDF 映射的压力分位，不是绝对风险度量" side="top">
        <span>跨境压力指数（CFSI）</span>
      </Tooltip>
      {latest ? <span className="ml-auto font-mono-code">最近结论 {latest.run_id.slice(0, 16)}</span> : null}
    </footer>
  </>
);
