import {
  Alert,
  Badge,
  Button,
  EmptyState,
  PageHeader,
  RiskBadge,
  riskMeta,
  SegmentedControl,
  Skeleton,
} from '@cbr-maw/design-system';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Activity, AlertTriangle, ArrowRight, Clock, Database, RefreshCw } from 'lucide-react';
import React from 'react';
import { EChartBox } from '../../components/EChartBox';
import { useSetSpace } from '../../lib/nav';
import { orpcClient } from '../../lib/orpc';
import type { SituationDimension, SituationOverview } from '../../lib/types';
import { useCssVars } from '../../lib/useCssVar';
import { useCaseStore } from '../../store/case';
import { useRegisterPageContext, useRegisterViewContext } from '../../store/pageContext';
import { fmtAgo, SituationDetails } from './SituationDetails';
import { SituationDimsPanel } from './SituationDimsPanel';

const DIM_ORDER = ['equity', 'bond', 'credit', 'fx', 'crossborder', 'global'] as const;

const DIM_LABEL: Record<string, string> = {
  equity: '股票市场',
  bond: '债券与资金面',
  credit: '信用溢价',
  fx: '人民币汇率',
  crossborder: '跨境资金',
  global: '全球传导',
};

function fmtTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });
}

function toScore(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value <= 1 ? value * 100 : value));
}

function parseDimRecord(raw: unknown): Record<string, number> {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== 'object') return {};
  const out: Record<string, number> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'number') out[key] = item;
    else if (item && typeof item === 'object' && typeof (item as { value?: unknown }).value === 'number') {
      out[key] = (item as { value: number }).value;
    }
  }
  return out;
}

