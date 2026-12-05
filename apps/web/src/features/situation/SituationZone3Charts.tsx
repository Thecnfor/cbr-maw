import { useReducedMotion } from 'motion/react';
import type React from 'react';
import { useId, useMemo } from 'react';
import { Cell, Label, Pie, PieChart } from 'recharts';
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from '../../components/ui/chart';
import { DIM_LABEL, DIM_SHORT_LABEL } from './situationUtils';

export interface TopologyDimSummary {
  key: string;
  label: string;
  value: number;
  missing: boolean;
}

function matchDimForNode(nodeLabel: string, dims: TopologyDimSummary[]): TopologyDimSummary | null {
  const normalized = nodeLabel.trim().toLowerCase();
  if (!normalized) return null;

  for (const dim of dims) {
    const label = (dim.label || DIM_LABEL[dim.key] || '').toLowerCase();
    const shortLabel = (DIM_SHORT_LABEL[dim.key] || '').toLowerCase();
    if (
      normalized === dim.key.toLowerCase() ||
      (label && normalized === label) ||
      (shortLabel && normalized === shortLabel)
    ) {
      return dim;
    }
  }

  const partialHits = dims.filter((dim) => {
    const label = (dim.label || DIM_LABEL[dim.key] || '').toLowerCase();
    const shortLabel = (DIM_SHORT_LABEL[dim.key] || '').toLowerCase();
    return (label && normalized.includes(label)) || (shortLabel && normalized.includes(shortLabel));
  });

  return partialHits.length === 1 ? partialHits[0] : null;
}

function scoreToneClass(score: number): string {
  if (score >= 75) {
    return 'border-[var(--ds-color-badge-danger)]/35 bg-[var(--ds-color-badge-danger-bg)] text-[var(--ds-color-badge-danger)]';
  }
  if (score >= 50) {
    return 'border-[var(--ds-color-badge-orange-border)] bg-[var(--ds-color-badge-orange-bg)] text-[var(--ds-color-badge-orange)]';
  }
  return 'border-[var(--ds-color-accent-border)] bg-[var(--ds-color-accent-subtle)] text-[var(--ds-color-accent)]';
}

