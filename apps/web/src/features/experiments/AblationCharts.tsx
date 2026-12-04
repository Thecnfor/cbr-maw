import { BarChart3, FlaskConical } from 'lucide-react';
import type React from 'react';
import { useMemo, useState } from 'react';
import { type ChartOption, EChartBox } from '../../components/EChartBox';
import { Badge } from '../../components/ui/badge';
import { Progress } from '../../components/ui/progress';
import { Tabs, TabsList, TabsTrigger } from '../../components/ui/tabs';
import { useUiStore } from '../../store/ui';

export interface ArmRow {
  arm: string;
  l_action: number;
  governance_penalty: number;
  coordination_cost: number;
  legacy_signal_loss: number;
  draft_rejection_rate: number;
  evidence_gated_completion: number;
  samples: number;
  p_value: number | null;
  runs_ok: number;
  runs_failed: number;
}

export const ARM_LABEL: Record<string, string> = {
  single: '单视角基准',
  independent: '三方独立对照',
  collaborative: '三方协同方案',
};

export const AblationCharts: React.FC<{
  rows: ArmRow[];
  running: boolean;
}> = ({ rows, running }) => {
  const [seriesMode, setSeriesMode] = useState<'all' | 'action'>('all');
  const isDark = useUiStore((s) => s.theme === 'dark');

  const chartOption = useMemo<ChartOption>(() => {
    const categories = rows.map((r) => ARM_LABEL[r.arm] ?? r.arm);
    const blue = isDark ? '#58a6ff' : '#0969da';
    const purple = isDark ? '#a371f7' : '#8250df';
    const red = isDark ? '#f85149' : '#cf222e';
    const mutedBar = isDark ? '#8f8f8f' : '#656d76';
    const mutedAll = isDark ? '#6e6e6e' : '#8c959f';
    const axisLineColor = isDark ? '#1f1f1f' : '#d8dee4';
    const axisLabelColor = isDark ? '#8f8f8f' : '#59636e';

    const seriesList =
      seriesMode === 'action'
        ? [
            {
              name: '行动损失',
              type: 'bar',
              barWidth: 20,
              data: rows.map((r) => r.l_action),
              itemStyle: { color: blue, borderRadius: [6, 6, 0, 0] },
            },
            {
              name: '传统方案损失',
              type: 'bar',
              barWidth: 20,
              data: rows.map((r) => r.legacy_signal_loss),
              itemStyle: { color: mutedBar, borderRadius: [6, 6, 0, 0] },
            },
          ]
        : [
            {
              name: '行动损失',
              type: 'bar',
              barWidth: 16,
              data: rows.map((r) => r.l_action),
              itemStyle: { color: blue, borderRadius: [4, 4, 0, 0] },
            },
            {
              name: '合规惩罚',
              type: 'bar',
              barWidth: 16,
              data: rows.map((r) => r.governance_penalty),
              itemStyle: { color: purple, borderRadius: [4, 4, 0, 0] },
            },
            {
              name: '协同成本',
              type: 'bar',
              barWidth: 16,
              data: rows.map((r) => r.coordination_cost),
              itemStyle: { color: red, borderRadius: [4, 4, 0, 0] },
            },
            {
              name: '传统方案损失',
              type: 'bar',
              barWidth: 16,
              data: rows.map((r) => r.legacy_signal_loss),
              itemStyle: { color: mutedAll, borderRadius: [4, 4, 0, 0] },
            },
          ];

    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: isDark ? '#111111' : '#1f2328',
        borderColor: isDark ? '#2e2e2e' : '#30363d',
        textStyle: { color: '#fafafa', fontSize: 12 },
      },
      legend: {
        bottom: 0,
        textStyle: { color: axisLabelColor, fontSize: 11 },
        itemWidth: 10,
        itemHeight: 10,
      },
      grid: { top: 14, right: 16, bottom: 34, left: 42 },
      xAxis: {
        type: 'category',
        data: categories,
        axisLine: { lineStyle: { color: axisLineColor } },
        axisTick: { show: false },
        axisLabel: { color: isDark ? '#a1a1a1' : '#424a53', fontSize: 12 },
      },
      yAxis: {
        type: 'value',
        splitNumber: 4,
        axisLabel: { color: axisLabelColor, fontSize: 11 },
        splitLine: { lineStyle: { color: axisLineColor, type: 'dashed' } },
      },
      series: seriesList,
    };
  }, [rows, seriesMode, isDark]);

  if (rows.length === 0) {
    return (
      <div className="flex min-h-[44px] items-center gap-2.5 rounded-[var(--ds-radius-panel)] border border-dashed border-[var(--ds-color-border-control)] bg-[var(--ds-color-canvas)] px-3.5 py-2 text-[12px] text-[var(--ds-color-text-muted)]">
        <FlaskConical className="size-4 shrink-0 text-[var(--ds-color-accent)]" />
        <span>
          {running
            ? '正在跑三组对比实验，完成后这里会展示损失分布和证据达标率…'
            : '还没有实验结果，点击右上角「开始对照实验」即可对比三种方案的表现。'}
        </span>
      </div>
    );
  }

  const bestLossArm = [...rows].sort((a, b) => a.l_action - b.l_action)[0];
  const bestGateArm = [...rows].sort((a, b) => b.evidence_gated_completion - a.evidence_gated_completion)[0];
  const validP = rows
    .filter((r) => typeof r.p_value === 'number')
    .sort((a, b) => (a.p_value ?? 1) - (b.p_value ?? 1));
  const bestPArm = validP[0];

  return (
    <section
      aria-label="消融核心可视化对比"
      className="grid grid-cols-1 gap-6 border-b border-[var(--ds-color-border-subtle)] pb-6 xl:grid-cols-12"
    >
      {/* 左翼 (8 cols): 多臂损失对照分组柱状图 */}
      <div className="min-w-0 space-y-3 xl:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-[var(--ds-color-heading)]">
            <BarChart3 className="size-4 text-[var(--ds-color-accent)]" />
            各方案损失对比
          </h2>

          <Tabs
            value={seriesMode}
            onValueChange={(v) => setSeriesMode(v as 'all' | 'action')}
            className="w-[156px]"
          >
            <TabsList aria-label="切换展示指标" className="h-7 w-full">
              <TabsTrigger value="all" className="h-6 px-2 text-[11px]">
                全部指标
              </TabsTrigger>
              <TabsTrigger value="action" className="h-6 px-2 text-[11px]">
                核心对比
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <EChartBox
          label={`各方案损失对比柱状图，涵盖 ${rows.length} 个方案`}
          className="h-[260px] w-full"
          option={chartOption}
        />
      </div>

      {/* 右翼 (4 cols): 最优臂摘要与门槛完成率对比 */}
      <div className="min-w-0 space-y-3 xl:col-span-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-[var(--ds-color-heading)]">达标率与显著性</h2>
          <Badge variant="default" className="h-5 px-2 text-[11px]">
            {rows.length} 组
          </Badge>
        </div>

        <dl className="divide-y divide-[var(--ds-color-border-subtle)] rounded-[var(--ds-radius-panel)] border border-[var(--ds-color-border-subtle)] bg-[var(--ds-color-canvas)]">
          <div className="flex items-center justify-between px-3 py-2">
            <dt className="text-[12px] text-[var(--ds-color-text-muted)]">最低行动损失</dt>
            <dd className="text-right">
              <span className="mr-2 text-[12px] font-medium text-[var(--ds-color-heading)]">
                {ARM_LABEL[bestLossArm?.arm ?? ''] ?? bestLossArm?.arm ?? '—'}
              </span>
              <span className="font-mono text-[13px] font-bold text-[var(--ds-color-accent)] tabular-nums">
                {bestLossArm ? bestLossArm.l_action.toFixed(3) : '—'}
              </span>
            </dd>
          </div>

          <div className="flex items-center justify-between px-3 py-2">
            <dt className="text-[12px] text-[var(--ds-color-text-muted)]">最高有据完成率</dt>
            <dd className="text-right">
              <span className="mr-2 text-[12px] font-medium text-[var(--ds-color-heading)]">
                {ARM_LABEL[bestGateArm?.arm ?? ''] ?? bestGateArm?.arm ?? '—'}
              </span>
              <span className="font-mono text-[13px] font-bold text-[var(--ds-color-badge-green)] tabular-nums">
                {bestGateArm ? `${(bestGateArm.evidence_gated_completion * 100).toFixed(0)}%` : '—'}
              </span>
            </dd>
          </div>

          <div className="flex items-center justify-between px-3 py-2">
            <dt className="text-[12px] text-[var(--ds-color-text-muted)]">最显著 p 值</dt>
            <dd className="font-mono text-[13px] font-bold text-[var(--ds-color-heading)] tabular-nums">
              {bestPArm?.p_value !== null && bestPArm?.p_value !== undefined
                ? `${ARM_LABEL[bestPArm.arm] ?? bestPArm.arm} · ${bestPArm.p_value.toFixed(4)}`
                : '暂无检验值'}
            </dd>
          </div>
        </dl>

        <div className="space-y-2 pt-1">
          {rows.map((r) => (
            <div key={r.arm} className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-[var(--ds-color-text-secondary)]">
                  {ARM_LABEL[r.arm] ?? r.arm}
                </span>
                <span className="font-mono text-[var(--ds-color-heading)] tabular-nums">
                  有据完成 {(r.evidence_gated_completion * 100).toFixed(0)}% · 打回{' '}
                  {(r.draft_rejection_rate * 100).toFixed(0)}%
                </span>
              </div>
              <Progress value={r.evidence_gated_completion * 100} className="h-1.5" />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
