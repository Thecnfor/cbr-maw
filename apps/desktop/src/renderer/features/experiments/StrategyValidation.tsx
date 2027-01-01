import {
  Alert,
  Badge,
  Button,
  EmptyState,
  RiskBadge,
  SegmentedControl,
  Skeleton,
  StatusDot,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@cbr-maw/design-system';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { AlertTriangle, History, RotateCcw, Sparkles } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { askAssistant } from '../../lib/askAssistant';
import { modeLabel } from '../../lib/labels';
import { orpcClient } from '../../lib/orpc';
import type {
  CrisisRow,
  CrisisSeriesResponse,
  InvestigationSummary,
  ValidationGroup,
  ValidationMetric,
} from '../../lib/types';
import { researchValidationOptions } from '../../lib/workspaceData';
import { useAgentSessionStore } from '../../store/agentSession';
import { useCaseStore } from '../../store/case';

const fmtRatio = (v: number | null, digits = 1) => (v === null ? '—' : `${(v * 100).toFixed(digits)}%`);
const fmtScore = (v: number | null, digits = 3) => (v === null ? '—' : v.toFixed(digits));

const fmtValue = (m: ValidationMetric): string => {
  if (m.value === null) return '—';
  if (m.unit === 'ratio') return fmtRatio(m.value);
  if (m.unit === 'count') return String(m.value);
  if (m.unit === 'days') return `${m.value.toFixed(1)} 日`;
  return fmtScore(m.value);
};

const fmtCi = (m: ValidationMetric): string => {
  if (m.ci_low === null || m.ci_high === null) return '—';
  if (m.unit === 'ratio') return `[${fmtRatio(m.ci_low)}, ${fmtRatio(m.ci_high)}]`;
  if (m.unit === 'days') return `[${m.ci_low.toFixed(1)}, ${m.ci_high.toFixed(1)}]`;
  return `[${fmtScore(m.ci_low)}, ${fmtScore(m.ci_high)}]`;
};

const significanceLabel = (m: ValidationMetric): string => {
  if (m.significant === true) return '显著';
  if (m.significant === false) return '未观察到显著差异';
  if (m.p_value !== null) return m.p_value < 0.05 ? 'p < 0.05' : `p = ${m.p_value.toFixed(3)}`;
  return '—';
};

const MetricGroupTable: React.FC<{ group: ValidationGroup; emptyHint: string }> = ({ group, emptyHint }) => {
  if (group.metrics.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-3.5 py-2.5 text-dense text-[var(--text-tertiary)]">
        {group.note ?? emptyHint}
      </div>
    );
  }
  return (
    <div className="space-y-1.5">
      <div className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>指标</TableHead>
              <TableHead align="right">值</TableHead>
              <TableHead align="right">95% 区间</TableHead>
              <TableHead align="right">样本量 n</TableHead>
              <TableHead>显著性</TableHead>
              <TableHead>说明</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {group.metrics.map((m) => (
              <TableRow key={m.key}>
                <TableCell className="text-dense text-[var(--text-primary)]">{m.label}</TableCell>
                <TableCell mono align="right">
                  {fmtValue(m)}
                </TableCell>
                <TableCell mono align="right" muted>
                  {fmtCi(m)}
                </TableCell>
                <TableCell mono align="right">
                  {m.n}
                </TableCell>
                <TableCell className="text-meta text-[var(--text-tertiary)]">
                  {significanceLabel(m)}
                </TableCell>
                <TableCell className="text-meta text-[var(--text-tertiary)]">{m.note ?? '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {group.note ? <p className="meta px-1">{group.note}</p> : null}
    </div>
  );
};

const CrisisCurve: React.FC<{ rows: Array<{ as_of?: string; cfsi?: number }>; marker?: string }> = ({
  rows,
  marker,
}) => {
  const points = rows
    .map((r, i) => ({ day: String(r.as_of ?? '').slice(0, 10), value: r.cfsi, i }))
    .filter((p): p is { day: string; value: number; i: number } => typeof p.value === 'number');
  if (points.length < 2) return <p className="meta">曲线数据不足。</p>;

  const w = 560;
  const h = 160;
  const min = Math.min(...points.map((p) => p.value));
  const max = Math.max(...points.map((p) => p.value));
  const span = max - min || 1;
  const path = points
    .map((p, idx) => {
      const x = (idx / (points.length - 1)) * w;
      const y = h - ((p.value - min) / span) * (h - 20) - 10;
      return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const markerPoint = marker ? points.find((p) => p.day === marker) : null;
  const markerX = markerPoint ? (points.indexOf(markerPoint) / (points.length - 1)) * w : null;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      role="img"
      aria-label="危机窗口 CFSI 逐日曲线"
      className="h-[160px] w-full"
      preserveAspectRatio="none"
    >
      {markerX !== null ? (
        <line
          x1={markerX}
          y1={0}
          x2={markerX}
          y2={h}
          stroke="var(--danger-solid)"
          strokeWidth={1.2}
          strokeDasharray="3 3"
        />
      ) : null}
      <path d={path} fill="none" stroke="var(--info-solid)" strokeWidth={1.8} />
    </svg>
  );
};

type SubView = 'summary' | 'metrics' | 'crises' | 'baselines';

export const StrategyValidation: React.FC<{ asOf: string }> = ({ asOf }) => {
  const navigate = useNavigate();
  const currentCard = useCaseStore((s) => s.currentCard);
  const setActiveSessionId = useAgentSessionStore((s) => s.setActiveSessionId);
  const setAsOf = useCaseStore((s) => s.setAsOf);

  const [subView, setSubView] = useState<SubView>('summary');
  const [selectedCrisisId, setSelectedCrisisId] = useState<string | null>(null);
  const [replayBusy, setReplayBusy] = useState(false);

  const { data, isLoading, isFetching, refetch, error } = useQuery(researchValidationOptions(asOf));

  const { data: recentRuns = [] } = useQuery({
    queryKey: ['investigations'],
    queryFn: () => orpcClient.investigations.list() as Promise<InvestigationSummary[]>,
    staleTime: 30_000,
  });

  const activeCrisis: CrisisRow | null =
    data?.crises.find((c) => c.campaign_id === selectedCrisisId) ?? data?.crises[0] ?? null;

  const { data: crisisSeries } = useQuery({
    queryKey: ['crisis-series', activeCrisis?.campaign_id],
    queryFn: () =>
      orpcClient.research.crisisSeries({
        seriesId: activeCrisis?.campaign_id as string,
      }) as unknown as Promise<CrisisSeriesResponse>,
    enabled: subView === 'crises' && Boolean(activeCrisis?.campaign_id),
  });

  const openReplay = async (row: CrisisRow) => {
    setReplayBusy(true);
    try {
      const nextAsOf = `${row.as_of}T18:00:00+08:00`;
      const session = await orpcClient.agent.sessionsCreate({ title: `回放 · ${row.title}` });
      await orpcClient.agent.researchUnitUpdate({ id: session.id, as_of: nextAsOf, pit_strict: true });
      setActiveSessionId(session.id);
      setAsOf(nextAsOf);
      void navigate({ to: '/$space', params: { space: 'investigation' } });
    } finally {
      setReplayBusy(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-80" />
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-44 w-full" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <Alert tone="danger" icon={<AlertTriangle className="size-4" strokeWidth={1.6} />}>
        策略验证失败：{error instanceof Error ? error.message : '未知错误'}。可重试。
      </Alert>
    );
  }

  const warning = data.warning_performance;
  const crisis = data.crisis_summary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          ariaLabel="研究子视图"
          value={subView}
          onChange={setSubView}
          options={[
            { value: 'summary', label: '结论与总结' },
            { value: 'metrics', label: '三层评价指标' },
            { value: 'crises', label: '历史危机回放' },
            { value: 'baselines', label: '基线对照与局限' },
          ]}
        />
        <Button size="sm" variant="ghost" onClick={() => void refetch()} loading={isFetching}>
          {!isFetching && <RotateCcw className="size-3" strokeWidth={1.8} />}
          重新计算
        </Button>
      </div>

      {/* 1. 结论与总结（默认首屏） */}
      {subView === 'summary' ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="meta">当前研究单元核心结论</div>
                <h2 className="text-subtitle font-semibold text-pretty text-[var(--text-primary)]">
                  {currentCard
                    ? currentCard.headline
                    : '尚未关联当前研判结论，可在研判空间发起或选择一次记录。'}
                </h2>
                <p className="text-dense text-[var(--text-secondary)]">
                  {currentCard
                    ? `最近定级 ${currentCard.risk_level} · 置信度 ${currentCard.confidence.toFixed(2)} · 覆盖 ${currentCard.coverage?.dims_covered ?? '—'}/${currentCard.coverage?.dims_total ?? '—'} 维`
                    : `当前回测样本期 ${data.configuration.sample_start ?? '—'} 至 ${data.configuration.sample_end ?? '—'}。`}
                </p>
              </div>
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  void askAssistant('请为当前研究单元生成一份结构化执行摘要，并指出关键不确定性')
                }
              >
                <Sparkles className="size-3" strokeWidth={1.7} />
                生成执行摘要
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-2">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-4">
              <div className="mb-3 text-dense font-semibold text-[var(--text-primary)]">结论演变时间线</div>
              {recentRuns.length === 0 ? (
                <p className="text-dense text-[var(--text-tertiary)]">暂无历史研判演进记录。</p>
              ) : (
                <ol className="space-y-2.5">
                  {recentRuns.slice(0, 5).map((r) => (
                    <li key={r.run_id} className="flex items-start justify-between gap-3 text-dense">
                      <div className="min-w-0">
                        <div className="truncate text-[var(--text-primary)]">{r.headline}</div>
                        <div className="meta mt-0.5">
                          {r.as_of.slice(0, 10)} · {modeLabel(r.mode)}
                        </div>
                      </div>
                      <RiskBadge level={r.risk_level} />
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-4">
              <div className="mb-3 text-dense font-semibold text-[var(--text-primary)]">三层验证概览</div>
              <dl className="space-y-2.5 text-dense">
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">P1 预警表现</dt>
                  <dd className="font-mono-code text-[var(--text-primary)]">
                    {warning.status === 'ok' ? `已接入 · ${warning.eval_dates_used ?? 0} 评估日` : '未接入'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">P2 结果可信性</dt>
                  <dd className="font-mono-code text-[var(--text-primary)]">
                    {data.credibility.metrics[0]?.n ? `${data.credibility.metrics[0].n} 样本` : '暂无样本'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="text-[var(--text-secondary)]">P3 历史危机命中</dt>
                  <dd className="font-mono-code text-[var(--text-primary)]">
                    {crisis.status === 'not_connected'
                      ? '未接入'
                      : crisis.predicted_high > 0
                        ? `${crisis.hits} / ${crisis.predicted_high}`
                        : '—'}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      ) : null}

      {/* 2. 三层评价指标 */}
      {subView === 'metrics' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3.5 py-2.5 text-meta text-[var(--text-secondary)]">
            <span>
              样本期{' '}
              <strong className="font-mono-code text-[var(--text-primary)]">
                {data.configuration.sample_start && data.configuration.sample_end
                  ? `${data.configuration.sample_start} ~ ${data.configuration.sample_end}`
                  : '历史情景未接入'}
              </strong>
            </span>
            <span>
              情景日{' '}
              <strong className="font-mono-code text-[var(--text-primary)]">
                {data.configuration.eval_date_count > 0 ? `${data.configuration.eval_date_count} 个` : '—'}
              </strong>
            </span>
            <span>
              期限{' '}
              <strong className="font-mono-code text-[var(--text-primary)]">
                {data.configuration.horizons.map((h) => `${h}日`).join(' / ')}
              </strong>
            </span>
            <span>
              模型{' '}
              <strong className="font-mono-code text-[var(--text-primary)]">
                {data.configuration.model_version}
              </strong>
            </span>
            <span className="ml-auto font-mono-code">快照 {data.snapshot_hash}</span>
          </div>

          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-dense font-semibold text-[var(--text-primary)]">第一层 · 预警表现</h3>
              <Badge tone={warning.status === 'ok' ? 'ok' : 'warn'}>
                {warning.status === 'ok' ? (warning.model_version ?? '已接入') : '未接入'}
              </Badge>
            </div>
            {warning.status === 'ok' ? (
              <MetricGroupTable
                group={{ metrics: warning.metrics, note: warning.limitations?.join('；') }}
                emptyHint="暂无指标"
              />
            ) : (
              <div className="rounded-lg border border-[var(--warn-border)] bg-[var(--warn-tint)] px-3.5 py-2.5 text-dense text-[var(--warn-ink)]">
                {warning.reason ?? '预警表现层尚未接入冻结标签与概率序列，暂不展示空表。'}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="text-dense font-semibold text-[var(--text-primary)]">第二层 · 结果可信性</h3>
            <MetricGroupTable group={data.credibility} emptyHint="暂无决策卡样本" />
          </section>

          <section className="space-y-2">
            <h3 className="text-dense font-semibold text-[var(--text-primary)]">第三层 · 决策价值</h3>
            <MetricGroupTable group={data.decision_value} emptyHint="暂无决策卡样本" />
          </section>
        </div>
      ) : null}

      {/* 3. 历史危机回放（合并去重） */}
      {subView === 'crises' ? (
        <div className="grid grid-cols-1 gap-4 @3xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.9fr)]">
          <div className="space-y-2">
            {crisis.status === 'not_connected' ? (
              <EmptyState
                icon={<History className="size-6" />}
                title="历史危机数据未接入"
                description="危机清单与回放将由服务端研究数据源提供。"
              />
            ) : null}
            {data.crises.map((row) => {
              const active = activeCrisis?.campaign_id === row.campaign_id;
              return (
                <button
                  key={row.campaign_id}
                  type="button"
                  onClick={() => setSelectedCrisisId(row.campaign_id)}
                  className={`flex w-full flex-col gap-1 rounded-md border px-3 py-2.5 text-left transition-colors duration-[var(--dur-fast)] ${
                    active
                      ? 'border-[var(--border-strong)] bg-[var(--surface-elevated)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-base)] hover:bg-[var(--surface-inset)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-dense font-medium text-[var(--text-primary)]">
                      {row.title}
                    </span>
                    {row.hit === null ? (
                      <Badge tone="neutral">数据不足</Badge>
                    ) : row.hit ? (
                      <StatusDot tone="ok" label="命中" />
                    ) : (
                      <StatusDot tone="neutral" label="未命中" />
                    )}
                  </div>
                  <div className="meta">
                    {row.as_of} {row.baseline ? `· CFSI ${row.baseline.cfsi.toFixed(1)}` : ''}
                  </div>
                </button>
              );
            })}
            <p className="meta px-1 pt-1">{crisis.note}</p>
          </div>

          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-4">
            {!activeCrisis ? (
              <EmptyState
                icon={<History className="size-6" />}
                title={crisis.status === 'not_connected' ? '历史危机数据未接入' : '暂无危机回放'}
                description={
                  crisis.status === 'not_connected'
                    ? (crisis.reason ?? '等待服务端研究数据源接入。')
                    : '请选择左侧历史危机情景。'
                }
              />
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-subtitle font-semibold text-[var(--text-primary)]">
                      {activeCrisis.title}
                    </h3>
                    <div className="meta mt-0.5">
                      分析时点 {activeCrisis.as_of} · 首次预警 {activeCrisis.first_warning_day ?? '—'} ·
                      提前期{' '}
                      {activeCrisis.lead_time_days === null ? '—' : `${activeCrisis.lead_time_days} 日`}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    loading={replayBusy}
                    onClick={() => void openReplay(activeCrisis)}
                  >
                    进入严格时点回放
                  </Button>
                </div>

                {crisisSeries ? (
                  <CrisisCurve
                    rows={crisisSeries.rows}
                    marker={activeCrisis.first_warning_day ?? undefined}
                  />
                ) : (
                  <Skeleton className="h-[160px] w-full" />
                )}

                <div className="flex flex-wrap gap-1.5">
                  {activeCrisis.horizons.map((h) => (
                    <Badge key={h.h} tone="neutral" pill={false} className="font-mono-code">
                      +{h.h}日 {h.level ?? '—'}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {/* 4. 基线对照与局限 */}
      {subView === 'baselines' ? (
        <div className="space-y-4">
          {data.baselines.length === 0 ? (
            <EmptyState
              icon={<History className="size-6" strokeWidth={1.5} />}
              title="尚未运行基线对照实验"
              description="请先在上方切换至「论文实验」运行对照实验臂。"
            />
          ) : (
            <div className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)]">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>组</TableHead>
                    <TableHead>实验臂</TableHead>
                    <TableHead align="right">行动损失</TableHead>
                    <TableHead align="right">95% 区间</TableHead>
                    <TableHead align="right">p 值</TableHead>
                    <TableHead align="right">n</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.baselines.map((b) => (
                    <TableRow key={`${b.group}-${b.arm}`}>
                      <TableCell>{b.group}</TableCell>
                      <TableCell>{b.arm}</TableCell>
                      <TableCell mono align="right">
                        {fmtScore(b.value)}
                      </TableCell>
                      <TableCell mono align="right" muted>
                        {b.ci_low === null || b.ci_high === null
                          ? '—'
                          : `[${fmtScore(b.ci_low)}, ${fmtScore(b.ci_high)}]`}
                      </TableCell>
                      <TableCell mono align="right">
                        {b.p_value === null ? '—' : b.p_value.toFixed(3)}
                      </TableCell>
                      <TableCell mono align="right">
                        {b.n}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}

          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-base)] p-4">
            <div className="text-dense font-semibold text-[var(--text-primary)]">口径与局限声明</div>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-meta leading-relaxed text-[var(--text-tertiary)]">
              {data.limitations.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
    </div>
  );
};
