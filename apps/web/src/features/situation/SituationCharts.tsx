import type React from 'react';
import { useMemo } from 'react';
import { type ChartOption, EChartBox } from '../../components/EChartBox';
import { DIM_LABEL, DIM_ORDER, DIM_SHORT_LABEL, type HistoryPoint, toScore } from './situationUtils';

export const CfsiTrendChart: React.FC<{
  points: HistoryPoint[];
  tau: number | null;
}> = ({ points, tau }) => {
  const option = useMemo<ChartOption>(() => {
    const dates = points.map((p) => p.date);
    const values = points.map((p) => (typeof p.cfsi === 'number' ? Number(p.cfsi.toFixed(1)) : null));

    return {
      backgroundColor: 'transparent',
      grid: { top: 14, right: 14, bottom: 22, left: 36 },
      tooltip: {
        trigger: 'axis',
        backgroundColor: '#1f2328',
        borderColor: '#30363d',
        textStyle: { color: '#ffffff', fontSize: 12 },
      },
      xAxis: {
        type: 'category',
        data: dates,
        boundaryGap: false,
        axisLine: { lineStyle: { color: '#d8dee4' } },
        axisTick: { show: false },
        axisLabel: { color: '#59636e', fontSize: 11, hideOverlap: true },
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 100,
        splitNumber: 4,
        axisLabel: { color: '#59636e', fontSize: 11 },
        splitLine: { lineStyle: { color: '#d8dee4', type: 'dashed' } },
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
          lineStyle: { width: 2, color: '#0969da' },
          itemStyle: { color: '#0969da' },
          areaStyle: {
            color: {
              type: 'linear',
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: 'rgba(9, 105, 218, 0.14)' },
                { offset: 1, color: 'rgba(9, 105, 218, 0.01)' },
              ],
            },
          },
          markLine:
            typeof tau === 'number'
              ? {
                  symbol: 'none',
                  silent: true,
                  lineStyle: { color: '#cf222e', type: 'dashed', width: 1.2 },
                  label: {
                    formatter: `警戒线 ${tau.toFixed(1)}`,
                    position: 'insideEndTop',
                    color: '#cf222e',
                    fontSize: 11,
                  },
                  data: [{ yAxis: tau }],
                }
              : undefined,
        },
      ],
    };
  }, [points, tau]);

  return (
    <EChartBox
      label={`CFSI 压力走势图，共 ${points.length} 个时间点`}
      className="h-[208px] w-full"
      option={option}
    />
  );
};

export const DimsHeatmapStrip: React.FC<{ points: HistoryPoint[] }> = ({ points }) => {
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
        backgroundColor: '#1f2328',
        borderColor: '#30363d',
        textStyle: { color: '#ffffff', fontSize: 12 },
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
        axisLabel: { color: '#59636e', fontSize: 11, margin: 8 },
      },
      visualMap: {
        show: false,
        min: 0,
        max: 100,
        inRange: {
          color: ['#eff2f5', '#b6e3ff', '#54aeff', '#0969da', '#cf222e'],
        },
      },
      series: [
        {
          name: '各市场压力',
          type: 'heatmap',
          data,
          itemStyle: {
            borderColor: '#ffffff',
            borderWidth: 1,
            borderRadius: 2,
          },
        },
      ],
    };
  }, [points]);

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
  const option = useMemo<ChartOption>(() => {
    return {
      backgroundColor: 'transparent',
      tooltip: {
        trigger: 'item',
        backgroundColor: '#1f2328',
        textStyle: { color: '#ffffff', fontSize: 12 },
      },
      radar: {
        center: ['50%', '52%'],
        radius: '66%',
        indicator: DIM_ORDER.map((key) => ({
          name: DIM_LABEL[key] ?? key,
          max: 100,
        })),
        axisName: { color: '#424a53', fontSize: 12 },
        axisLine: { lineStyle: { color: '#d1d9e0' } },
        splitLine: { lineStyle: { color: '#d8dee4' } },
        splitArea: { areaStyle: { color: ['rgba(246,248,250,0.65)', 'rgba(255,255,255,0.85)'] } },
      },
      series: [
        {
          type: 'radar',
          symbolSize: 5,
          data: [
            {
              value: values,
              name: '当前压力',
              lineStyle: { width: 2, color: '#0969da' },
              itemStyle: { color: '#0969da' },
              areaStyle: { color: 'rgba(9, 105, 218, 0.14)' },
            },
          ],
        },
      ],
    };
  }, [values]);

  return (
    <EChartBox
      label={`六大市场压力雷达图，压力最大的是${dominantLabel}，数值为 ${dominantValue}`}
      className="h-[272px] w-full"
      option={option}
    />
  );
};
