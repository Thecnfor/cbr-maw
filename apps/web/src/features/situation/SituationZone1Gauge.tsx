import { useReducedMotion } from 'motion/react';
import type React from 'react';
import { useId } from 'react';

const CX = 64;
const CY = 58;
const R = 44;

function polarPoint(score: number, radius: number): { x: number; y: number } {
  const clamped = Math.max(0, Math.min(100, score));
  const angleRad = Math.PI * (1 - clamped / 100);
  return {
    x: CX + radius * Math.cos(angleRad),
    y: CY - radius * Math.sin(angleRad),
  };
}

function arcPath(startScore: number, endScore: number, radius: number): string {
  const p0 = polarPoint(startScore, radius);
  const p1 = polarPoint(endScore, radius);
  const largeArc = Math.abs(endScore - startScore) > 100 ? 1 : 0;
  return `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
}

/**
 * CFSI 相对警戒线 τ 的余量半圆仪表：只读取真实 cfsi 与 tau 数值，缺失时不伪造刻度。
 */
export const CfsiHeadroomGauge: React.FC<{
  cfsi: number | null;
  tau: number | null;
}> = ({ cfsi, tau }) => {
  const reduceMotion = useReducedMotion();
  const titleId = useId();
  const hasCfsi = typeof cfsi === 'number' && Number.isFinite(cfsi);
  const hasTau = typeof tau === 'number' && Number.isFinite(tau);

  const clampedCfsi = hasCfsi ? Math.max(0, Math.min(100, cfsi)) : 0;
  const clampedTau = hasTau ? Math.max(0, Math.min(100, tau)) : null;

  const delta = hasCfsi && hasTau ? cfsi - tau : null;
  const exceeded = delta !== null && delta >= 0;
  const nearThreshold = delta !== null && delta < 0 && delta > -8;

  const activeColor = !hasCfsi
    ? 'var(--ds-color-border-control)'
    : exceeded
      ? 'var(--ds-color-badge-danger)'
      : nearThreshold
        ? 'var(--ds-color-badge-orange)'
        : 'var(--ds-color-accent)';

  const arcLen = Math.PI * R;
  const filledLen = (clampedCfsi / 100) * arcLen;

  const tauInner = clampedTau !== null ? polarPoint(clampedTau, R - 7) : null;
  const tauOuter = clampedTau !== null ? polarPoint(clampedTau, R + 7) : null;
  const pointerDot = hasCfsi ? polarPoint(clampedCfsi, R) : null;

  const statusText =
    delta === null
      ? '暂无警戒对比'
      : delta >= 0
        ? `超警戒 +${delta.toFixed(1)}`
        : `安全余量 ${Math.abs(delta).toFixed(1)}`;

  return (
    <div className="flex shrink-0 flex-col items-center justify-center gap-0.5 sm:items-end">
      <svg
        role="img"
        aria-labelledby={titleId}
        viewBox="0 0 128 70"
        className="h-[66px] w-[122px] overflow-visible"
      >
        <title id={titleId}>
          {hasCfsi && hasTau
            ? `CFSI ${cfsi.toFixed(1)}，警戒线 ${tau.toFixed(1)}，${statusText}`
            : 'CFSI 警戒余量仪表'}
        </title>

        {/* 0-100 底轨 */}
        <path
          d={arcPath(0, 100, R)}
          fill="none"
          stroke="var(--ds-color-selected-bg)"
          strokeWidth="8"
          strokeLinecap="round"
        />

        {/* 实时 CFSI 弧 */}
        {hasCfsi && clampedCfsi > 0 ? (
          <path
            d={arcPath(0, 100, R)}
            fill="none"
            stroke={activeColor}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={`${filledLen.toFixed(2)} ${arcLen.toFixed(2)}`}
            style={{
              transition: reduceMotion
                ? 'none'
                : 'stroke-dasharray 420ms cubic-bezier(0.23, 1, 0.32, 1), stroke 200ms ease',
            }}
          />
        ) : null}

        {/* 警戒线 τ 刻度标记 */}
        {tauInner && tauOuter ? (
          <g>
            <line
              x1={tauInner.x}
              y1={tauInner.y}
              x2={tauOuter.x}
              y2={tauOuter.y}
              stroke="var(--ds-color-badge-danger)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </g>
        ) : null}

        {/* 当前游标圆点 */}
        {pointerDot ? (
          <circle
            cx={pointerDot.x}
            cy={pointerDot.y}
            r="3.2"
            fill="var(--ds-color-surface)"
            stroke={activeColor}
            strokeWidth="2.2"
          />
        ) : null}

        <text
          x={CX}
          y={CY - 4}
          textAnchor="middle"
          className="fill-[var(--ds-color-heading)] font-mono text-[13px] font-bold tabular-nums"
        >
          {delta === null ? '—' : delta >= 0 ? `+${delta.toFixed(1)}` : `−${Math.abs(delta).toFixed(1)}`}
        </text>
      </svg>

      <span
        className={`font-mono text-[11px] font-medium tabular-nums ${
          delta === null
            ? 'text-[var(--ds-color-text-muted)]'
            : exceeded
              ? 'text-[var(--ds-color-badge-danger)]'
              : nearThreshold
                ? 'text-[var(--ds-color-badge-orange)]'
                : 'text-[var(--ds-color-badge-green)]'
        }`}
      >
        {statusText}
      </span>
    </div>
  );
};
