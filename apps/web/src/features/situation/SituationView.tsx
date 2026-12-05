import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Database,
  GitBranch,
  Info,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import type React from 'react';
import { useMemo, useState } from 'react';
import Counter from '../../components/Counter';
import MagicBento, { type MagicBentoItem } from '../../components/MagicBento';
import { SegmentedControl } from '../../components/SegmentedControl';
import { SituationGlideSelect, type SituationGlideSelectOption } from '../../components/SituationGlideSelect';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import { Alert, AlertDescription, AlertTitle } from '../../components/ui/alert';
import { Badge } from '../../components/ui/badge';
import { Button } from '../../components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover';
import { Progress } from '../../components/ui/progress';
import { Skeleton } from '../../components/ui/skeleton';
import { fetchCampaigns, fetchSituationOverview, type SituationDimension } from '../../lib/api';
import { useSetSpace } from '../../lib/nav';
import { useCaseStore } from '../../store/case';
import { useRegisterPageContext } from '../../store/pageContext';
import { useUiStore } from '../../store/ui';
import { CfsiTrendChart, DimSparkline, DimsHeatmapStrip, DimsStructureChart } from './SituationCharts';
import { CfsiHeadroomGauge } from './SituationZone1Gauge';
import { ModalityDonutChart, TransmissionChainGraph } from './SituationZone3Charts';
import {
  DIM_LABEL,
  DIM_ORDER,
  fmtAgo,
  fmtTime,
  getRiskMeta,
  MODE_LABEL,
  normalizeHistoryRows,
  parseDimRecord,
  sliceByWindow,
  type TimeWindow,
  toScore,
} from './situationUtils';
import './styles/situation-theme.css';

const LIVE_ASOF_VALUE = '__live__';
const VISIBLE_TIMELINE_COUNT = 5;

const TIME_WINDOW_ITEMS: Array<{ value: TimeWindow; label: string }> = [
  { value: '7d', label: '近7天' },
  { value: '30d', label: '近30天' },
  { value: '90d', label: '近90天' },
  { value: 'all', label: '全部' },
];

const DIM_VIEW_ITEMS: Array<{ value: 'ranking' | 'radar'; label: string }> = [
  { value: 'ranking', label: '变化排行' },
  { value: 'radar', label: '雷达图' },
];

