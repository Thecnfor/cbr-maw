import { Badge, Button, cn, HoverCard, HoverCardContent, HoverCardTrigger } from '@cbr-maw/design-system';
import { FileText } from 'lucide-react';
import type React from 'react';
import { useResourceDetail } from './ResourceDetail';
import { humanizeUri, parseUri } from './uri';

/**
 * 资源句柄的可读化渲染。
 *
 * 悬浮给快速预览；点击打开右侧详情（与工具步骤共用同一侧栏）。
 * 视觉只用设计系统 Button + HoverCard，不额外造按压/位移动效。
 */

const KIND_TONE: Record<string, string> = {
  memory: 'border-[var(--border-strong)] bg-[var(--surface-elevated)] text-[var(--text-primary)]',
  kb: 'border-[var(--info-border)] bg-[var(--info-tint)] text-[var(--info-ink)]',
  card: 'border-[var(--border-default)] bg-[var(--surface-inset)] text-[var(--text-secondary)]',
};

export const UriChip: React.FC<{
  uri: string;
  title?: string;
  detail?: string;
  kind?: 'memory' | 'kb' | 'card';
  className?: string;
  /** inline 用于正文/卡片内，pill 用于引用区。 */
  variant?: 'inline' | 'pill';
}> = ({ uri, title, detail, kind, className, variant = 'inline' }) => {
  const openDetail = useResourceDetail().open;
  const parsed = parseUri(uri);
  const Icon = parsed?.meta.icon ?? FileText;
  const label = title || humanizeUri(uri);
  const tone =
    variant === 'pill'
      ? kind
        ? KIND_TONE[kind]
        : KIND_TONE.card
      : 'border-transparent bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]';

  return (
    <HoverCard openDelay={120} closeDelay={60}>
      <HoverCardTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            'group h-auto min-h-5 max-w-full justify-start gap-1 rounded-full border px-1.5 py-0.5 font-mono-code text-meta font-normal',
            'transition-[background-color,border-color,color] duration-[var(--dur-fast)] ease-[var(--ease-out)]',
            'hover:border-[var(--border-strong)]',
            tone,
            className,
          )}
          onClick={() =>
            openDetail({
              title: label,
              subtitle: parsed?.meta.label,
              detail,
              uri,
            })
          }
          title="查看详情"
        >
          <Icon className="size-2.5 shrink-0 opacity-80" strokeWidth={1.8} />
          <span className="truncate">{label}</span>
        </Button>
      </HoverCardTrigger>
      <HoverCardContent side="top" align="start" className="w-72">
        <div className="flex items-center gap-1.5">
          <Icon className="size-3.5 text-[var(--text-secondary)]" strokeWidth={1.7} />
          <span className="min-w-0 flex-1 truncate text-dense font-medium text-[var(--text-primary)]">
            {label}
          </span>
          {parsed ? <Badge tone="neutral">{parsed.meta.label}</Badge> : null}
        </div>
        {detail ? (
          <p className="mt-1.5 line-clamp-4 text-meta leading-relaxed text-[var(--text-secondary)]">
            {detail}
          </p>
        ) : null}
        <div className="mt-2 break-all rounded border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-1.5 py-1 font-mono-code text-meta text-[var(--text-tertiary)]">
          {uri}
        </div>
        <div className="mt-1.5 text-meta text-[var(--text-tertiary)]">来源链接</div>
      </HoverCardContent>
    </HoverCard>
  );
};
