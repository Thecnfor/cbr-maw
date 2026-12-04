import { BarChart, GraphChart, HeatmapChart, LineChart, RadarChart } from 'echarts/charts';
import {
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  RadarComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import * as echarts from 'echarts/core';
import { CanvasRenderer } from 'echarts/renderers';
import type React from 'react';
import { useEffect, useMemo, useRef } from 'react';

/**
 * 只注册用到的图表与组件。全量 `import * as echarts from 'echarts'`
 * 会把整个 ECharts 打进主包（本应用只用折线、柱状、热力、雷达与关系图，体积能减一半以上）。
 */
echarts.use([
  LineChart,
  BarChart,
  HeatmapChart,
  GraphChart,
  RadarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  RadarComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

export type ChartOption = echarts.EChartsCoreOption;

/**
 * ECharts 容器。
 *
 * 两个必须的细节：
 * 1. 尺寸变化只在容器真实变化时 resize，用 ResizeObserver 而不是 window.onresize。
 * 2. option 用结构比较而不是引用比较——调用点普遍在渲染里内联构造对象，
 *    引用每次都变，逐帧 setOption 会持续重绘。
 */
export const EChartBox: React.FC<{
  option: ChartOption;
  className?: string;
  /** 读屏替代文本：图表内容必须有一句话说明。 */
  label: string;
}> = ({ option, className = 'h-64 w-full', label }) => {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.EChartsType | null>(null);
  const optionKey = useMemo(() => JSON.stringify(option), [option]);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(ref.current);
    return () => {
      obs.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption(JSON.parse(optionKey) as ChartOption, true);
  }, [optionKey]);

  return <div ref={ref} role="img" aria-label={label} className={className} />;
};
