import {
  Badge,
  Button,
  EmptyState,
  Metric,
  riskMeta,
  Skeleton,
  StatusDot,
  Surface,
} from '@cbr-maw/design-system';
import { useQuery } from '@tanstack/react-query';
import { History } from 'lucide-react';
import type React from 'react';

interface BacktestCase {
  campaign_id: string;
  title: string;
  as_of: string;
  available: boolean;
  baseline?: { level: string; cfsi: number };
  horizons?: Array<{ h: number; dayOffset: number; level: string | null; reachedHigh: boolean | null }>;
  hit?: boolean;
}

interface BacktestResponse {
  cases: BacktestCase[];
  summary: {
    total: number;
    available: number;
    predicted_high: number;
    hits: number;
    hit_rate: number | null;
    note: string;
  };
  error?: string;
}

/**
 * 历史回测：只用确定性 CFSI 定级，不调用 LLM。
 * 回答的是「这套压力指数在已知危机上是否提前给出高等级」，
 * 与在线命中台账互补（一个是历史复核，一个是前瞻累积）。
 */
export const BacktestPanel: React.FC = () => {
  const { data, isLoading, refetch, isFetching } = useQuery<BacktestResponse>({
    queryKey: ['backtest'],
    queryFn: async () => (await fetch('/api/backtest')).json(),
    enabled: false,
  });

  return (
    <div className="space-y-3">
      <Surface>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-dense font-semibold text-[var(--text-primary)]">
              <History className="size-3.5" strokeWidth={1.6} />
              历史危机回测
            </div>
            <p className="mt-1 max-w-[62ch] text-dense leading-relaxed text-pretty text-[var(--text-tertiary)]">
              计算 5 场历史危机的压力指数，核对后续 5 / 10 / 20 日变化。
            </p>
          </div>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void refetch()}
            loading={isFetching}
            className="shrink-0"
          >
            {isFetching ? '计算中…' : data ? '重新回测' : '开始回测'}
          </Button>
        </div>

        {data?.summary ? (
          <div className="mt-3 grid grid-cols-3 gap-2">
            <Metric label="样本" value={`${data.summary.available}/${data.summary.total}`} />
            <Metric label="判定高压力" value={data.summary.predicted_high} />
            <Metric
              label="命中率"
              value={data.summary.hit_rate === null ? '—' : `${(data.summary.hit_rate * 100).toFixed(0)}%`}
            />
          </div>
        ) : null}
      </Surface>

      {isLoading || isFetching ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : !data ? (
        <EmptyState
          icon={<History className="size-6" strokeWidth={1.5} />}
          title="尚未运行回测"
          description="点击「开始回测」，系统会对每份历史危机档案计算压力定级与后续实际演化。"
          action={
            <Button size="sm" variant="primary" onClick={() => void refetch()}>
              开始回测
            </Button>
          }
        />
      ) : (
        <div className="space-y-2">
          {data.cases.map((c) => {
            const meta = riskMeta(c.baseline?.level);
            return (
              <Surface key={c.campaign_id} padding="sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-dense font-medium text-[var(--text-primary)]">
                      {c.title}
                    </div>
                    <div className="meta mt-0.5">
                      {c.as_of.slice(0, 10)}
                      {c.baseline ? ` · CFSI ${c.baseline.cfsi.toFixed(1)}` : ''}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {!c.available ? (
                      <Badge tone="neutral">数据不足</Badge>
                    ) : (
                      <>
                        <Badge tone={meta.tone} pill={false}>
                          当日 {meta.short}
                        </Badge>
                        {c.hit ? (
                          <StatusDot tone="ok" label="命中" />
                        ) : c.baseline && ['high', 'critical'].includes(c.baseline.level) ? (
                          <StatusDot tone="danger" label="未兑现" />
                        ) : (
                          <StatusDot tone="neutral" label="未预警" />
                        )}
                      </>
                    )}
                  </div>
                </div>
                {c.horizons ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {c.horizons.map((h) => (
                      <span
                        key={h.h}
                        className="rounded bg-[var(--surface-inset)] px-1.5 py-0.5 font-mono-code text-meta tabular-nums text-[var(--text-secondary)]"
                      >
                        +{h.h}日 {h.level ? riskMeta(h.level).short : '—'}
                      </span>
                    ))}
                  </div>
                ) : null}
              </Surface>
            );
          })}
          {data.summary?.note ? (
            <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-3 py-2 text-meta leading-relaxed text-pretty text-[var(--text-tertiary)]">
              {data.summary.note}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
};