export const SituationView: React.FC = () => {
  const asOf = useCaseStore((s) => s.asOf);
  const focusDims = useCaseStore((s) => s.focusDims);
  const toggleFocusDim = useCaseStore((s) => s.toggleFocusDim);
  const clearFocusDims = useCaseStore((s) => s.clearFocusDims);
  const setSpace = useSetSpace();
  const navigate = useNavigate();

  const [range, setRange] = React.useState<'30d' | '90d' | '1y'>('30d');
  const [dimView, setDimView] = React.useState<'rank' | 'radar'>('rank');
  const [todoCollapsed, setTodoCollapsed] = React.useState(false);

  const colors = useCssVars({
    info: '--info-solid',
    infoTint: '--info-tint',
    warn: '--warn-solid',
    danger: '--danger-solid',
    axis: '--border-default',
    grid: '--border-subtle',
    label: '--text-tertiary',
  });

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['situation-overview', asOf],
    queryFn: () => orpcClient.situation.overview({ asOf }) as Promise<SituationOverview>,
  });

  const cfsi = data?.cfsi ?? null;
  const coverage = data?.coverage ?? null;
  const latest = data?.latest ?? null;
  const investigations = data?.investigations ?? [];
  const horizons = data?.horizons ?? null;
  const todos = data?.todos ?? [];
  const actorSnapshot = data?.actor_snapshot ?? null;
  const rows = (data?.history?.rows ?? []) as Array<Record<string, unknown>>;

  const historySeries = React.useMemo(() => {
    const parsed = rows
      .map((r) => ({
        date: String(r.as_of ?? '').slice(0, 10),
        cfsi: typeof r.cfsi === 'number' ? r.cfsi : null,
      }))
      .filter((p): p is { date: string; cfsi: number } => Boolean(p.date) && p.cfsi !== null);
    const limit = range === '30d' ? 30 : range === '90d' ? 90 : 365;
    return parsed.slice(-limit);
  }, [rows, range]);

  const dims = React.useMemo(() => {
    const source = cfsi?.dims ?? {};
    return DIM_ORDER.map((key) => {
      const item = (source[key] ?? {}) as SituationDimension;
      const value = toScore(item.value);
      return {
        key,
        label: item.name ?? DIM_LABEL[key] ?? '其他维度',
        value,
        weight: typeof item.weight === 'number' ? item.weight : null,
        missing: typeof item.value !== 'number',
      };
    });
  }, [cfsi?.dims]);

  const previousDims = React.useMemo(() => {
    if (rows.length < 2) return {} as Record<string, number>;
    for (let i = rows.length - 2; i >= 0; i -= 1) {
      const parsed = parseDimRecord(rows[i]?.dims);
      if (Object.keys(parsed).length > 0) return parsed;
    }
    return {} as Record<string, number>;
  }, [rows]);

  const rankedDims = React.useMemo(() => {
    return [...dims]
      .filter((d) => !d.missing)
      .sort((a, b) => b.value - a.value)
      .map((d) => {
        const prev = previousDims[d.key];
        const delta = typeof prev === 'number' ? d.value - toScore(prev) : null;
        return { ...d, delta };
      });
  }, [dims, previousDims]);

  const dominant = rankedDims[0] ?? null;
  const missing = cfsi?.missing_dims ?? [];
  const horizonMissing =
    typeof horizons?.h5 !== 'number' ||
    typeof horizons?.h10 !== 'number' ||
    typeof horizons?.h20 !== 'number';

  const radarValues = DIM_ORDER.map((key) => {
    const hit = dims.find((d) => d.key === key);
    return hit && !hit.missing ? Number(hit.value.toFixed(1)) : 0;
  });

  const delta1d = React.useMemo(() => {
    if (historySeries.length < 2) return null;
    const last = historySeries[historySeries.length - 1]?.cfsi;
    const prev = historySeries[historySeries.length - 2]?.cfsi;
    return typeof last === 'number' && typeof prev === 'number' ? last - prev : null;
  }, [historySeries]);

  const transmission = latest?.transmission_chain ?? [];
  const drivers = (latest?.drivers ?? []).filter((d) => typeof d.contribution === 'number').slice(0, 4);
  const pendingTriage =
    latest?.hitl_status === 'pending' || (latest ? latest.verification.unresolved_conflicts > 0 : false);

  useRegisterPageContext('situation', '市场态势', [
    { label: 'CFSI', value: typeof cfsi?.cfsi === 'number' ? cfsi.cfsi.toFixed(1) : '—' },
    { label: '定级', value: cfsi?.level ? riskMeta(cfsi.level).short : '—' },
    { label: '覆盖', value: coverage ? `${coverage.dimsCovered}/${coverage.dimsTotal} 维` : '—' },
    ...(focusDims.length > 0
      ? [{ label: '聚焦', value: focusDims.map((dim) => DIM_LABEL[dim] ?? '其他维度').join('、') }]
      : []),
  ]);

  useRegisterViewContext({
    resources: [...(latest ? [`run://${latest.run_id}`] : []), ...focusDims.map((d) => `series://cfsi.${d}`)],
  });

  const openRun = (runId: string) => {
    void navigate({
      to: '/$space',
      params: { space: 'investigation' },
      search: { run: runId },
    });
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1200px] space-y-4 px-4 py-4 @2xl:px-6 @2xl:py-5">
        <PageHeader
          title="市场态势"
          description={
            <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <Clock className="size-3" strokeWidth={1.6} />
              时点 {fmtTime(asOf)} · 全局宏观快照只读
            </span>
          }
          badges={
            coverage ? (
              <Badge
                tone={coverage.tier === 'official' ? 'ok' : coverage.tier === 'reference' ? 'warn' : 'danger'}
              >
                {coverage.tier === 'official'
                  ? '正式口径'
                  : coverage.tier === 'reference'
                    ? '参考级'
                    : '数据不足'}
                {coverage.dimsCovered}/{coverage.dimsTotal} 维
              </Badge>
            ) : null
          }
          actions={
            <>
              <Button variant="secondary" size="md" onClick={() => void refetch()} disabled={isFetching}>
                <RefreshCw className={`size-3 ${isFetching ? 'animate-spin' : ''}`} strokeWidth={1.6} />
                刷新
              </Button>
              <Button
                variant="primary"
                size="md"
                onClick={() => setSpace('investigation')}
                data-tutorial="situation-start"
              >
                <Activity className="size-3.5" strokeWidth={1.8} />
                发起研判
              </Button>
            </>
          }
        />

        {/* 会话上下文叠加条 */}
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-1.5 text-meta">
          <span className="size-1.5 rounded-full bg-[var(--info-solid)]" aria-hidden />
          <span className="text-[var(--text-secondary)]">当前研究单元聚焦：</span>
          {focusDims.length === 0 ? (
            <span className="text-[var(--text-tertiary)]">全局六维（点击下方任意维度可加入会话聚焦）</span>
          ) : (
            focusDims.map((dim) => (
              <Badge key={dim} tone="info" pill={false}>
                {DIM_LABEL[dim] ?? '其他维度'}
              </Badge>
            ))
          )}
          {focusDims.length > 0 ? (
            <Button variant="ghost" size="sm" className="ml-auto h-6 px-2" onClick={clearFocusDims}>
              清除聚焦
            </Button>
          ) : null}
        </div>

        {/* 无框三列 KPI 指标带 */}
        <section
          data-tutorial="situation-today"
          className="grid grid-cols-1 border-b border-[var(--border-subtle)] pb-4 @3xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.25fr)_minmax(0,0.9fr)]"
        >
          <div className="pb-3 @3xl:pb-0 @3xl:pr-5">
            <div className="flex items-center justify-between text-meta text-[var(--text-tertiary)]">
              <span>压力分位</span>
              <span>经验分位，非绝对风险</span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2.5">
              <span className="font-mono-code text-display font-semibold tabular-nums text-[var(--text-primary)]">
                {typeof cfsi?.cfsi === 'number' ? cfsi.cfsi.toFixed(1) : '—'}
              </span>
              {cfsi?.level ? <RiskBadge level={cfsi.level as never} /> : null}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 text-meta">
              {delta1d !== null ? (
                <span className={delta1d >= 0 ? 'text-[var(--danger-ink)]' : 'text-[var(--ok-ink)]'}>
                  Δ1日 {delta1d >= 0 ? '+' : '−'}
                  {Math.abs(delta1d).toFixed(1)}
                </span>
              ) : null}
              <span className="text-[var(--text-tertiary)]">主导 {dominant?.label ?? '—'}</span>
            </div>
          </div>

          <div className="border-t border-[var(--border-subtle)] py-3 @3xl:border-l @3xl:border-t-0 @3xl:px-5 @3xl:py-0">
            <div className="flex items-center justify-between text-meta text-[var(--text-tertiary)]">
              <span>预警窗口</span>
              <span>未来进入高压概率</span>
            </div>
            <div className="mt-2 flex flex-col gap-1.5">
              {[
                { label: '5 日', value: horizons?.h5 ?? null },
                { label: '10 日', value: horizons?.h10 ?? null },
                { label: '20 日', value: horizons?.h20 ?? null },
              ].map((h) => {
                const isMissing = h.value === null || typeof h.value !== 'number';
                const pct = isMissing ? 0 : Math.max(0, Math.min(100, (h.value as number) * 100));
                return (
                  <div key={h.label} className="flex items-center gap-2.5">
                    <span className="w-10 shrink-0 text-meta text-[var(--text-secondary)]">{h.label}</span>
                    <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--surface-inset)]">
                      <div
                        className={`h-full rounded-full ${
                          isMissing
                            ? 'bg-[var(--border-default)]'
                            : pct >= 50
                              ? 'bg-[var(--danger-solid)]'
                              : pct >= 25
                                ? 'bg-[var(--warn-solid)]'
                                : 'bg-[var(--info-solid)]'
                        }`}
                        style={{ width: `${isMissing ? 0 : Math.max(2, pct)}%` }}
                      />
                    </div>
                    <span className="w-14 shrink-0 text-right font-mono-code text-dense tabular-nums text-[var(--text-primary)]">
                      {isMissing ? '未接入' : `${pct.toFixed(1)}%`}
                    </span>
                  </div>
                );
              })}
            </div>
            {horizonMissing ? (
              <p className="mt-1.5 text-meta text-[var(--text-tertiary)]">
                未接入期限缺少预测数据，补齐资料库后重算。
              </p>
            ) : null}
          </div>

          <div className="border-t border-[var(--border-subtle)] pt-3 @3xl:border-l @3xl:border-t-0 @3xl:pl-5 @3xl:pt-0">
            <div className="text-meta text-[var(--text-tertiary)]">运行与覆盖</div>
            <dl className="mt-2 space-y-1.5 text-dense">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">覆盖维度</dt>
                <dd className="font-mono-code tabular-nums text-[var(--text-primary)]">
                  {coverage ? `${coverage.dimsCovered}/${coverage.dimsTotal} 维` : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">指数 τ 参数</dt>
                <dd className="font-mono-code tabular-nums text-[var(--text-primary)]">
                  {typeof cfsi?.tau === 'number' ? cfsi.tau.toFixed(1) : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-[var(--text-secondary)]">最近研判</dt>
                <dd className="font-mono-code text-[var(--text-primary)]">
                  {latest ? fmtAgo(latest.created_at) : '尚无'}
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* 条件式待办行动条 */}
        {todos.length > 0 ? (
          <section className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)]">
            <div className="flex items-center justify-between bg-[var(--surface-inset)] px-3 py-1.5 text-meta text-[var(--text-secondary)]">
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="size-3 text-[var(--warn-ink)]" strokeWidth={1.7} />
                需要你处理（{todos.length} 项）
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 px-2"
                onClick={() => setTodoCollapsed((v) => !v)}
              >
                {todoCollapsed ? '展开' : '收起'}
              </Button>
            </div>
            {!todoCollapsed ? (
              <div className="divide-y divide-[var(--border-subtle)]">
                {todos.slice(0, 4).map((todo, idx) => (
                  <button
                    key={`${todo.kind}-${idx}`}
                    type="button"
                    onClick={() => {
                      if (todo.kind === 'data') setSpace('library');
                      else if (todo.run_id) openRun(todo.run_id);
                    }}
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-dense transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-elevated)]"
                  >
                    <span className="min-w-0 truncate text-[var(--text-primary)]">
                      <span className="font-medium">{todo.title}</span>
                      <span className="ml-2 text-meta text-[var(--text-tertiary)]">{todo.detail}</span>
                    </span>
                    <ArrowRight className="size-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.6} />
                  </button>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        {coverage && coverage.tier !== 'official' ? (
          <Alert
            tone="warn"
            icon={<Database className="size-4" strokeWidth={1.6} />}
            title={coverage.label}
            action={
              <Button variant="secondary" size="sm" onClick={() => setSpace('library')}>
                去补数据
              </Button>
            }
          >
            缺失维度：
            {missing.length > 0 ? missing.map((m) => DIM_LABEL[m] ?? '其他维度').join('、') : '未标注'}
            。补齐数据后恢复正式口径。
          </Alert>
        ) : null}

        {/* 主视觉 70/30 分栏：CFSI 历史走势 + 六维结构 */}
        <section className="grid grid-cols-1 gap-6 @4xl:grid-cols-[minmax(0,1.75fr)_minmax(0,1fr)]">
          <div>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <h2 className="text-dense font-semibold text-[var(--text-primary)]">
                跨境压力指数（CFSI）走势
              </h2>
              <SegmentedControl
                ariaLabel="走势周期"
                value={range}
                onChange={setRange}
                options={[
                  { value: '30d', label: '30 日' },
                  { value: '90d', label: '90 日' },
                  { value: '1y', label: '1 年' },
                ]}
              />
            </div>
            {isLoading ? (
              <Skeleton className="h-[260px] w-full" />
            ) : historySeries.length < 2 ? (
              <EmptyState
                icon={<Activity className="size-6" strokeWidth={1.5} />}
                title="历史序列样本不足"
                description="当前区间不足 2 个观测点，无法绘制趋势曲线。"
              />
            ) : (
              <EChartBox
                label={`跨境压力指数近 ${range} 走势，最新分位 ${historySeries[historySeries.length - 1]?.cfsi.toFixed(1) ?? '—'}`}
                className="h-[260px] w-full"
                option={{
                  backgroundColor: 'transparent',
                  grid: { left: 36, right: 16, top: 18, bottom: 24 },
                  tooltip: { trigger: 'axis' },
                  xAxis: {
                    type: 'category',
                    data: historySeries.map((p) => p.date),
                    axisLine: { lineStyle: { color: colors.grid } },
                    axisLabel: { color: colors.label, fontSize: 11 },
                  },
                  yAxis: {
                    type: 'value',
                    min: 0,
                    max: 100,
                    splitLine: { lineStyle: { color: colors.grid } },
                    axisLabel: { color: colors.label, fontSize: 11 },
                  },
                  series: [
                    {
                      type: 'line',
                      data: historySeries.map((p) => p.cfsi),
                      smooth: false,
                      showSymbol: false,
                      lineStyle: { width: 2, color: colors.info },
                      areaStyle: { color: colors.infoTint },
                      markLine: {
                        silent: true,
                        symbol: 'none',
                        label: { color: colors.label, fontSize: 11, position: 'insideEndTop' },
                        data: [
                          { yAxis: 75, lineStyle: { color: colors.warn, type: 'dashed' }, name: '75 高压' },
                          { yAxis: 90, lineStyle: { color: colors.danger, type: 'dashed' }, name: '90 极高' },
                        ],
                      },
                    },
                  ],
                }}
              />
            )}
          </div>

          <SituationDimsPanel
            isLoading={isLoading}
            dimView={dimView}
            onChangeDimView={setDimView}
            rankedDims={rankedDims}
            dominantLabel={dominant?.label ?? '无'}
            dimOrder={DIM_ORDER}
            dimLabel={DIM_LABEL}
            radarValues={radarValues}
            focusDims={focusDims}
            onToggleFocus={toggleFocusDim}
            onGoLibrary={() => setSpace('library')}
            colors={colors}
          />
        </section>

        <SituationDetails
          actorSnapshot={actorSnapshot}
          latest={latest}
          investigations={investigations}
          transmission={transmission}
          drivers={drivers}
          pendingTriage={pendingTriage}
          openRun={openRun}
          setSpace={(s) => setSpace(s)}
        />
      </div>
    </div>
  );
};
