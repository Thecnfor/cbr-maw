import { cn } from '@cbr-maw/design-system';
import { useGSAP } from '@gsap/react';
import { useQuery } from '@tanstack/react-query';
import { gsap } from 'gsap';
import { Settings, Stethoscope, UserRound } from 'lucide-react';
import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fetchUsage } from '../lib/api';
import { SituationSpecularButton } from './SituationSpecularButton';

/**
 * 侧栏底部的个人空间：账号入口 + 今日全局用量。
 *
 * 数据来自 /api/usage，汇总研判轨迹与 AI 会话的 token；面板向上展开，
 * 展开宽度与侧栏一致，收起时浮在图标栏右侧。
 */

const PANEL_WIDTH = 232;

type Tone = 'neutral' | 'ok' | 'warn' | 'danger';

const TONE_DOT: Record<Tone, string> = {
  ok: 'bg-[var(--ok-solid)]',
  warn: 'bg-[var(--warn-solid)]',
  danger: 'bg-[var(--danger-solid)]',
  neutral: 'bg-[var(--idle-solid)]',
};

function formatTokens(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value < 1000) return String(Math.round(value));
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}k`;
  return `${(value / 1_000_000).toFixed(1)}M`;
}

function relativeTime(iso: string | null): string {
  if (!iso) return '—';
  const time = new Date(iso).getTime();
  if (!Number.isFinite(time)) return '—';
  const minutes = Math.floor((Date.now() - time) / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} 天前`;
  return new Date(iso).toLocaleDateString('zh-CN');
}

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="flex items-center justify-between gap-3">
    <dt className="shrink-0 text-meta text-[var(--text-tertiary)]">{label}</dt>
    <dd className="min-w-0 truncate text-right text-meta text-[var(--text-secondary)]">{children}</dd>
  </div>
);

interface PersonalSpaceProps {
  collapsed: boolean;
  navRef: React.RefObject<HTMLElement | null>;
  statusTone: Tone;
  statusText: string;
  model: string | null;
  observations: number;
  series: number;
  onOpenSettings: () => void;
  onOpenDoctor: () => void;
}

