import { Badge, Button, EmptyState, SegmentedControl, Skeleton } from '@cbr-maw/design-system';
import { Database } from 'lucide-react';
import type React from 'react';
import { EChartBox } from '../../components/EChartBox';
import { askAssistant } from '../../lib/askAssistant';

export interface RankedDim {
  key: string;
  label: string;
  value: number;
  weight: number | null;
  missing: boolean;
  delta: number | null;
}

interface SituationDimsPanelProps {
  isLoading: boolean;
  dimView: 'rank' | 'radar';
  onChangeDimView: (view: 'rank' | 'radar') => void;
  rankedDims: RankedDim[];
  dominantLabel: string;
  dimOrder: readonly string[];
  dimLabel: Record<string, string>;
  radarValues: number[];
  focusDims: string[];
  onToggleFocus: (dim: string) => void;
  onGoLibrary: () => void;
  colors: { info: string; infoTint: string; grid: string; label: string };
}

export const SituationDimsPanel: React.FC<SituationDimsPanelProps> = ({
  isLoading,
  dimView,
  onChangeDimView,
  rankedDims,
  dominantLabel,
  dimOrder,
  dimLabel,
  radarValues,
  focusDims,
  onToggleFocus,
  onGoLibrary,
  colors,
}) => (
  <div data-tutorial="situation-dims">
    <div className="mb-2.5 flex items-center justify-between gap-2">
      <h2 className="text-dense font-semibold text-[var(--text-primary)]">六维压力结构</h2>
      <SegmentedControl
        ariaLabel="六维视图"
        value={dimView}
        onChange={onChangeDimView}
        options={[
          { value: 'rank', label: '排行' },
          { value: 'radar', label: '雷达' },
        ]}
      />
    </div>

    {isLoading ? (
      <Skeleton className="h-[260px] w-full" />
    ) : rankedDims.length === 0 ? (
      <EmptyState
        icon={<Database className="size-6" strokeWidth={1.5} />}
        title="当前时点没有可用维度"
        description="先在资料库补齐数据。"
        action={
          <Button variant="secondary" size="sm" onClick={onGoLibrary}>
            去资料库
          </Button>
        }
      />
    ) : dimView === 'radar' ? (
      <EChartBox
        label={`六维压力雷达，主导维度为${dominantLabel}`}
        className="h-[260px] w-full"
        option={{
          backgroundColor: 'transparent',
          tooltip: { trigger: 'item' },
          radar: {
            center: ['50%', '52%'],
            radius: '64%',
            indicator: dimOrder.map((key) => ({ name: dimLabel[key] ?? key, max: 100 })),
            axisName: { color: colors.label, fontSize: 11 },
            axisLine: { lineStyle: { color: colors.grid } },
            splitLine: { lineStyle: { color: colors.grid } },
            splitArea: { show: false },
          },
          series: [
            {
              type: 'radar',
              symbolSize: 4,
              data: [
                {
                  value: radarValues,
                  name: '当前压力',
                  lineStyle: { width: 2, color: colors.info },
                  itemStyle: { color: colors.info },
                  areaStyle: { color: colors.infoTint },
                },
              ],
            },
          ],
        }}
      />
    ) : (
      <div className="space-y-1.5">
        {rankedDims.map((dim) => {
          const focused = focusDims.includes(dim.key);
          const barTone =
            dim.value >= 75
              ? 'bg-[var(--danger-solid)]'
              : dim.value >= 50
                ? 'bg-[var(--warn-solid)]'
                : 'bg-[var(--info-solid)]';
          return (
            <div
              key={dim.key}
              className="rounded-md px-2 py-1.5 transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-elevated)]"
            >
              <div className="flex items-center justify-between gap-2 text-dense">
                <span className="flex items-center gap-1.5 text-[var(--text-primary)]">
                  {dim.label}
                  {focused ? (
                    <Badge tone="info" pill={false}>
                      已聚焦
                    </Badge>
                  ) : null}
                </span>
                <span className="flex items-center gap-2 font-mono-code tabular-nums">
                  {typeof dim.delta === 'number' && Math.abs(dim.delta) >= 0.05 ? (
                    <span
                      className={`text-meta ${dim.delta > 0 ? 'text-[var(--danger-ink)]' : 'text-[var(--ok-ink)]'}`}
                    >
                      {dim.delta > 0 ? '+' : '−'}
                      {Math.abs(dim.delta).toFixed(1)}
                    </span>
                  ) : null}
                  <span className="font-medium text-[var(--text-primary)]">{dim.value.toFixed(1)}</span>
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-inset)]">
                <div
                  className={`h-full rounded-full ${barTone}`}
                  style={{ width: `${Math.max(2, dim.value)}%` }}
                />
              </div>
              <div className="mt-1 flex items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-5 px-1.5 text-meta"
                  onClick={() => onToggleFocus(dim.key)}
                >
                  {focused ? '取消聚焦' : '加入聚焦'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-5 px-1.5 text-meta"
                  onClick={() => void askAssistant(`请分析「${dim.label}」维度当前压力变化与驱动原因`)}
                >
                  问助手
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    )}
  </div>
);
