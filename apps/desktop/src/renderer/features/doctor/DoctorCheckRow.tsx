import { Button, Collapse, StatusDot } from '@cbr-maw/design-system';
import { ChevronDown } from 'lucide-react';
import React, { useState } from 'react';

export type CheckState = 'ok' | 'warn' | 'error' | 'pending';

export interface DiagnosticCheck {
  id: string;
  title: string;
  group: string;
  state: CheckState;
  summary: string;
  details: Array<[string, string]>;
  icon: React.ReactNode;
  action?: { label: string; onClick: () => void };
  actions?: Array<{ label: string; onClick: () => void }>;
  logs?: string[];
}

export const STATE_META: Record<CheckState, { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' }> = {
  ok: { label: '正常', tone: 'ok' },
  warn: { label: '需关注', tone: 'warn' },
  error: { label: '阻断', tone: 'danger' },
  pending: { label: '未接入', tone: 'neutral' },
};

export const DoctorCheckRow: React.FC<{ check: DiagnosticCheck }> = ({ check }) => {
  const [open, setOpen] = useState(false);
  const meta = STATE_META[check.state];
  const hasMore = check.details.length > 0 || (check.logs?.length ?? 0) > 0;
  const actionList = [check.action, ...(check.actions ?? [])].filter(
    (a): a is { label: string; onClick: () => void } => Boolean(a),
  );

  return (
    <div className="px-4 py-3 transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-elevated)]/40">
      <div className="flex flex-col gap-2.5 @md:flex-row @md:items-start @md:justify-between @md:gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] text-[var(--text-tertiary)]">
            {check.icon}
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <span className="text-dense font-medium text-[var(--text-primary)]">{check.title}</span>
              <StatusDot tone={meta.tone} label={meta.label} />
            </div>
            <p className="mt-0.5 text-dense leading-relaxed text-pretty text-[var(--text-secondary)]">
              {check.summary}
            </p>

            {actionList.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {actionList.map((a) => (
                  <Button key={a.label} variant="secondary" size="sm" className="h-7" onClick={a.onClick}>
                    {a.label}
                  </Button>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        {hasMore ? (
          <Button
            variant="text"
            size="sm"
            className="h-auto shrink-0 items-center gap-1 self-start px-2 py-1 text-meta text-[var(--text-tertiary)]"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
          >
            <span>{open ? '收起详情' : '详情'}</span>
            <ChevronDown
              className={`size-3.5 transition-transform duration-[var(--dur-fast)] ${
                open ? 'rotate-180' : ''
              }`}
              strokeWidth={1.7}
            />
          </Button>
        ) : null}
      </div>

      <Collapse
        open={open && hasMore}
        contentClassName="mt-3 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)]/60 p-3 @md:ml-10"
      >
        {check.details.length > 0 ? (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-dense @md:grid-cols-[8.5rem_1fr]">
            {check.details.map(([k, v]) => (
              <React.Fragment key={k}>
                <dt className="text-[var(--text-tertiary)]">{k}</dt>
                <dd className="break-all font-mono-code text-[var(--text-secondary)]">{v}</dd>
              </React.Fragment>
            ))}
          </dl>
        ) : null}

        {check.logs?.length ? (
          <pre className="mt-2.5 max-h-40 overflow-auto rounded border border-[var(--border-subtle)] bg-[var(--surface-base)] p-2.5 font-mono-code text-meta leading-relaxed text-[var(--text-tertiary)]">
            {check.logs.join('\n')}
          </pre>
        ) : null}
      </Collapse>
    </div>
  );
};
