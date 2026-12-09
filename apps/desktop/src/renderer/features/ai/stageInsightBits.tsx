import type React from 'react';
import type { AgentDreamResponse } from '../../lib/types';

export function readPerf(dream: AgentDreamResponse, key: string): string {
  const perf = (dream.performance ?? {}) as Record<string, unknown>;
  const raw = perf[key];
  return typeof raw === 'number' ? raw.toFixed(2) : '—';
}

export const MetricTile: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 py-1.5">
    <div className="text-meta text-[var(--text-tertiary)]">{label}</div>
    <div className="font-mono-code text-dense text-[var(--text-primary)]">{value}</div>
  </div>
);

export const DreamMetric: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-center justify-between text-meta">
    <span className="text-[var(--text-secondary)]">{label}</span>
    <span className="font-mono-code text-[var(--text-primary)]">{value}</span>
  </div>
);
