import { BarChart, GraphChart, HeatmapChart, LineChart, RadarChart } from 'echarts/charts';
import {
  AxisPointerComponent,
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
  AxisPointerComponent,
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
  /** 同组 ECharts 实例共享十字准星与缩放联动 */
  group?: string;
  /** 点击网格内对应 X 轴类目索引时回调（用于时间截面回放） */
  onAxisClick?: (dataIndex: number) => void;
}> = ({ option, className = 'h-64 w-full', label, group, onAxisClick }) => {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.EChartsType | null>(null);
  const onAxisClickRef = useRef(onAxisClick);
  onAxisClickRef.current = onAxisClick;
  const optionKey = useMemo(() => JSON.stringify(option), [option]);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    if (group) {
      chart.group = group;
      echarts.connect(group);
    }

    const zr = chart.getZr();
    const handleZrClick = (event: { offsetX: number; offsetY: number }) => {
      const cb = onAxisClickRef.current;
      if (!cb) return;
      const pointInPixel = [event.offsetX, event.offsetY];
      if (!chart.containPixel('grid', pointInPixel)) return;
      const coord = chart.convertFromPixel('grid', pointInPixel);
      if (!Array.isArray(coord) || typeof coord[0] !== 'number' || !Number.isFinite(coord[0])) return;
      const idx = Math.round(coord[0]);
      if (idx >= 0) cb(idx);
    };
    zr.on('click', handleZrClick);

    const obs = new ResizeObserver(() => chart.resize());
    obs.observe(ref.current);
    return () => {
      zr.off('click', handleZrClick);
      obs.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [group]);

  useEffect(() => {
    chartRef.current?.setOption(JSON.parse(optionKey) as ChartOption, true);
  }, [optionKey]);

  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      className={`${className}${onAxisClick ? ' cursor-pointer' : ''}`}
    />
  );
};
