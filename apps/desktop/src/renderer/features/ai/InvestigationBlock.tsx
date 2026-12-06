import type { AgentMessagePart, DecisionCard, RoleRiskCard, StageSnapshot } from '@cbr-maw/contracts';
import { Badge, Collapse, cn, formatTokenCount, RiskBadge } from '@cbr-maw/design-system';
import { AlertTriangle, CheckCircle2, ChevronDown, GitBranch, Loader2, Sparkles } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { useRunStore } from '../../store/run';

/**
 * 对话里的研判块：与画布共享同一事件源。
 * 运行中折叠为「阶段轨 + 三列并发思考」，结束后折叠为结论摘要；
 * 点开可回看阶段产物。悬停/点选主体与左侧画布双向联动。
 */

type InvestigationPart = Extract<AgentMessagePart, { type: 'investigation' }>;

const STAGE_ORDER = ['MI', 'MEMORY', 'R0', 'R1', 'R2', 'R3', 'R4', 'R5'] as const;

const STAGE_TITLE: Record<string, string> = {
  MI: '时点与信号',
  MEMORY: '记忆召回',
  R0: '独立分析',
  R1: '证据共享',
  R2: '交叉核验',
  R3: '分歧识别',
  R4: '协调处置',
  R5: '交付核验',
};

const ROLE_META = [
  { id: 'regulator', label: '监管', ink: 'var(--role-regulator-ink)' },
  { id: 'institution', label: '机构', ink: 'var(--role-institution-ink)' },
  { id: 'investor', label: '投资者', ink: 'var(--role-investor-ink)' },
] as const;

const STATUS_META = {
  running: { label: '协同研判中', tone: 'info' as const },
  done: { label: '研判完成', tone: 'ok' as const },
  stopped: { label: '未完成 · 未通过交付核验', tone: 'warn' as const },
  failed: { label: '研判失败', tone: 'danger' as const },
};

function tail(text: string, max = 120): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `…${flat.slice(-max)}` : flat;
}

function streamText(part: InvestigationPart, role: string): string {
  const fields: Array<'rationale' | 'headline' | 'claim'> = ['rationale', 'headline', 'claim'];
  for (const field of fields) {
    const item = part.streams.find((s) => s.role === role && s.field === field && s.text.trim());
    if (item) return item.text;
  }
  return '';
}