export const PersonalSpace: React.FC<PersonalSpaceProps> = ({
  collapsed,
  navRef,
  statusTone,
  statusText,
  model,
  observations,
  series,
  onOpenSettings,
  onOpenDoctor,
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, width: PANEL_WIDTH, bottom: 56 });

  const { data: usage, refetch } = useQuery({
    queryKey: ['usage'],
    queryFn: fetchUsage,
    staleTime: 30_000,
  });

  const dismiss = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  const openPanel = useCallback(() => {
    const trigger = triggerRef.current;
    const nav = navRef.current;
    if (trigger && nav) {
      const triggerRect = trigger.getBoundingClientRect();
      const navRect = nav.getBoundingClientRect();
      const left = collapsed ? navRect.right + 8 : navRect.left + 8;
      setPos({
        left: Math.max(0, Math.min(left, window.innerWidth - PANEL_WIDTH - 8)),
        width: PANEL_WIDTH,
        bottom: window.innerHeight - triggerRect.top + 6,
      });
    }
    setOpen(true);
    void refetch();
  }, [collapsed, navRef, refetch]);

  useEffect(() => {
    setOpen(false);
  }, [collapsed]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, dismiss]);

  useGSAP(
    () => {
      if (!open || !panelRef.current) return;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const ctx = gsap.context(() => {
        gsap.fromTo(
          panelRef.current,
          { autoAlpha: 0, y: 6, scale: 0.985, transformOrigin: 'bottom left' },
          { autoAlpha: 1, y: 0, scale: 1, duration: 0.22, ease: 'power2.out' },
        );
        gsap.fromTo(
          '[data-profile-item]',
          { autoAlpha: 0, y: 4 },
          { autoAlpha: 1, y: 0, duration: 0.2, stagger: 0.028, delay: 0.02, ease: 'power2.out' },
        );
      }, panelRef.current);
      return () => ctx.revert();
    },
    { dependencies: [open] },
  );

  const today = usage?.today;
  const total = usage?.total;
  const todayTokens = today?.tokens ?? 0;
  const share = (part: number) =>
    todayTokens > 0 ? Math.max(part > 0 ? 2 : 0, Math.round((part / todayTokens) * 100)) : 0;
  const runShare = share(today?.runTokens ?? 0);
  const chatShare = share(today?.chatTokens ?? 0);
  const modelLabel = model || '未配置模型';

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      onClick={() => (open ? dismiss() : openPanel())}
      aria-label={`个人空间，今日 ${formatTokens(todayTokens)} tokens，${statusText}`}
      aria-expanded={open}
      aria-haspopup="dialog"
      title={collapsed ? `个人空间 · 今日 ${formatTokens(todayTokens)} tokens` : undefined}
      className={cn(
        // 收起时左内边距 6px，让 28px 头像在 40px 可用宽度内居中；
        // 展开时 10px 与导航图标对齐。padding 与右侧标签用同一时长过渡，
        // 图标是一段平滑漂移而非瞬跳，避免撕裂感。
        'group flex h-9 w-full items-center overflow-hidden rounded-md text-left transition-[background-color,padding] duration-[var(--dur-base)] ease-[var(--ease-out)]',
        'hover:bg-[var(--surface-elevated)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
        collapsed ? 'pl-1.5 pr-0' : 'px-2.5',
        open && 'bg-[var(--surface-elevated)]',
      )}
    >
      <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--surface-base)] text-[var(--text-secondary)]">
        <UserRound className="size-3.5" strokeWidth={1.6} />
      </span>
      <span
        aria-hidden={collapsed || undefined}
        className={cn(
          'grid min-w-0 flex-1 overflow-hidden transition-[grid-template-columns,opacity] duration-[var(--dur-base)] ease-[var(--ease-out)]',
          collapsed ? 'grid-cols-[0fr] opacity-0' : 'grid-cols-[1fr] opacity-100',
        )}
      >
        <span className="flex min-w-0 items-center justify-between gap-2 overflow-hidden pl-2.5">
          <span className="min-w-0 truncate text-dense font-medium text-[var(--text-primary)]">个人空间</span>
          <span className="shrink-0 whitespace-nowrap text-meta text-[var(--text-tertiary)]">
            今日{' '}
            <span className="font-mono-code tabular-nums text-[var(--text-secondary)]">
              {usage ? formatTokens(todayTokens) : '—'}
            </span>
          </span>
        </span>
      </span>
    </button>
  );

  return (
    <>
      {trigger}

      {open
        ? createPortal(
            <div className="fixed inset-0 z-[var(--z-overlay)]">
              <button
                type="button"
                aria-label="关闭"
                className="absolute inset-0 cursor-default"
                onClick={dismiss}
              />
              <div
                ref={panelRef}
                role="dialog"
                aria-label="个人空间"
                className="absolute overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-overlay)] shadow-[var(--shadow-e2)]"
                style={{ left: pos.left, bottom: pos.bottom, width: pos.width }}
              >
                <div className="p-3">
                  <div data-profile-item className="flex items-center gap-2.5">
                    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--surface-inset)] text-[var(--text-secondary)]">
                      <UserRound className="size-4" strokeWidth={1.6} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-dense font-medium text-[var(--text-primary)]">
                        个人空间
                      </span>
                      <span className="block truncate text-meta text-[var(--text-tertiary)]">
                        {modelLabel}
                      </span>
                    </span>
                  </div>

                  <div data-profile-item className="mt-3 border-t border-[var(--border-subtle)] pt-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-meta text-[var(--text-tertiary)]">今日 Token</span>
                      <span className="font-mono-code text-subtitle tabular-nums text-[var(--text-primary)]">
                        {usage ? formatTokens(todayTokens) : '—'}
                      </span>
                    </div>
                    <div className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-[var(--surface-inset)]">
                      {runShare > 0 ? (
                        <span className="h-full bg-[var(--text-primary)]" style={{ width: `${runShare}%` }} />
                      ) : null}
                      {chatShare > 0 ? (
                        <span
                          className="h-full bg-[var(--border-strong)]"
                          style={{ width: `${chatShare}%` }}
                        />
                      ) : null}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-meta text-[var(--text-tertiary)]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-1.5 rounded-full bg-[var(--text-primary)]" aria-hidden />
                        研判 {usage ? formatTokens(today?.runTokens ?? 0) : '—'}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-1.5 rounded-full bg-[var(--border-strong)]" aria-hidden />
                        对话 {usage ? formatTokens(today?.chatTokens ?? 0) : '—'}
                      </span>
                    </div>
                  </div>

                  <dl
                    data-profile-item
                    className="mt-3 space-y-1.5 border-t border-[var(--border-subtle)] pt-3"
                  >
                    <Row label="今日研判">{usage ? `${today?.runs ?? 0} 次` : '—'}</Row>
                    <Row label="最近研判">{relativeTime(usage?.lastRunAt ?? null)}</Row>
                    <Row label="累计用量">
                      {usage
                        ? `${formatTokens(total?.tokens ?? 0)} · ${total?.runs ?? 0} 次 · ${total?.sessions ?? 0} 会话`
                        : '—'}
                    </Row>
                    <Row label="知识库">
                      {observations > 0 || series > 0
                        ? `${observations.toLocaleString('zh-CN')} 观测 · ${series} 序列`
                        : '—'}
                    </Row>
                    <Row label="运行时">
                      <span className="inline-flex items-center gap-1.5">
                        <span className={cn('size-1.5 rounded-full', TONE_DOT[statusTone])} aria-hidden />
                        {statusText}
                      </span>
                    </Row>
                  </dl>
                </div>

                <div className="flex gap-1.5 border-t border-[var(--border-subtle)] p-2">
                  <SituationSpecularButton
                    variant="secondary"
                    size="sm"
                    className="h-7 flex-1"
                    onClick={() => {
                      dismiss();
                      onOpenSettings();
                    }}
                  >
                    <Settings className="size-3.5" strokeWidth={1.6} />
                    设置
                  </SituationSpecularButton>
                  <SituationSpecularButton
                    variant="ghost"
                    size="sm"
                    className="h-7 flex-1"
                    onClick={() => {
                      dismiss();
                      onOpenDoctor();
                    }}
                  >
                    <Stethoscope className="size-3.5" strokeWidth={1.6} />
                    诊断
                  </SituationSpecularButton>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
};
