import type React from 'react';
import { useMemo } from 'react';
import { type ChartOption, EChartBox } from '../../components/EChartBox';
import { useUiStore } from '../../store/ui';
import { DIM_LABEL, DIM_ORDER, DIM_SHORT_LABEL, type HistoryPoint, toScore } from './situationUtils';

export const CfsiTrendChart: React.FC<{
  points: HistoryPoint[];
  tau: number | null;
  group?: string;
  pinnedDate?: string | null;
  onSelectDate?: (date: string) => void;
}> = ({ points, tau, group, pinnedDate, onSelectDate }) => {
  const isDark = useUiStore((s) => s.theme === 'dark');

  const option = useMemo<ChartOption>(() => {
    const dates = points.map((p) => p.date);
    const values = points.map((p) => (typeof p.cfsi === 'number' ? Number(p.cfsi.toFixed(1)) : null));
    const accent = isDark ? '#58a6ff' : '#0969da';
    const danger = isDark ? '#f85149' : '#cf222e';
    const pinColor = isDark ? '#a371f7' : '#8250df';
    const axisLineColor = isDark ? '#1f1f1f' : '#d8dee4';
    const axisLabelColor = isDark ? '#8f8f8f' : '#59636e';

    const markLineData: Array<Record<string, unknown>> = [];
    if (typeof tau === 'number') {
      markLineData.push({
        yAxis: tau,
        lineStyle: { color: danger, type: 'dashed', width: 1.2 },
        label: {
          formatter: `警戒线 ${tau.toFixed(1)}`,
          position: 'insideEndTop',
          color: danger,
          fontSize: 11,
        },
      });
    }
    if (pinnedDate && dates.includes(pinnedDate)) {
      markLineData.push({
        xAxis: pinnedDate,
        lineStyle: { color: pinColor, type: 'solid', width: 1.5 },
        label: {
          formatter: `截面 ${pinnedDate.slice(5)}`,
          position: 'insideStartTop',
          color: pinColor,
          fontSize: 11,
        },
      });
    }

    return {
      backgroundColor: 'transparent',
      grid: { top: 14, right: 14, bottom: 22, left: 36 },
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'line',
          lineStyle: { color: accent, width: 1, type: 'dashed' },
        },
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
            markLineData.length > 0
              ? {
                  symbol: 'none',
                  silent: true,
                  data: markLineData,
                }
              : undefined,
        },
      ],
    };
  }, [points, tau, isDark, pinnedDate]);

  return (
    <EChartBox
      label={`CFSI 压力走势图，共 ${points.length} 个时间点，点击任意日期可回看当日截面`}
      className="h-[208px] w-full"
      group={group}
      onAxisClick={
        onSelectDate
          ? (index) => {
              const hit = points[index];
              if (hit) onSelectDate(hit.date);
            }
          : undefined
      }
      option={option}
    />
  );
};