export const TransmissionChainGraph: React.FC<{
  nodes: string[];
  dims: TopologyDimSummary[];
  selectedDimKey: string | null;
  onSelectDim?: (dimKey: string | null) => void;
}> = ({ nodes, dims, selectedDimKey, onSelectDim }) => {
  const markerId = useId().replace(/:/g, '');

  const resolvedNodes = useMemo(
    () =>
      nodes.map((label, index) => {
        const prevOccurrences = nodes.slice(0, index).filter((n) => n === label).length;
        return {
          key: prevOccurrences > 0 ? `${label}#${prevOccurrences}` : label,
          label,
          index,
          dim: matchDimForNode(label, dims),
        };
      }),
    [nodes, dims],
  );

  if (resolvedNodes.length === 0) {
    return (
      <div className="flex min-h-[40px] items-center text-[12px] text-[var(--ds-color-text-muted)]">
        暂无传导路径
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {selectedDimKey ? (
        <div className="flex justify-end text-[11px]">
          <button
            type="button"
            onClick={() => onSelectDim?.(null)}
            className="cursor-pointer rounded-full border border-[var(--ds-color-accent-border)] bg-[var(--ds-color-accent-subtle)] px-2 py-0.5 font-medium text-[var(--ds-color-accent)] transition-opacity hover:opacity-85"
          >
            已选「{DIM_LABEL[selectedDimKey] ?? selectedDimKey}」×
          </button>
        </div>
      ) : null}

      <ol
        aria-label={`跨市场风险传导拓扑，共 ${resolvedNodes.length} 个节点`}
        className="flex flex-wrap items-center gap-y-2.5"
      >
        {resolvedNodes.map((item, idx) => {
          const isOrigin = idx === 0;
          const isTerminal = idx === resolvedNodes.length - 1 && resolvedNodes.length > 1;
          const matchedDim = item.dim && !item.dim.missing ? item.dim : null;
          const isSelected = Boolean(matchedDim && selectedDimKey === matchedDim.key);

          const nodeCardClass = `group flex min-w-[108px] flex-col gap-1 rounded-[var(--ds-radius-button)] border px-2.5 py-2 text-left transition-colors ${
            isSelected
              ? 'border-[var(--ds-color-accent)] bg-[var(--ds-color-accent-subtle)] ring-1 ring-[var(--ds-color-accent)]'
              : isOrigin
                ? 'border-[var(--ds-color-badge-orange-border)] bg-[var(--ds-color-surface)]'
                : 'border-[var(--ds-color-border-control)] bg-[var(--ds-color-surface)]'
          } ${
            matchedDim
              ? 'cursor-pointer hover:border-[var(--ds-color-accent)] hover:bg-[var(--ds-color-selected-bg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ds-focus-color)]'
              : ''
          }`;

          const cardInner = (
            <>
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`font-mono text-[10px] font-semibold tracking-wide tabular-nums ${
                    isOrigin
                      ? 'text-[var(--ds-color-badge-orange)]'
                      : isTerminal
                        ? 'text-[var(--ds-color-accent)]'
                        : 'text-[var(--ds-color-text-muted)]'
                  }`}
                >
                  {String(idx + 1).padStart(2, '0')}
                  {isOrigin ? ' · 源' : isTerminal ? ' · 末' : ''}
                </span>
                {matchedDim ? (
                  <span
                    className={`rounded border px-1 py-px font-mono text-[10px] font-semibold tabular-nums ${scoreToneClass(matchedDim.value)}`}
                  >
                    {matchedDim.value.toFixed(1)}
                  </span>
                ) : null}
              </div>
              <span className="text-[12px] leading-4 font-semibold text-[var(--ds-color-heading)]">
                {item.label}
              </span>
            </>
          );

          return (
            <li key={item.key} className="flex items-center">
              {matchedDim ? (
                <button
                  type="button"
                  aria-pressed={isSelected}
                  title={`定位「${matchedDim.label}」维度详情`}
                  onClick={() => onSelectDim?.(isSelected ? null : matchedDim.key)}
                  className={nodeCardClass}
                >
                  {cardInner}
                </button>
              ) : (
                <div className={nodeCardClass}>{cardInner}</div>
              )}

              {idx < resolvedNodes.length - 1 ? (
                <svg
                  aria-hidden="true"
                  viewBox="0 0 36 16"
                  className="mx-1 h-4 w-8 shrink-0 overflow-visible"
                >
                  <defs>
                    <marker
                      id={`${markerId}-${idx}`}
                      markerWidth="6"
                      markerHeight="6"
                      refX="5"
                      refY="3"
                      orient="auto"
                    >
                      <path d="M0,0.5 L5.5,3 L0,5.5 z" fill="var(--ds-color-accent)" />
                    </marker>
                  </defs>
                  <line
                    x1="2"
                    y1="8"
                    x2="28"
                    y2="8"
                    stroke="var(--ds-color-border-strong, var(--ds-color-border-control))"
                    strokeWidth="1.5"
                  />
                  <line
                    x1="2"
                    y1="8"
                    x2="29"
                    y2="8"
                    stroke="var(--ds-color-accent)"
                    strokeWidth="1.75"
                    strokeDasharray="4 4"
                    className="transmission-flow-edge"
                    markerEnd={`url(#${markerId}-${idx})`}
                  />
                </svg>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
};

const MODALITY_CHART_CONFIG = {
  numeric: {
    label: '市场数据',
    theme: {
      light: '#0969da',
      dark: '#58a6ff',
    },
  },
  text: {
    label: '文本资讯',
    theme: {
      light: '#8250df',
      dark: '#a371f7',
    },
  },
} satisfies ChartConfig;

export const ModalityDonutChart: React.FC<{
  numericContrib: number | null;
  textContrib: number | null;
}> = ({ numericContrib, textContrib }) => {
  const reduceMotion = useReducedMotion();

  const summary = useMemo(() => {
    if (
      numericContrib === null ||
      textContrib === null ||
      !Number.isFinite(numericContrib) ||
      !Number.isFinite(textContrib) ||
      numericContrib + textContrib <= 0
    ) {
      return null;
    }
    const total = numericContrib + textContrib;
    const numericPct = Math.round((numericContrib / total) * 100);
    const textPct = 100 - numericPct;
    const numericDominant = numericContrib > textContrib;
    const equal = Math.abs(numericContrib - textContrib) < 1e-6;
    return {
      total,
      numericPct,
      textPct,
      dominantPct: equal ? 50 : numericDominant ? numericPct : textPct,
      dominantLabel: equal ? '均衡占比' : numericDominant ? '数据主导' : '文本主导',
      data: [
        { key: 'numeric', label: '市场数据', value: numericContrib, pct: numericPct },
        { key: 'text', label: '文本资讯', value: textContrib, pct: textPct },
      ],
    };
  }, [numericContrib, textContrib]);

  if (!summary) {
    return (
      <div className="flex flex-col items-center justify-center gap-1 py-4 text-center">
        <div className="flex size-[96px] items-center justify-center rounded-full border-[6px] border-[var(--ds-color-selected-bg)]">
          <span className="font-[family-name:var(--ds-font-display)] text-[18px] font-bold text-[var(--ds-color-text-muted)]">
            —
          </span>
        </div>
        <span className="mt-1 text-[11px] text-[var(--ds-color-text-muted)]">暂无模态贡献数据</span>
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <ChartContainer
        config={MODALITY_CHART_CONFIG}
        role="img"
        aria-label={`市场数据占比 ${summary.numericPct}%，文本资讯占比 ${summary.textPct}%`}
        className="mx-auto h-[132px] w-full max-w-[240px]"
      >
        <PieChart>
          <ChartTooltip
            cursor={false}
            content={
              <ChartTooltipContent
                hideLabel
                formatter={(value, _name, item) => {
                  const payload = item?.payload as { label?: string; pct?: number } | undefined;
                  const numericVal = typeof value === 'number' ? value.toFixed(2) : String(value);
                  return (
                    <div className="flex w-full items-center justify-between gap-3">
                      <span className="text-muted-foreground">{payload?.label ?? item?.name}</span>
                      <span className="font-mono font-medium text-foreground tabular-nums">
                        {numericVal} ({payload?.pct ?? 0}%)
                      </span>
                    </div>
                  );
                }}
              />
            }
          />
          <Pie
            data={summary.data}
            dataKey="value"
            nameKey="key"
            innerRadius={39}
            outerRadius={54}
            paddingAngle={2}
            strokeWidth={0}
            isAnimationActive={!reduceMotion}
          >
            {summary.data.map((entry) => (
              <Cell key={entry.key} fill={`var(--color-${entry.key})`} />
            ))}
            <Label
              content={({ viewBox }) => {
                if (viewBox && 'cx' in viewBox && 'cy' in viewBox) {
                  return (
                    <text x={viewBox.cx} y={viewBox.cy} textAnchor="middle" dominantBaseline="middle">
                      <tspan
                        x={viewBox.cx}
                        y={(viewBox.cy ?? 0) - 5}
                        className="fill-[var(--ds-color-heading)] font-[family-name:var(--ds-font-display)] text-[19px] font-bold tabular-nums"
                      >
                        {summary.dominantPct}%
                      </tspan>
                      <tspan
                        x={viewBox.cx}
                        y={(viewBox.cy ?? 0) + 14}
                        className="fill-[var(--ds-color-text-muted)] text-[10px]"
                      >
                        {summary.dominantLabel}
                      </tspan>
                    </text>
                  );
                }
                return null;
              }}
            />
          </Pie>
        </PieChart>
      </ChartContainer>

      <div className="space-y-1.5 text-[12px]">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[var(--ds-color-text-secondary)]">
            <span className="size-2 rounded-full bg-[var(--ds-color-accent)]" />
            市场数据
          </span>
          <span className="font-semibold text-[var(--ds-color-heading)] tabular-nums">
            {numericContrib !== null ? `${numericContrib.toFixed(2)} · ${summary.numericPct}%` : '—'}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[var(--ds-color-text-secondary)]">
            <span className="size-2 rounded-full bg-[var(--ds-color-badge-purple)]" />
            文本资讯
          </span>
          <span className="font-semibold text-[var(--ds-color-heading)] tabular-nums">
            {textContrib !== null ? `${textContrib.toFixed(2)} · ${summary.textPct}%` : '—'}
          </span>
        </div>
      </div>
    </div>
  );
};
