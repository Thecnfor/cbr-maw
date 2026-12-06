import type React from 'react';
import { cn } from '../index.js';

/**
 * 容器与展示型组件。Surface 对应 shadcn Card 的视觉，但保留 CBR 的
 * `--surface-*` 契约与 padding 选项，避免业务页改调用方式。
 */

export interface SurfaceProps extends React.HTMLAttributes<HTMLDivElement> {
  padding?: 'none' | 'sm' | 'md';
  /** 可点击时补上 hover 与键盘焦点反馈。 */
  interactive?: boolean;
}

export const Surface: React.FC<SurfaceProps> = ({
  padding = 'md',
  interactive = false,
  className,
  children,
  ...rest
}) => (
  <div
    data-slot="card"
    className={cn(
      'surface-card',
      padding === 'sm' ? 'p-3' : padding === 'md' ? 'p-4' : '',
      interactive &&
        'cursor-default transition-colors duration-[var(--dur-fast)] hover:border-[var(--border-strong)]',
      className,
    )}
    {...rest}
  >
    {children}
  </div>
);

export interface CollapseProps {
  /** 是否展开；内容始终挂载，只过渡高度与透明度。 */
  open: boolean;
  children: React.ReactNode;
  className?: string;
  /** 内容层附加类名，例如内边距、分隔线。 */
  contentClassName?: string;
}

/**
 * 折叠容器。内容常驻 DOM，用 grid 行轨道 0fr ↔ 1fr 过渡高度，
 * 避免条件渲染造成的突现突隐；收起时对辅助技术和指针一并隐藏。
 */
export const Collapse: React.FC<CollapseProps> = ({ open, children, className, contentClassName }) => (
  <div data-slot="collapse" data-open={open ? 'true' : 'false'} className={cn('collapse-rows', className)}>
    <div
      aria-hidden={!open}
      inert={!open}
      className={cn('min-h-0 overflow-hidden', !open && 'pointer-events-none')}
    >
      {/* 内边距/边框放内层：直接挂在 grid 项上会让 0fr 行仍残留 padding 高度。 */}
      <div className={contentClassName}>{children}</div>
    </div>
  </div>
);

export interface PageHeaderProps {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** 标题右侧的状态徽章；与标题同一行，允许换行。 */
  badges?: React.ReactNode;
  /** 页面级唯一主动作组，固定在右上角。 */
  actions?: React.ReactNode;
  className?: string;
}

/**
 * 页面标题栏。所有空间共用同一套字号、字距与描述宽度，
 * 避免每个页面各写一份 `text-title` + `tracking-*`。
 */
export const PageHeader: React.FC<PageHeaderProps> = ({ title, description, badges, actions, className }) => (
  <header className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-title font-semibold tracking-[-0.01em] text-[var(--text-primary)]">{title}</h1>
        {badges}
      </div>
      {description ? (
        <p className="mt-1 max-w-[62ch] text-dense leading-relaxed text-pretty text-[var(--text-tertiary)]">
          {description}
        </p>
      ) : null}
    </div>
    {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
  </header>
);

export interface MetricProps {
  label: string;
  value: React.ReactNode;
  subtext?: React.ReactNode;
  /** 变化值：按 A 股/国际/单色三种约定着色，由 convention 控制。 */
  delta?: { value: number; unit?: string; convention?: 'cn' | 'intl' | 'mono' } | null;
  className?: string;
}

const DeltaText: React.FC<{ value: number; unit?: string; convention?: 'cn' | 'intl' | 'mono' }> = ({
  value,
  unit = '',
  convention = 'cn',
}) => {
  if (!Number.isFinite(value) || Math.abs(value) < 1e-9) {
    return <span className="meta">—</span>;
  }
  const up = value > 0;
  const isRed = convention === 'mono' ? false : (convention === 'cn' && up) || (convention === 'intl' && !up);
  return (
    <span
      className={cn(
        'font-mono-code text-dense tabular-nums',
        convention === 'mono'
          ? 'text-[var(--text-secondary)]'
          : isRed
            ? 'text-[var(--danger-ink)]'
            : 'text-[var(--ok-ink)]',
      )}
    >
      {up ? '▲' : '▼'} {up ? '+' : '−'}
      {Math.abs(value).toFixed(2)}
      {unit}
    </span>
  );
};

export const Metric: React.FC<MetricProps> = ({ label, value, subtext, delta, className }) => (
  <div
    data-slot="metric"
    className={cn('rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-inset)] p-3', className)}
  >
    <div className="text-meta leading-tight text-[var(--text-tertiary)]">{label}</div>
    <div className="mt-1.5 flex items-baseline gap-2">
      <span className="text-subtitle font-semibold leading-none tabular-nums text-[var(--text-primary)]">
        {value}
      </span>
      {delta ? <DeltaText value={delta.value} unit={delta.unit} convention={delta.convention} /> : null}
    </div>
    {subtext ? (
      <div className="mt-1.5 text-meta leading-snug text-[var(--text-secondary)]">{subtext}</div>
    ) : null}
  </div>
);

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  /** 空状态必须给一个明确下一步，否则用户只能退出。 */
  action?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ icon, title, description, action, className }) => (
  <div
    data-slot="empty-state"
    className={cn('flex flex-col items-center justify-center px-6 py-10 text-center', className)}
  >
    {icon ? <div className="mb-3 text-[var(--text-tertiary)]">{icon}</div> : null}
    <div className="text-body font-medium text-balance text-[var(--text-primary)]">{title}</div>
    {description ? (
      <div className="mt-1.5 max-w-[48ch] text-dense leading-relaxed text-pretty text-[var(--text-tertiary)]">
        {description}
      </div>
    ) : null}
    {action ? <div className="mt-4">{action}</div> : null}
  </div>
);