export const InvestigationBlock: React.FC<{ part: InvestigationPart; live?: boolean }> = ({
  part,
  live = false,
}) => {
  const [open, setOpen] = useState(false);
  const hoverRole = useRunStore((s) => s.hoverRole);
  const setHoverRole = useRunStore((s) => s.setHoverRole);
  const setFocusRole = useRunStore((s) => s.setFocusRole);

  const card: DecisionCard | null = part.card;
  const status = part.status;
  const meta = STATUS_META[status] ?? STATUS_META.running;
  const running = status === 'running' || live;

  const stageOf = (stage: string): StageSnapshot | undefined =>
    part.snapshots.find((item) => item.stage === stage);
  const lastStage = part.snapshots[part.snapshots.length - 1]?.stage;

  const roleCard = (role: string): RoleRiskCard | undefined =>
    card?.role_cards.find((item) => item.role === role);

  return (
    <section
      className={cn(
        '@container rounded-lg border bg-[var(--surface-base)]',
        status === 'failed'
          ? 'border-[var(--danger-border)]'
          : status === 'stopped'
            ? 'border-[var(--warn-border)]'
            : 'border-[var(--border-subtle)]',
      )}
      aria-label="协同研判"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <GitBranch className="size-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.6} />
          <span className="text-dense font-medium text-[var(--text-primary)]">协同研判</span>
          <Badge tone={meta.tone} pill={false}>
            {meta.label}
          </Badge>
          {part.run_id ? (
            <span className="hidden font-mono-code text-meta text-[var(--text-tertiary)] @lg:inline">
              run://{part.run_id.slice(-8)}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2 text-meta text-[var(--text-tertiary)]">
          {card ? (
            <>
              <RiskBadge level={card.risk_level} />
              <span className="font-mono-code">置信度 {card.confidence.toFixed(2)}</span>
              <span className="hidden font-mono-code @2xl:inline">
                {(card.total_latency_ms / 1000).toFixed(0)}s · {formatTokenCount(card.total_tokens)}
              </span>
            </>
          ) : null}
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
            className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 transition-colors duration-[var(--dur-fast)] hover:bg-[var(--surface-elevated)]"
          >
            过程
            <ChevronDown
              className={cn(
                'size-3 transition-transform duration-[var(--dur-base)]',
                open ? 'rotate-180' : '',
              )}
              strokeWidth={1.8}
            />
          </button>
        </div>
      </header>

      {/* 阶段轨：每阶段一个圆点，实时点亮 */}
      <div className="flex items-center gap-1 overflow-x-auto px-3 py-2">
        {STAGE_ORDER.map((stage, index) => {
          const snap = stageOf(stage);
          const active = running && lastStage === stage;
          return (
            <div key={stage} className="flex shrink-0 items-center gap-1">
              {index > 0 ? (
                <span
                  aria-hidden
                  className={cn('h-px w-3', snap ? 'bg-[var(--ok-border)]' : 'bg-[var(--border-subtle)]')}
                />
              ) : null}
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-meta',
                  active
                    ? 'border-[var(--info-border)] bg-[var(--info-tint)] text-[var(--info-ink)]'
                    : snap
                      ? 'border-[var(--ok-border)] bg-[var(--ok-tint)] text-[var(--ok-ink)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-inset)] text-[var(--text-tertiary)]',
                )}
                title={snap?.summary}
              >
                {active ? <Loader2 className="size-2.5 animate-spin" strokeWidth={2} /> : null}
                {snap && !active ? <CheckCircle2 className="size-2.5" strokeWidth={2} /> : null}
                <span className="font-mono-code">{stage}</span>
                <span className="hidden @lg:inline">{STAGE_TITLE[stage]}</span>
              </span>
            </div>
          );
        })}
      </div>

      {/* 三列并发思考：运行中就是主角，结束后显示结论行 */}
      <div className="grid grid-cols-1 gap-2 px-3 pb-3 @2xl:grid-cols-3">
        {ROLE_META.map((role) => {
          const rc = roleCard(role.id);
          const text = streamText(part, role.id);
          const active = running && !rc && (Boolean(text) || lastStage === 'R0');
          return (
            <button
              key={role.id}
              type="button"
              onMouseEnter={() => setHoverRole(role.id)}
              onMouseLeave={() => setHoverRole(null)}
              onFocus={() => setHoverRole(role.id)}
              onBlur={() => setHoverRole(null)}
              onClick={() => setFocusRole(role.id)}
              className={cn(
                'rounded-md border border-l-2 bg-[var(--surface-inset)] px-2 py-1.5 text-left transition-colors duration-[var(--dur-fast)]',
                hoverRole === role.id
                  ? 'border-[var(--border-strong)] bg-[var(--surface-elevated)]'
                  : 'border-[var(--border-subtle)]',
              )}
              style={{ borderLeftColor: role.ink }}
              title="点选可在左侧画布定位"
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-meta font-medium" style={{ color: role.ink }}>
                  {role.label}
                </span>
                {rc ? (
                  <Badge tone="neutral" pill={false} className="font-mono-code">
                    {rc.action_label_zh} · {rc.recommended_action}
                  </Badge>
                ) : active ? (
                  <Loader2 className="size-3 animate-spin text-[var(--info-ink)]" strokeWidth={1.9} />
                ) : (
                  <span className="text-meta text-[var(--text-tertiary)]">等待</span>
                )}
              </div>
              {text ? (
                <p className="mt-1 line-clamp-3 text-meta leading-relaxed text-pretty text-[var(--text-secondary)]">
                  {rc ? rc.action_rationale : tail(text)}
                  {active && !rc ? (
                    <span className="ml-0.5 inline-block h-2.5 w-0.5 animate-pulse bg-[var(--text-tertiary)] align-middle" />
                  ) : null}
                </p>
              ) : rc ? (
                <p className="mt-1 line-clamp-2 text-meta leading-relaxed text-pretty text-[var(--text-secondary)]">
                  {rc.action_rationale}
                </p>
              ) : null}
              {rc ? (
                <div className="mt-1 flex flex-wrap gap-x-2 text-meta text-[var(--text-tertiary)]">
                  <span>{rc.claims.length} 条主张</span>
                  <span className="font-mono-code">工具 {rc.tool_calls_count}</span>
                  {rc.draft_claims_rejected > 0 ? (
                    <span className="text-[var(--warn-ink)]">拒收 {rc.draft_claims_rejected}</span>
                  ) : null}
                </div>
              ) : null}
            </button>
          );
        })}
      </div>

      <Collapse open={open} contentClassName="space-y-2 border-t border-[var(--border-subtle)] px-3 py-2.5">
        {card ? (
          <p className="text-dense font-medium leading-snug text-pretty text-[var(--text-primary)]">
            {card.headline}
          </p>
        ) : null}
        <ul className="space-y-1.5">
          {part.snapshots.map((snap) => (
            <li key={snap.stage} className="flex items-start gap-2 text-meta">
              <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-[var(--surface-inset)] font-mono-code text-[10px] text-[var(--text-tertiary)]">
                {snap.stage}
              </span>
              <span className="min-w-0 text-pretty text-[var(--text-secondary)]">
                {snap.summary ?? STAGE_TITLE[snap.stage]}
              </span>
            </li>
          ))}
          {part.snapshots.length === 0 ? (
            <li className="flex items-center gap-1.5 text-meta text-[var(--text-tertiary)]">
              <Sparkles className="size-3" strokeWidth={1.8} />
              尚无阶段产物
            </li>
          ) : null}
        </ul>
        {card && card.conflicts.length > 0 ? (
          <div className="rounded-md border border-[var(--border-subtle)] px-2 py-1.5">
            <div className="flex items-center gap-1.5 text-meta font-medium text-[var(--text-secondary)]">
              {card.verification.unresolved_conflicts > 0 ? (
                <AlertTriangle className="size-3 text-[var(--warn-ink)]" strokeWidth={1.9} />
              ) : (
                <CheckCircle2 className="size-3 text-[var(--ok-ink)]" strokeWidth={1.9} />
              )}
              跨主体分歧 {card.conflicts.filter((c) => c.resolved).length}/{card.conflicts.length} 已处置
            </div>
            <ul className="mt-1 space-y-0.5">
              {card.conflicts.slice(0, 4).map((c) => (
                <li key={c.conflict_id} className="text-meta text-[var(--text-tertiary)]">
                  {c.topic} · {c.resolution_note || c.resolved_by}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Collapse>
    </section>
  );
};
