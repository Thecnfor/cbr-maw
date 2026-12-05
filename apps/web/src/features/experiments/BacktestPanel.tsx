import { useQuery } from '@tanstack/react-query';
import { History, Play } from 'lucide-react';
import type React from 'react';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import { Badge } from '../../components/ui/badge';
import { Skeleton } from '../../components/ui/skeleton';
import { getRiskMeta } from '../investigation/investigationUtils';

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

export const BacktestPanel: React.FC = () => {
  const { data, isLoading, refetch, isFetching } = useQuery<BacktestResponse>({
    queryKey: ['backtest'],
    queryFn: async () => (await fetch('/api/backtest')).json(),
    enabled: false,
  });

  return (
    <div className="space-y-6">
      {/* 开放式回测控制与汇总区 */}
      <section
        aria-label="历史危机回测控制与摘要"
        className="space-y-4 border-b border-[var(--ds-color-border-subtle)] pb-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-[family-name:var(--ds-font-ui)] text-[16px] font-semibold text-[var(--ds-color-heading)]">
              <History className="size-4 text-[var(--ds-color-accent)]" />
              历史危机回测
            </h2>
            <p className="mt-1 max-w-[68ch] text-[13px] leading-[20px] text-[var(--ds-color-text-muted)]">
              抽取 5 场历史市场危机，用危机当天的真实数据做风险评估，并验证随后 5 / 10 / 20
              个交易日是否真的出现高风险；全程不消耗模型额度，可随时重跑。
            </p>
          </div>
          <SituationSpecularButton
            className="h-[34px] min-w-[116px] shrink-0"
            disabled={isFetching}
            onClick={() => void refetch()}
          >
            <Play className="size-3.5" />
            {isFetching ? '计算中…' : data ? '重新回测' : '开始回测'}
          </SituationSpecularButton>
        </div>

        {data?.summary ? (
          <dl className="grid grid-cols-1 divide-y divide-[var(--ds-color-border-subtle)] border-t border-[var(--ds-color-border-subtle)] pt-4 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="pb-3 sm:pr-6 sm:pb-0">
              <dt className="text-[12px] text-[var(--ds-color-text-muted)]">有效样本</dt>
              <dd className="mt-0.5 font-[family-name:var(--ds-font-display)] text-[24px] leading-8 font-bold text-[var(--ds-color-heading)] tabular-nums">
                {data.summary.available}/{data.summary.total}
              </dd>
            </div>
            <div className="py-3 sm:px-6 sm:py-0">
              <dt className="text-[12px] text-[var(--ds-color-text-muted)]">发出高风险预警</dt>
              <dd className="mt-0.5 font-[family-name:var(--ds-font-display)] text-[24px] leading-8 font-bold text-[var(--ds-color-heading)] tabular-nums">
                {data.summary.predicted_high}
              </dd>
            </div>
            <div className="pt-3 sm:pt-0 sm:pl-6">
              <dt className="text-[12px] text-[var(--ds-color-text-muted)]">预警命中率</dt>
              <dd className="mt-0.5 font-[family-name:var(--ds-font-display)] text-[24px] leading-8 font-bold text-[var(--ds-color-accent)] tabular-nums">
                {data.summary.hit_rate === null ? '—' : `${(data.summary.hit_rate * 100).toFixed(0)}%`}
              </dd>
            </div>
          </dl>
        ) : null}
      </section>

      {/* 危机档案演进双列网格 (无双层冗余空卡) */}
      {isLoading || isFetching ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {['s1', 's2', 's3', 's4'].map((k) => (
            <Skeleton key={k} className="h-[136px] w-full" />
          ))}
        </div>
      ) : !data ? (
        <div className="flex min-h-[44px] items-center gap-2.5 rounded-[var(--ds-radius-panel)] border border-dashed border-[var(--ds-color-border-control)] bg-[var(--ds-color-canvas)] px-3.5 py-2 text-[12px] text-[var(--ds-color-text-muted)]">
          <History className="size-4 shrink-0 text-[var(--ds-color-accent)]" />
          <span>点击右上方「开始回测」，即可查看模型在历史危机当天及随后 5 / 10 / 20 天的预警表现。</span>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {data.cases.map((c) => {
              const meta = getRiskMeta(c.baseline?.level);
              const isHighWarn = c.baseline && ['high', 'critical'].includes(c.baseline.level);
              return (
                <article
                  key={c.campaign_id}
                  className="flex flex-col justify-between gap-3 rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)] p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="truncate text-[15px] font-semibold text-[var(--ds-color-heading)]">
                        {c.title}
                      </h3>
                      <div className="mt-0.5 font-mono text-[12px] text-[var(--ds-color-text-muted)] tabular-nums">
                        {c.as_of.slice(0, 10)}
                        {c.baseline ? ` · CFSI ${c.baseline.cfsi.toFixed(1)}` : ''}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {!c.available ? (
                        <Badge variant="secondary" className="h-6 px-2.5">
                          数据不足
                        </Badge>
                      ) : (
                        <>
                          <Badge variant={meta.badgeVariant} className="h-6 px-2.5">
                            当天 {meta.short}
                          </Badge>
                          <span
                            role="status"
                            aria-label={c.hit ? '预警命中' : isHighWarn ? '未出现高风险' : '当天未预警'}
                            title={c.hit ? '预警命中' : isHighWarn ? '未出现高风险' : '当天未预警'}
                            className={`size-3 rounded-full ${
                              c.hit
                                ? 'bg-[var(--ds-color-badge-green)] ring-4 ring-[var(--ds-color-badge-green-bg)]'
                                : isHighWarn
                                  ? 'bg-[var(--ds-color-badge-orange)] ring-4 ring-[var(--ds-color-badge-orange-bg)]'
                                  : 'bg-[var(--ds-color-border-control)]'
                            }`}
                          />
                        </>
                      )}
                    </div>
                  </div>

                  {/* +5 / +10 / +20 日演进细线三槽条 */}
                  {c.horizons ? (
                    <dl className="grid grid-cols-3 divide-x divide-[var(--ds-color-border-subtle)] rounded-[var(--ds-radius-button)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-surface)]">
                      {c.horizons.map((h) => {
                        const hMeta = getRiskMeta(h.level);
                        return (
                          <div key={h.h} className="px-3 py-2">
                            <dt className="flex items-center justify-between text-[11px] text-[var(--ds-color-text-muted)]">
                              <span className="font-mono">+{h.h}天</span>
                              {h.reachedHigh ? (
                                <span className="font-medium text-[var(--ds-color-badge-green)]">已兑现</span>
                              ) : h.reachedHigh === false ? (
                                <span>未触发</span>
                              ) : null}
                            </dt>
                            <dd className="mt-0.5 text-[12px] font-semibold text-[var(--ds-color-heading)]">
                              {h.level ? hMeta.short : '—'}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  ) : null}
                </article>
              );
            })}
          </div>

          {data.summary?.note ? (
            <p className="border-t border-[var(--ds-color-border-subtle)] pt-3 text-[12px] leading-[18px] text-[var(--ds-color-text-muted)]">
              {data.summary.note}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
};
