import type React from 'react';
import { useMemo } from 'react';
import { type ChartOption, EChartBox } from '../../components/EChartBox';
import { useUiStore } from '../../store/ui';
import { DIM_LABEL, DIM_ORDER, DIM_SHORT_LABEL, type HistoryPoint, toScore } from './situationUtils';

export const CfsiTrendChart: React.FC<{
  points: HistoryPoint[];
  tau: number | null;
}> = ({ points, tau }) => {
  const isDark = useUiStore((s) => s.theme === 'dark');

  const option = useMemo<ChartOption>(() => {
    const dates = points.map((p) => p.date);
    const values = points.map((p) => (typeof p.cfsi === 'number' ? Number(p.cfsi.toFixed(1)) : null));
    const accent = isDark ? '#58a6ff' : '#0969da';
    const danger = isDark ? '#f85149' : '#cf222e';
    const axisLineColor = isDark ? '#1f1f1f' : '#d8dee4';
    const axisLabelColor = isDark ? '#8f8f8f' : '#59636e';

    return {
      backgroundColor: 'transparent',
      grid: { top: 14, right: 14, bottom: 22, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: isDark ? '#111111' : '#1f2328',
        borderColor: isDark ? '#2e2e2e' : '#30363d',
        textStyle: { color: '#fafafa', fontSize: 12 },
      },
      xAxis: {
        type: 'category',
        data: dates,
        boundaryGap: false,
        axisLine: { lineStyle: { color: axisLineColor } },
        axisTick: { show: false },
        axisLabel: { color: axisLabelColor, fontSize: 11, hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 100,
        splitNumber: 4,
        axisLabel: { color: axisLabelColor, fontSize: 11 },
        splitLine: { lineStyle: { color: axisLineColor, type: 'dashed' } },
      },
      series: [
        {
          name: 'CFSI 压力指数',
          type: 'line',
          data: values,
          smooth: 0.25,
          showSymbol: points.length <= 16,
          symbolSize: 5,
          connectNulls: false,
          lineStyle: { width: 2, color: accent },
          itemStyle: { color: accent },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: isDark ? 'rgba(88, 166, 255, 0.22)' : 'rgba(9, 105, 218, 0.14)' },
                { offset: 1, color: isDark ? 'rgba(88, 166, 255, 0.02)' : 'rgba(9, 105, 218, 0.01)' },
              ],
            },
          },
          markLine:
            typeof tau === 'number'
              ? {
                  symbol: 'none',
                  silent: true,
                  lineStyle: { color: danger, type: 'dashed', width: 1.2 },
                  label: {
                    formatter: `警戒线 ${tau.toFixed(1)}`,
                    position: 'insideEndTop',
                    color: danger,
                    fontSize: 11,
                  },
                  data: [{ yAxis: tau }],
                }
              : undefined,
        },
      ],
    };
  }, [points, tau, isDark]);

  return (
    <EChartBox
      label={`CFSI 压力走势图，共 ${points.length} 个时间点`}
      className="h-[208px] w-full"
      option={option}
    />
  );
};

export const DimsHeatmapStrip: React.FC<{ points: HistoryPoint[] }> = ({ points }) => {
  const isDark = useUiStore((s) => s.theme === 'dark');

  const option = useMemo<ChartOption>(() => {
    const dates = points.map((p) => p.date);
    const data: Array<[number, number, number]> = [];
    const reversedDims = [...DIM_ORDER].reverse();

    points.forEach((pt, xIdx) => {
      reversedDims.forEach((dimKey, yIdx) => {
        const raw = pt.dims[dimKey];
        if (typeof raw === 'number' && Number.isFinite(raw)) {
          data.push([xIdx, yIdx, Number(toScore(raw).toFixed(1))]);
        }
      });
    });

    return {
      backgroundColor: 'transparent',
      grid: { top: 2, right: 8, bottom: 2, left: 52 },
      tooltip: {
        position: 'top',
        backgroundColor: isDark ? '#111111' : '#1f2328',
        borderColor: isDark ? '#2e2e2e' : '#30363d',
        textStyle: { color: '#fafafa', fontSize: 12 },
        formatter: (params: unknown) => {
          const item = params as { value?: [number, number, number] };
          const val = item.value;
          if (!val) return '';
          const date = dates[val[0]] ?? '';
          const dimKey = reversedDims[val[1]] ?? '';
          return `${date}<br/>${DIM_LABEL[dimKey] ?? dimKey}: ${val[2].toFixed(1)}`;
        },
      },
      xAxis: {
        type: 'category',
        data: dates,
        show: false,
      },
      yAxis: {
        type: 'category',
        data: reversedDims.map((k) => DIM_SHORT_LABEL[k] ?? k),
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { color: isDark ? '#8f8f8f' : '#59636e', fontSize: 11, margin: 8 },
      },
      visualMap: {
        show: false,
        min: 0,
        max: 100,
        inRange: {
          color: isDark
            ? ['#111111', '#0c2d6b', '#1f6feb', '#58a6ff', '#f85149']
            : ['#eff2f5', '#b6e3ff', '#54aeff', '#0969da', '#cf222e'],
        },
      },
      series: [
        {
          name: '各市场压力',
          type: 'heatmap',
          data,
          itemStyle: {
            borderColor: isDark ? '#000000' : '#ffffff',
            borderWidth: 1,
            borderRadius: 2,
          },
        },
      ],
    };
  }, [points, isDark]);

  return (
    <EChartBox
      label={`各市场压力热力图，展示 ${points.length} 期的强弱变化`}
      className="h-[84px] w-full"
      option={option}
    />
  );
};

export const DimsStructureChart: React.FC<{
  values: number[];
  dominantLabel: string;
  dominantValue: string;
}> = ({ values, dominantLabel, dominantValue }) => {
  const isDark = useUiStore((s) => s.theme === 'dark');

  const option = useMemo<ChartOption>(() => {
    const accent = isDark ? '#58a6ff' : '#0969da';
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: isDark ? '#111111' : '#1f2328',
        borderColor: isDark ? '#2e2e2e' : '#30363d',
        textStyle: { color: '#fafafa', fontSize: 12 },
      },
      radar: {
        center: ['50%', '52%'],
        radius: '66%',
        indicator: DIM_ORDER.map((key) => ({
          name: DIM_LABEL[key] ?? key,
          max: 100,
        })),
        axisName: { color: isDark ? '#a1a1a1' : '#424a53', fontSize: 12 },
        axisLine: { lineStyle: { color: isDark ? '#2e2e2e' : '#d1d9e0' } },
        splitLine: { lineStyle: { color: isDark ? '#1f1f1f' : '#d8dee4' } },
        splitArea: {
          areaStyle: {
            color: isDark
              ? ['rgba(17,17,17,0.72)', 'rgba(0,0,0,0.88)']
              : ['rgba(246,248,250,0.65)', 'rgba(255,255,255,0.85)'],
          },
        },
      },
      series: [
        {
          type: 'radar',
          symbolSize: 5,
          data: [
            {
              value: values,
              name: '当前压力',
              lineStyle: { width: 2, color: accent },
              itemStyle: { color: accent },
              areaStyle: { color: isDark ? 'rgba(88, 166, 255, 0.2)' : 'rgba(9, 105, 218, 0.14)' },
            },
          ],
        },
      ],
    };
  }, [values, isDark]);

  return (
    <EChartBox
      label={`六大市场压力雷达图，压力最大的是${dominantLabel}，数值为 ${dominantValue}`}
      className="h-[272px] w-full"
      option={option}
    />
  );
};