const TimelineItem: React.FC<{
  run: {
    run_id: string;
    as_of: string;
    risk_level: string;
    mode: string;
    created_at: string;
    headline: string;
  };
  compact?: boolean;
  onOpen: (runId: string) => void;
}> = ({ run, compact = false, onOpen }) => {
  const meta = getRiskMeta(run.risk_level);
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(run.run_id)}
        className={`flex w-full cursor-pointer flex-col gap-1 border border-[var(--ds-color-border-subtle)] px-3 py-2 text-left transition-colors hover:border-[var(--ds-color-accent)] hover:bg-[var(--ds-color-selected-bg)] ${
          compact
            ? 'rounded-[var(--ds-radius-button)] bg-[var(--ds-color-surface)]'
            : 'rounded-[var(--ds-radius-panel)] bg-[var(--ds-color-canvas)]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[var(--ds-color-text-muted)] tabular-nums">
            {run.as_of.slice(0, 10)}
          </span>
          <div className="flex items-center gap-2">
            {!compact ? (
              <span className="text-[11px] text-[var(--ds-color-text-muted)]">
                {MODE_LABEL[run.mode] ?? run.mode} · {fmtAgo(run.created_at)}
              </span>
            ) : null}
            <Badge variant={meta.badgeVariant} className="h-[18px] px-1.5 text-[10px]">
              {meta.short}
            </Badge>
          </div>
        </div>
        <div
          className={`truncate font-medium text-[var(--ds-color-heading)] ${
            compact ? 'text-[12px]' : 'text-[13px]'
          }`}
        >
          {run.headline}
        </div>
      </button>
    </li>
  );
};

export const SituationView: React.FC = () => {
  const isDark = useUiStore((s) => s.theme === 'dark');
  const magicTheme = isDark ? 'dark' : 'light';
  const asOf = useCaseStore((s) => s.asOf);
  const setAsOf = useCaseStore((s) => s.setAsOf);
  const setSpace = useSetSpace();
  const navigate = useNavigate();

  const [timeWindow, setTimeWindow] = useState<TimeWindow>('90d');
  const [dimView, setDimView] = useState<'ranking' | 'radar'>('ranking');
  const [highlightedDimKey, setHighlightedDimKey] = useState<string | null>(null);
  const [pinnedDate, setPinnedDate] = useState<string | null>(null);

  const { data: campaigns = [] } = useQuery({
    queryKey: ['campaigns'],
    queryFn: fetchCampaigns,
    staleTime: 60_000,
  });

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ['situation-overview', asOf],
    queryFn: () => fetchSituationOverview(asOf),
  });

  const cfsi = data?.cfsi ?? null;
  const coverage = data?.coverage ?? null;
  const latest = data?.latest ?? null;
  const investigations = data?.investigations ?? [];
  const rawRows = (data?.history?.rows ?? []) as Array<Record<string, unknown>>;

  const historyPoints = useMemo(() => normalizeHistoryRows(rawRows), [rawRows]);
  const windowedPoints = useMemo(() => sliceByWindow(historyPoints, timeWindow), [historyPoints, timeWindow]);

  const pinnedIndex = useMemo(
    () => (pinnedDate ? windowedPoints.findIndex((pt) => pt.date === pinnedDate) : -1),
    [windowedPoints, pinnedDate],
  );
  const pinnedPoint = pinnedIndex >= 0 ? windowedPoints[pinnedIndex] : null;

  const togglePinnedDate = (date: string) => {
    setPinnedDate((prev) => (prev === date ? null : date));
  };

  const stepPinnedDate = (offset: -1 | 1) => {
    if (windowedPoints.length === 0) return;
    if (pinnedIndex < 0) {
      const targetIdx = offset < 0 ? Math.max(0, windowedPoints.length - 2) : windowedPoints.length - 1;
      setPinnedDate(windowedPoints[targetIdx]?.date ?? null);
      return;
    }
    const nextIdx = Math.max(0, Math.min(windowedPoints.length - 1, pinnedIndex + offset));
    setPinnedDate(windowedPoints[nextIdx]?.date ?? null);
  };

  const dims = useMemo(() => {
    const source = cfsi?.dims ?? {};
    return DIM_ORDER.map((key) => {
      const item = (source[key] ?? {}) as SituationDimension;
      const value = toScore(item.value);
      return {
        key,
        label: item.name ?? DIM_LABEL[key] ?? key,
        value,
        weight: typeof item.weight === 'number' ? item.weight : null,
        missing: typeof item.value !== 'number',
      };
    });
  }, [cfsi?.dims]);

  const previousDims = useMemo(() => {
    if (rawRows.length < 2) return {} as Record<string, number>;
    for (let i = rawRows.length - 2; i >= 0; i -= 1) {
      const parsed = parseDimRecord(rawRows[i]?.dims);
      if (Object.keys(parsed).length > 0) return parsed;
    }
    return {} as Record<string, number>;
  }, [rawRows]);

  const rankedDims = useMemo(() => {
    return [...dims]
      .filter((d) => !d.missing)
      .sort((a, b) => b.value - a.value)
      .map((d) => {
        const prev = previousDims[d.key];
        const delta = typeof prev === 'number' ? d.value - toScore(prev) : null;
        return { ...d, delta };
      });
  }, [dims, previousDims]);

  const orderedDims = useMemo(
    () => [
      ...rankedDims,
      ...dims.filter((d) => d.missing).map((d) => ({ ...d, delta: null as number | null })),
    ],
    [rankedDims, dims],
  );

  const displayDims = useMemo(() => {
    if (!pinnedPoint) return dims;
    return DIM_ORDER.map((key) => {
      const raw = pinnedPoint.dims[key];
      const hasVal = typeof raw === 'number' && Number.isFinite(raw);
      return {
        key,
        label: DIM_LABEL[key] ?? key,
        value: hasVal ? toScore(raw) : 0,
        weight: dims.find((d) => d.key === key)?.weight ?? null,
        missing: !hasVal,
      };
    });
  }, [pinnedPoint, dims]);

  const displayPrevDims = useMemo(() => {
    if (!pinnedPoint) return previousDims;
    const histIdx = historyPoints.findIndex((pt) => pt.date === pinnedPoint.date);
    if (histIdx <= 0) return {} as Record<string, number>;
    return historyPoints[histIdx - 1]?.dims ?? {};
  }, [pinnedPoint, previousDims, historyPoints]);

  const displayRankedDims = useMemo(() => {
    if (!pinnedPoint) return rankedDims;
    return [...displayDims]
      .filter((d) => !d.missing)
      .sort((a, b) => b.value - a.value)
      .map((d) => {
        const prev = displayPrevDims[d.key];
        const delta = typeof prev === 'number' ? d.value - toScore(prev) : null;
        return { ...d, delta };
      });
  }, [pinnedPoint, rankedDims, displayDims, displayPrevDims]);

  const displayOrderedDims = useMemo(
    () =>
      pinnedPoint
        ? [
            ...displayRankedDims,
            ...displayDims.filter((d) => d.missing).map((d) => ({ ...d, delta: null as number | null })),
          ]
        : orderedDims,
    [pinnedPoint, displayRankedDims, displayDims, orderedDims],
  );

  const dimSeriesMap = useMemo(() => {
    const out: Record<string, Array<number | null>> = {};
    for (const key of DIM_ORDER) {
      out[key] = windowedPoints.map((pt) => {
        const raw = pt.dims[key];
        return typeof raw === 'number' && Number.isFinite(raw) ? toScore(raw) : null;
      });
    }
    return out;
  }, [windowedPoints]);

  const dominant = rankedDims[0] ?? null;
  const displayDominant = displayRankedDims[0] ?? null;
  const deteriorating = rankedDims.filter((d) => typeof d.delta === 'number' && d.delta >= 2).slice(0, 2);
  const easing = rankedDims.filter((d) => typeof d.delta === 'number' && d.delta <= -2).slice(0, 2);
  const missing = cfsi?.missing_dims ?? [];

  const radarValues = DIM_ORDER.map((key) => {
    const hit = displayDims.find((d) => d.key === key);
    return hit && !hit.missing ? Number(hit.value.toFixed(1)) : 0;
  });

  const transmission = latest?.transmission_chain ?? [];
  const drivers = (latest?.drivers ?? []).filter((d) => typeof d.contribution === 'number').slice(0, 4);
  const pendingTriage =
    latest?.hitl_status === 'pending' || (latest ? latest.verification.unresolved_conflicts > 0 : false);

  const riskMeta = getRiskMeta(cfsi?.level);

  useRegisterPageContext('situation', '市场态势', [
    { label: 'CFSI', value: typeof cfsi?.cfsi === 'number' ? cfsi.cfsi.toFixed(1) : '—' },
    { label: '定级', value: cfsi?.level ? riskMeta.short : '—' },
    { label: '覆盖', value: coverage ? `${coverage.dimsCovered}/${coverage.dimsTotal} 维` : '—' },
    { label: '最近研判', value: latest ? fmtAgo(latest.created_at) : '无' },
  ]);

  const openRun = (runId: string) => {
    void navigate({
      to: '/$space',
      params: { space: 'investigation' },
      search: { run: runId },
    });
  };

  const matchedCampaign = campaigns.find((c) => c.as_of.slice(0, 10) === asOf.slice(0, 10));
  const selectValue = matchedCampaign ? matchedCampaign.as_of : LIVE_ASOF_VALUE;

  const asOfOptions = useMemo<SituationGlideSelectOption[]>(() => {
    const liveDateTag = fmtTime(new Date().toISOString());
    return [
      { value: LIVE_ASOF_VALUE, label: '当前最新', tag: liveDateTag },
      ...campaigns.map((camp) => ({
        value: camp.as_of,
        label: camp.title,
        tag: camp.as_of.slice(0, 10),
      })),
    ];
  }, [campaigns]);

  const numericContrib =
    typeof latest?.modality_contrib?.numeric === 'number' ? latest.modality_contrib.numeric : null;
  const textContrib =
    typeof latest?.modality_contrib?.text === 'number' ? latest.modality_contrib.text : null;

  const recentRuns = investigations.slice(0, VISIBLE_TIMELINE_COUNT);
  const olderRuns = investigations.slice(VISIBLE_TIMELINE_COUNT, 12);

  const summaryBentoItems: MagicBentoItem[] = [
    {
      id: 'cfsi',
      colSpan: 2,
      content: (
        <div className="flex h-full min-w-0 flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--ds-color-text-muted)]">
              综合压力指数 (CFSI)
            </span>
            {coverage ? (
              <span className="text-[11px] text-[var(--ds-color-text-muted)] tabular-nums">
                已覆盖 {coverage.dimsCovered}/{coverage.dimsTotal} 个市场
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-baseline gap-2.5">
                {typeof cfsi?.cfsi === 'number' ? (
                  <Counter
                    value={cfsi.cfsi}
                    decimals={1}
                    fontSize={30}
                    fontWeight={700}
                    textColor="var(--ds-color-heading)"
                    intro={false}
                    duration={500}
                    bounce={0.14}
                    motionBlur={false}
                    padding={4}
                    className="font-[family-name:var(--ds-font-display)] tracking-tight"
                  />
                ) : (
                  <span className="font-[family-name:var(--ds-font-display)] text-[30px] leading-9 font-bold tracking-tight text-[var(--ds-color-heading)] tabular-nums">
                    —
                  </span>
                )}
                {cfsi?.level ? (
                  <Badge variant={riskMeta.badgeVariant} className="h-6 px-2">
                    {riskMeta.short}
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="h-6 px-2">
                    待计算
                  </Badge>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--ds-color-text-secondary)]">
                <span>{cfsi?.level ? riskMeta.label : '等待计算结果'}</span>
                <span aria-hidden className="text-[var(--ds-color-border-strong)]">
                  ·
                </span>
                <span className="tabular-nums text-[var(--ds-color-text-muted)]">
                  警戒线 τ {typeof cfsi?.tau === 'number' ? cfsi.tau.toFixed(1) : '—'}
                </span>
              </div>
            </div>

            <CfsiHeadroomGauge
              cfsi={typeof cfsi?.cfsi === 'number' ? cfsi.cfsi : null}
              tau={typeof cfsi?.tau === 'number' ? cfsi.tau : null}
            />
          </div>
        </div>
      ),
    },
    {
      id: 'dominant',
      colSpan: 1,
      content: (
        <div className="flex h-full min-w-0 flex-col justify-between gap-2">
          <div className="text-[12px] font-medium text-[var(--ds-color-text-muted)]">当前主要压力源</div>
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="truncate font-[family-name:var(--ds-font-display)] text-[22px] leading-8 font-bold text-[var(--ds-color-heading)]">
              {dominant?.label ?? '—'}
            </span>
            {dominant ? (
              <Counter
                value={dominant.value}
                decimals={1}
                fontSize={16}
                fontWeight={600}
                textColor="var(--ds-color-accent)"
                intro={false}
                duration={440}
                bounce={0.12}
                motionBlur={false}
                padding={2}
              />
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {deteriorating.slice(0, 1).map((d) => (
              <Badge key={d.key} variant="orange" className="h-5 px-1.5 text-[11px]">
                升温 {d.label} +{Math.abs(d.delta ?? 0).toFixed(1)}
              </Badge>
            ))}
            {easing.slice(0, 1).map((d) => (
              <Badge key={d.key} variant="green" className="h-5 px-1.5 text-[11px]">
                回落 {d.label} −{Math.abs(d.delta ?? 0).toFixed(1)}
              </Badge>
            ))}
            {deteriorating.length === 0 && easing.length === 0 ? (
              <span className="text-[12px] text-[var(--ds-color-text-muted)]">近期各市场波动平稳</span>
            ) : null}
          </div>
        </div>
      ),
    },
    {
      id: 'latest',
      colSpan: 1,
      title: latest ? (pendingTriage ? '前往复核最近研判' : '查看最近研判详情') : '前往发起研判',
      onClick: () => {
        if (latest) openRun(latest.run_id);
        else setSpace('investigation');
      },
      content: (
        <div className="flex h-full min-w-0 flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--ds-color-text-muted)]">最近一次研判</span>
            {pendingTriage ? (
              <Badge variant="orange" className="h-5 px-1.5 text-[11px]">
                待人工复核
              </Badge>
            ) : latest ? (
              <Badge variant="green" className="h-5 px-1.5 text-[11px]">
                已完成
              </Badge>
            ) : null}
          </div>
          <div className="flex flex-wrap items-baseline gap-2.5">
            <span className="font-[family-name:var(--ds-font-display)] text-[22px] leading-8 font-bold text-[var(--ds-color-heading)]">
              {latest ? fmtAgo(latest.created_at) : '暂无记录'}
            </span>
            {latest ? (
              <span className="inline-flex items-baseline gap-1 text-[12px] text-[var(--ds-color-text-secondary)] tabular-nums">
                <span>置信度</span>
                <Counter
                  value={latest.confidence}
                  decimals={2}
                  fontSize={12}
                  fontWeight={600}
                  textColor="var(--ds-color-text-secondary)"
                  intro={false}
                  duration={400}
                  bounce={0.1}
                  motionBlur={false}
                  padding={2}
                />
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[var(--ds-color-text-muted)]">
            <span className="truncate">
              {latest ? (MODE_LABEL[latest.mode] ?? latest.mode) : '点击发起首次研判'}
            </span>
            <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-[var(--ds-color-accent)]">
              {latest ? (pendingTriage ? '去复核' : '查看详情') : '去研判'}
              <ArrowUpRight className="size-3" />
            </span>
          </div>
        </div>
      ),
    },
  ];

  return (
    <div className="situation-theme h-full overflow-y-auto" data-accessibility="enhanced">
      {/* 粘性单行指挥顶栏 */}
      <header className="sticky top-0 z-20 border-b border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-header-bg)] backdrop-blur-sm">
        <div className="mx-auto flex min-h-[56px] max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <h1 className="shrink-0 font-[family-name:var(--ds-font-ui)] text-[22px] leading-7 font-semibold tracking-[var(--ds-letter-spacing-heading)] text-[var(--ds-color-heading)]">
              市场态势
            </h1>

            <SituationGlideSelect
              ariaLabel="选择查看时间点或历史案例"
              options={asOfOptions}
              value={selectValue}
              leadingIcon={<Clock className="size-3.5 text-[var(--ds-color-accent)]" />}
              menuWidth={304}
              triggerClassName="w-[228px]"
              onChange={(next) => {
                setPinnedDate(null);
                if (next === LIVE_ASOF_VALUE) setAsOf(new Date().toISOString());
                else setAsOf(next);
              }}
            />

            {coverage ? (
              <Badge
                className="h-6 px-2.5"
                variant={
                  coverage.tier === 'official' ? 'green' : coverage.tier === 'reference' ? 'purple' : 'orange'
                }
              >
                {coverage.tier === 'official'
                  ? '数据完整'
                  : coverage.tier === 'reference'
                    ? '部分缺失'
                    : '数据不足'}
                <span aria-hidden>·</span>
                {coverage.dimsCovered}/{coverage.dimsTotal} 个市场
              </Badge>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <SituationSpecularButton
              variant="secondary"
              className="min-w-[80px]"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              <RefreshCw className={`size-3.5 ${isFetching ? 'animate-spin' : ''}`} />
              刷新
            </SituationSpecularButton>
            <SituationSpecularButton className="min-w-[112px]" onClick={() => setSpace('investigation')}>
              <Activity className="size-3.5" />
              发起研判
            </SituationSpecularButton>
          </div>
        </div>
      </header>

      {/* 开放式纵向画布 */}
      <main className="mx-auto w-full max-w-[1440px] space-y-6 px-4 py-5 sm:px-6">
        {/* 条件缺失数据告警条 */}
        {coverage && coverage.tier !== 'official' ? (
          <Alert variant="warning" className="min-h-[40px] justify-between">
            <div className="flex min-w-0 items-center gap-2.5">
              <Database className="size-4 shrink-0 text-[var(--ds-color-badge-orange)]" />
              <div className="min-w-0">
                <AlertTitle className="inline text-[13px]">{coverage.label}：</AlertTitle>
                <AlertDescription className="inline">
                  缺少 {missing.length > 0 ? missing.map((m) => DIM_LABEL[m] ?? m).join('、') : '部分市场'}
                  数据，未填 0 或插值。
                </AlertDescription>
              </div>
            </div>
            <SituationSpecularButton
              variant="outline"
              size="sm"
              className="h-7 shrink-0"
              onClick={() => setSpace('library')}
            >
              去补充数据
            </SituationSpecularButton>
          </Alert>
        ) : null}

        {/* Zone 1: 核心态势摘要 Bento (2 + 1 + 1 响应式栅格，原版 MagicBento) */}
        <section aria-label="核心态势摘要" className="border-b border-[var(--ds-color-border-subtle)] pb-6">
          <MagicBento
            items={summaryBentoItems}
            columns={4}
            rowHeight={132}
            autoRows={false}
            theme={magicTheme}
            textAutoHide={false}
          />
        </section>

        {/* Zone 2: 主分析开放区 (时序热力 7 列 + 合并后的六维结构与异动 5 列) */}
        <section
          aria-label="时序走势与六维分解"
          className="grid grid-cols-1 gap-6 border-b border-[var(--ds-color-border-subtle)] pb-6 xl:grid-cols-12"
        >
          {/* 左侧: CFSI 时序趋势与维度热力矩阵 */}
          <div className="min-w-0 space-y-3 xl:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[var(--ds-color-heading)]">
                <Activity className="size-4 text-[var(--ds-color-accent)]" />
                压力走势
              </h2>

              <SegmentedControl
                ariaLabel="选择时间范围"
                options={TIME_WINDOW_ITEMS}
                value={timeWindow}
                onValueChange={setTimeWindow}
              />
            </div>

            {isLoading ? (
              <div className="space-y-2">
                <Skeleton className="h-[208px] w-full" />
                <Skeleton className="h-[88px] w-full" />
              </div>
            ) : windowedPoints.length === 0 ? (
              <MagicBento
                columns={1}
                rowHeight={280}
                autoRows
                theme={magicTheme}
                textAutoHide={false}
                items={[
                  {
                    id: 'trend-empty',
                    content: (
                      <div className="flex h-full min-h-[252px] flex-col items-center justify-center gap-2 text-center">
                        <Database className="size-6 text-[var(--ds-color-text-muted)]" />
                        <div className="text-[14px] font-medium text-[var(--ds-color-heading)]">
                          暂无历史走势
                        </div>
                      </div>
                    ),
                  },
                ]}
              />
            ) : (
              <MagicBento
                columns={1}
                rowHeight={280}
                autoRows
                theme={magicTheme}
                textAutoHide={false}
                enableSpotlight={false}
                clickEffect={false}
                items={[
                  {
                    id: 'trend-charts',
                    content: (
                      <div className="space-y-2">
                        <CfsiTrendChart
                          points={windowedPoints}
                          tau={typeof cfsi?.tau === 'number' ? cfsi.tau : null}
                          group="situation-timeline"
                          pinnedDate={pinnedPoint?.date ?? null}
                          onSelectDate={togglePinnedDate}
                        />
                        <DimsHeatmapStrip
                          points={windowedPoints}
                          group="situation-timeline"
                          pinnedDate={pinnedPoint?.date ?? null}
                          onSelectDate={togglePinnedDate}
                        />
                        {pinnedPoint || windowedPoints.length > 1 ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[var(--ds-color-text-muted)]">
                            {pinnedPoint ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <Badge variant="purple" className="h-5 px-2 text-[11px] tabular-nums">
                                  截面 {pinnedPoint.date}
                                </Badge>
                                <span className="tabular-nums text-[var(--ds-color-text-secondary)]">
                                  CFSI{' '}
                                  {typeof pinnedPoint.cfsi === 'number' ? pinnedPoint.cfsi.toFixed(1) : '—'}
                                </span>
                              </div>
                            ) : (
                              <span />
                            )}

                            {windowedPoints.length > 1 ? (
                              <div className="flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  aria-label="上一期"
                                  disabled={pinnedIndex === 0}
                                  onClick={() => stepPinnedDate(-1)}
                                  className="h-6 px-1.5"
                                >
                                  <ChevronLeft className="size-3.5" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="xs"
                                  aria-label="下一期"
                                  disabled={pinnedIndex < 0 || pinnedIndex >= windowedPoints.length - 1}
                                  onClick={() => stepPinnedDate(1)}
                                  className="h-6 px-1.5"
                                >
                                  <ChevronRight className="size-3.5" />
                                </Button>
                                {pinnedPoint ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="xs"
                                    onClick={() => setPinnedDate(null)}
                                    className="h-6 px-2 text-[11px]"
                                  >
                                    <RotateCcw className="size-3" />
                                    最新
                                  </Button>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ),
                  },
                ]}
              />
            )}
          </div>

          {/* 右侧: 合并后的六维压力结构与异动榜 */}
          <div className="min-w-0 space-y-3 xl:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[var(--ds-color-heading)]">
                  <GitBranch className="size-4 text-[var(--ds-color-accent)]" />
                  六大市场
                </h2>
                {pinnedPoint ? (
                  <Badge variant="purple" className="h-5 px-1.5 text-[10px] tabular-nums">
                    {pinnedPoint.date}
                  </Badge>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                {cfsi?.limitations && cfsi.limitations.length > 0 ? (
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="ghost" size="xs" className="h-7 px-2 text-[12px]">
                        <Info className="size-3.5" />
                        口径说明 ({cfsi.limitations.length})
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent
                      align="end"
                      side="bottom"
                      className="situation-theme w-80"
                      data-accessibility="enhanced"
                    >
                      <div className="mb-1.5 text-[12px] font-semibold text-[var(--ds-color-heading)]">
                        口径说明
                      </div>
                      <ul className="space-y-1 text-[12px] leading-relaxed text-[var(--ds-color-text-secondary)]">
                        {cfsi.limitations.map((limit) => (
                          <li key={limit}>· {limit}</li>
                        ))}
                      </ul>
                    </PopoverContent>
                  </Popover>
                ) : null}

                <SegmentedControl
                  ariaLabel="切换展示方式"
                  options={DIM_VIEW_ITEMS}
                  value={dimView}
                  onValueChange={setDimView}
                />
              </div>
            </div>

            {isLoading ? (
              <div className="space-y-2">
                {DIM_ORDER.map((k) => (
                  <Skeleton key={k} className="h-[42px] w-full" />
                ))}
              </div>
            ) : displayRankedDims.length === 0 ? (
              <MagicBento
                columns={1}
                rowHeight={280}
                autoRows
                theme={magicTheme}
                textAutoHide={false}
                items={[
                  {
                    id: 'dims-empty',
                    content: (
                      <div className="flex h-full min-h-[252px] flex-col items-center justify-center gap-2 text-center">
                        <Database className="size-6 text-[var(--ds-color-text-muted)]" />
                        <div className="text-[14px] font-medium text-[var(--ds-color-heading)]">
                          {pinnedPoint
                            ? `${pinnedPoint.date} 暂无可用市场数据`
                            : '当前时间点暂无可用市场数据'}
                        </div>
                        {pinnedPoint ? (
                          <SituationSpecularButton size="sm" onClick={() => setPinnedDate(null)}>
                            恢复查看最新截面
                          </SituationSpecularButton>
                        ) : (
                          <SituationSpecularButton size="sm" onClick={() => setSpace('library')}>
                            前往资料库补充
                          </SituationSpecularButton>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            ) : dimView === 'radar' ? (
              <MagicBento
                columns={1}
                rowHeight={280}
                autoRows
                theme={magicTheme}
                textAutoHide={false}
                enableSpotlight={false}
                clickEffect={false}
                items={[
                  {
                    id: 'dims-radar',
                    content: (
                      <DimsStructureChart
                        values={radarValues}
                        dominantLabel={displayDominant?.label ?? '无'}
                        dominantValue={displayDominant ? displayDominant.value.toFixed(1) : '—'}
                      />
                    ),
                  },
                ]}
              />
            ) : (
              <MagicBento
                columns={1}
                rowHeight={54}
                autoRows
                gap={6}
                radius={12}
                theme={magicTheme}
                textAutoHide={false}
                items={displayOrderedDims.map((dim, idx) => {
                  const indicatorTone =
                    dim.value >= 75
                      ? 'bg-[var(--ds-color-badge-danger)]'
                      : dim.value >= 50
                        ? 'bg-[var(--ds-color-badge-orange)]'
                        : 'bg-[var(--ds-color-accent)]';
                  const sparkStroke =
                    dim.value >= 75
                      ? 'var(--ds-color-badge-danger)'
                      : dim.value >= 50
                        ? 'var(--ds-color-badge-orange)'
                        : 'var(--ds-color-accent)';
                  const isHighlighted = highlightedDimKey === dim.key;
                  return {
                    id: dim.key,
                    content: (
                      <div
                        className={`flex flex-col justify-center gap-1.5 ${
                          isHighlighted
                            ? 'rounded-[6px] bg-[var(--ds-color-accent-subtle)] px-2 py-1 ring-1 ring-[var(--ds-color-accent)]'
                            : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-[12px] leading-4">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-medium text-[var(--ds-color-heading)]">
                              {dim.label}
                            </span>
                            {idx === 0 && !dim.missing ? (
                              <Badge variant="purple" className="h-[18px] px-1.5 text-[10px]">
                                最高
                              </Badge>
                            ) : null}
                            {isHighlighted ? (
                              <Badge variant="default" className="h-[18px] px-1.5 text-[10px]">
                                传导链
                              </Badge>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 items-center gap-2 tabular-nums">
                            <DimSparkline
                              values={dimSeriesMap[dim.key] ?? []}
                              pinnedIndex={pinnedIndex >= 0 ? pinnedIndex : null}
                              strokeColor={sparkStroke}
                              label={dim.label}
                            />
                            {dim.missing ? (
                              <span className="text-[11px] text-[var(--ds-color-badge-orange)]">
                                暂无数据
                              </span>
                            ) : (
                              <>
                                {typeof dim.delta === 'number' && Math.abs(dim.delta) >= 0.05 ? (
                                  <span
                                    className={
                                      dim.delta > 0
                                        ? 'text-[11px] text-[var(--ds-color-badge-orange)]'
                                        : 'text-[11px] text-[var(--ds-color-badge-green)]'
                                    }
                                  >
                                    {dim.delta > 0 ? '+' : '−'}
                                    {Math.abs(dim.delta).toFixed(1)}
                                  </span>
                                ) : (
                                  <span className="text-[11px] text-[var(--ds-color-text-muted)]">持平</span>
                                )}
                                <span className="w-9 text-right font-semibold text-[var(--ds-color-heading)]">
                                  {dim.value.toFixed(1)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <Progress
                          value={dim.missing ? 0 : dim.value}
                          className="h-1.5"
                          indicatorClassName={indicatorTone}
                        />
                      </div>
                    ),
                  };
                })}
              />
            )}
          </div>
        </section>

        {/* Zone 3: 传导归因与研判时间线 (开放 6+6 双栏，自然高度流) */}
        <section aria-label="传导归因与研判记录" className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* 左栏: 跨市场传导与模态归因 */}
          <div className="min-w-0 space-y-3 xl:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold text-[var(--ds-color-heading)]">传导归因</h2>
              {latest ? (
                <Button variant="link" size="xs" className="h-6" onClick={() => openRun(latest.run_id)}>
                  查看详情
                  <ArrowUpRight className="size-3" />
                </Button>
              ) : null}
            </div>

            <MagicBento
              columns={2}
              rowHeight={60}
              autoRows
              gap={12}
              theme={magicTheme}
              textAutoHide={false}
              items={[
                {
                  id: 'transmission',
                  colSpan: 2,
                  content: (
                    <TransmissionChainGraph
                      nodes={transmission}
                      dims={orderedDims}
                      selectedDimKey={highlightedDimKey}
                      onSelectDim={setHighlightedDimKey}
                    />
                  ),
                },
                {
                  id: 'drivers',
                  colSpan: 1,
                  content: (
                    <div className="flex h-full flex-col justify-between gap-2">
                      <div className="text-[12px] font-medium text-[var(--ds-color-text-muted)]">
                        主要影响因素 (Top 4)
                      </div>
                      {drivers.length === 0 ? (
                        <div className="py-4 text-[12px] text-[var(--ds-color-text-muted)]">
                          本次未返回具体影响因素
                        </div>
                      ) : (
                        <ul className="space-y-1.5">
                          {drivers.map((d) => (
                            <li
                              key={`${d.name ?? 'driver'}-${d.contribution ?? 0}`}
                              className="flex h-7 items-center justify-between gap-2 rounded-[6px] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface)] px-2.5 text-[12px]"
                            >
                              <span className="truncate text-[var(--ds-color-text-secondary)]">
                                {d.name ?? '未命名因素'}
                              </span>
                              <span className="shrink-0 font-semibold text-[var(--ds-color-heading)] tabular-nums">
                                {(d.contribution ?? 0).toFixed(3)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ),
                },
                {
                  id: 'modality',
                  colSpan: 1,
                  content: (
                    <div className="flex h-full flex-col justify-between gap-3">
                      <div className="text-[12px] font-medium text-[var(--ds-color-text-muted)]">
                        模态占比
                      </div>

                      <ModalityDonutChart numericContrib={numericContrib} textContrib={textContrib} />

                      <div className="flex h-8 items-center justify-between rounded-[6px] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface)] px-2.5 text-[12px]">
                        <span className="text-[var(--ds-color-text-muted)]">数值核对</span>
                        {latest ? (
                          <Badge
                            variant={latest.quantitative_verified ? 'green' : 'orange'}
                            className="h-5 px-1.5 text-[11px]"
                          >
                            <CheckCircle2 className="size-3" />
                            {latest.quantitative_verified ? '已通过' : '未通过'}
                          </Badge>
                        ) : (
                          <span className="text-[var(--ds-color-text-muted)]">—</span>
                        )}
                      </div>
                    </div>
                  ),
                },
              ]}
            />
          </div>

          {/* 右栏: 研判时间线 */}
          <div className="min-w-0 space-y-3 xl:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[var(--ds-color-heading)]">
                <ShieldAlert className="size-4 text-[var(--ds-color-accent)]" />
                历史研判记录
              </h2>
              <Badge variant="default" className="h-5 px-2 text-[11px]">
                {investigations.length} 条
              </Badge>
            </div>

            {pendingTriage && latest ? (
              <div className="flex min-h-[38px] items-center justify-between gap-2 rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-badge-orange-border)] bg-[var(--ds-color-badge-orange-bg)] px-3 py-1.5">
                <span className="flex min-w-0 items-center gap-1.5 truncate text-[12px] font-medium text-[var(--ds-color-badge-orange)]">
                  <AlertTriangle className="size-3.5 shrink-0" />
                  <span className="truncate">最近一次研判需要人工复核</span>
                </span>
                <Button
                  size="xs"
                  variant="secondary"
                  className="h-6 shrink-0 px-2"
                  onClick={() => openRun(latest.run_id)}
                >
                  去复核
                </Button>
              </div>
            ) : null}

            {investigations.length === 0 ? (
              <MagicBento
                columns={1}
                rowHeight={249}
                autoRows
                theme={magicTheme}
                textAutoHide={false}
                items={[
                  {
                    id: 'runs-empty',
                    content: (
                      <div className="flex h-full min-h-[221px] flex-col items-center justify-center gap-2 text-center">
                        <Clock className="size-5 text-[var(--ds-color-text-muted)]" />
                        <div className="text-[13px] font-medium text-[var(--ds-color-heading)]">
                          暂无研判记录
                        </div>
                        <SituationSpecularButton size="sm" onClick={() => setSpace('investigation')}>
                          发起首次研判
                        </SituationSpecularButton>
                      </div>
                    ),
                  },
                ]}
              />
            ) : (
              <div className="space-y-2">
                <MagicBento
                  columns={1}
                  rowHeight={56}
                  autoRows
                  gap={6}
                  radius={12}
                  theme={magicTheme}
                  textAutoHide={false}
                  items={recentRuns.map((run) => {
                    const meta = getRiskMeta(run.risk_level);
                    return {
                      id: run.run_id,
                      title: run.headline,
                      onClick: () => openRun(run.run_id),
                      content: (
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-medium text-[var(--ds-color-text-muted)] tabular-nums">
                              {run.as_of.slice(0, 10)}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] text-[var(--ds-color-text-muted)]">
                                {MODE_LABEL[run.mode] ?? run.mode} · {fmtAgo(run.created_at)}
                              </span>
                              <Badge variant={meta.badgeVariant} className="h-[18px] px-1.5 text-[10px]">
                                {meta.short}
                              </Badge>
                            </div>
                          </div>
                          <div className="truncate text-[13px] font-medium text-[var(--ds-color-heading)]">
                            {run.headline}
                          </div>
                        </div>
                      ),
                    };
                  })}
                />

                {olderRuns.length > 0 ? (
                  <details className="rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] px-3 py-2">
                    <summary className="cursor-pointer select-none text-[12px] font-medium text-[var(--ds-color-accent)] hover:underline">
                      查看更早的 {olderRuns.length} 条记录
                    </summary>
                    <ol className="mt-2 space-y-1.5">
                      {olderRuns.map((run) => (
                        <TimelineItem key={run.run_id} run={run} compact onOpen={openRun} />
                      ))}
                    </ol>
                  </details>
                ) : null}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};