export const DimsHeatmapStrip: React.FC<{
  points: HistoryPoint[];
  group?: string;
  pinnedDate?: string | null;
  onSelectDate?: (date: string) => void;
}> = ({ points, group, pinnedDate, onSelectDate }) => {
  const isDark = useUiStore((s) => s.theme === 'dark');

  const option = useMemo<ChartOption>(() => {
    const dates = points.map((p) => p.date);
    const data: Array<[number, number, number]> = [];
    const reversedDims = [...DIM_ORDER].reverse();
    const pinColor = isDark ? '#a371f7' : '#8250df';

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
      grid: { top: 4, right: 14, bottom: 2, left: 52 },
      tooltip: {
        trigger: 'axis',
        axisPointer: {
          type: 'shadow',
          shadowStyle: {
            color: isDark ? 'rgba(88, 166, 255, 0.14)' : 'rgba(9, 105, 218, 0.10)',
          },
        },
        position: 'top',
        backgroundColor: isDark ? '#111111' : '#1f2328',
        borderColor: isDark ? '#2e2e2e' : '#30363d',
        textStyle: { color: '#fafafa', fontSize: 12 },
        formatter: (params: unknown) => {
          const list = Array.isArray(params) ? params : [params];
          const first = list[0] as { dataIndex?: number; axisValue?: string } | undefined;
          const xIdx = typeof first?.dataIndex === 'number' ? first.dataIndex : -1;
          const pt = xIdx >= 0 ? points[xIdx] : undefined;
          if (!pt) return '';
          const lines = DIM_ORDER.map((key) => {
            const raw = pt.dims[key];
            const valText = typeof raw === 'number' && Number.isFinite(raw) ? toScore(raw).toFixed(1) : '—';
            return `${DIM_SHORT_LABEL[key] ?? key}: ${valText}`;
          });
          return `<div style="font-weight:600;margin-bottom:4px">${pt.date}</div>${lines.join('<br/>')}`;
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
          markLine:
            pinnedDate && dates.includes(pinnedDate)
              ? {
                  symbol: 'none',
                  silent: true,
                  lineStyle: { color: pinColor, type: 'solid', width: 1.5 },
                  label: { show: false },
                  data: [{ xAxis: pinnedDate }],
                }
              : undefined,
        },
      ],
    };
  }, [points, isDark, pinnedDate]);

  return (
    <EChartBox
      label={`各市场压力热力图，展示 ${points.length} 期的强弱变化，点击日期列可同步回看`}
      className="h-[84px] w-full"
      group={group}
      onAxisClick={
        onSelectDate
          ? (index) => {
              const hit = points[index];
              if (hit) onSelectDate(hit.date);
            }
          : undefined
      }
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

/**
 * 维度行内迷你走势线（Sparkline）：仅连接连续真实点，缺失点自然断开不填 0。
 */
export const DimSparkline: React.FC<{
  values: Array<number | null>;
  pinnedIndex?: number | null;
  strokeColor: string;
  label: string;
}> = ({ values, pinnedIndex = null, strokeColor, label }) => {
  const geometry = useMemo(() => {
    const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (valid.length < 2) return null;

    const width = 68;
    const height = 20;
    const padX = 3;
    const padY = 3;
    const min = Math.min(...valid);
    const max = Math.max(...valid);
    const span = Math.max(max - min, 4);

    const coords: Array<{ x: number; y: number } | null> = values.map((v, idx) => {
      if (typeof v !== 'number' || !Number.isFinite(v)) return null;
      const x = values.length <= 1 ? width / 2 : padX + (idx / (values.length - 1)) * (width - padX * 2);
      const y = height - padY - ((v - min) / span) * (height - padY * 2);
      return { x, y };
    });

    const segments: string[] = [];
    let current = '';
    for (const pt of coords) {
      if (!pt) {
        if (current) {
          segments.push(current);
          current = '';
        }
        continue;
      }
      current += `${current ? ' L' : 'M'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`;
    }
    if (current) segments.push(current);

    let lastDot: { x: number; y: number } | null = null;
    for (let i = coords.length - 1; i >= 0; i -= 1) {
      if (coords[i]) {
        lastDot = coords[i];
        break;
      }
    }

    const focusDot =
      typeof pinnedIndex === 'number' && pinnedIndex >= 0 && pinnedIndex < coords.length
        ? coords[pinnedIndex]
        : lastDot;

    return { width, height, segments, focusDot };
  }, [values, pinnedIndex]);

  if (!geometry) {
    return (
      <span
        aria-hidden="true"
        className="inline-block w-[68px] text-center text-[10px] text-[var(--ds-color-text-muted)]"
      >
        —
      </span>
    );
  }

  return (
    <svg
      role="img"
      aria-label={`${label} 近期走势`}
      viewBox={`0 0 ${geometry.width} ${geometry.height}`}
      className="h-5 w-[68px] shrink-0 overflow-visible"
    >
      {geometry.segments.map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke={strokeColor}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {geometry.focusDot ? (
        <circle cx={geometry.focusDot.x} cy={geometry.focusDot.y} r="2.3" fill={strokeColor} />
      ) : null}
    </svg>
  );
};
