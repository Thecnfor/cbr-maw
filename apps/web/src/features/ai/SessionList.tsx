import type { AgentSession } from '@cbr-maw/contracts';
import { IconButton, Spinner, Tooltip } from '@cbr-maw/design-system';
import { useGSAP } from '@gsap/react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { gsap } from 'gsap';
import { Pin, PinOff, Plus, Search, Trash2 } from 'lucide-react';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  createAgentSession,
  deleteAgentSession,
  fetchAgentSessions,
  updateAgentSession,
} from '../../lib/api';
import { useAgentSessionStore } from '../../store/agentSession';

/**
 * 会话列表。
 *
 * 左侧栏与侧舱弹层共用同一个数据源和同一个「当前会话」，
 * 任一处切换后，另一处和全屏工作台会立即跟随。
 */

function timeLabel(iso: string) {
  try {
    const date = new Date(iso);
    return date.toDateString() === new Date().toDateString()
      ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
  } catch {
    return '';
  }
}

function dayGroup(iso: string): string {
  const date = new Date(iso);
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const day = 86_400_000;
  const ts = date.getTime();
  if (ts >= start) return '今天';
  if (ts >= start - day) return '昨天';
  if (ts >= start - 7 * day) return '近 7 天';
  return '更早';
}

const GROUP_ORDER = ['今天', '昨天', '近 7 天', '更早'];

interface SessionListProps {
  variant: 'sidebar' | 'popover';
  withSearch?: boolean;
  /** 占满父容器高度，滚动发生在列表内部。 */
  fill?: boolean;
  /** 选中会话后的额外动作，例如关闭弹层。 */
  onPick?: () => void;
}

export const SessionList: React.FC<SessionListProps> = ({ variant, withSearch, fill, onPick }) => {
  const queryClient = useQueryClient();
  const activeSessionId = useAgentSessionStore((s) => s.activeSessionId);
  const setActiveSessionId = useAgentSessionStore((s) => s.setActiveSessionId);
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLSpanElement>(null);
  const barPlaced = useRef(false);

  const sessionsQuery = useQuery({ queryKey: ['agent-sessions'], queryFn: fetchAgentSessions });
  const sessions = sessionsQuery.data ?? [];

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter(
      (s) => s.title.toLowerCase().includes(q) || (s.last_message ?? '').toLowerCase().includes(q),
    );
  }, [sessions, search]);

  const pinned = filtered.filter((s) => s.pinned);
  const groups = useMemo(() => {
    const buckets = new Map<string, AgentSession[]>();
    for (const session of filtered) {
      if (session.pinned) continue;
      const key = dayGroup(session.updated_at);
      const bucket = buckets.get(key);
      if (bucket) bucket.push(session);
      else buckets.set(key, [session]);
    }
    return GROUP_ORDER.filter((key) => buckets.has(key)).map((key) => ({
      label: key,
      items: buckets.get(key) ?? [],
    }));
  }, [filtered]);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['agent-sessions'] });

  const startNew = async () => {
    const session = await createAgentSession();
    setActiveSessionId(session.id);
    void invalidate();
    onPick?.();
  };

  const togglePin = async (session: AgentSession) => {
    await updateAgentSession(session.id, { pinned: !session.pinned });
    void invalidate();
  };

  const remove = async (session: AgentSession) => {
    await deleteAgentSession(session.id);
    void invalidate();
    if (session.id === activeSessionId) {
      const next = sessions.find((s) => s.id !== session.id) ?? null;
      setActiveSessionId(next?.id ?? null);
    }
  };

  const commitTitle = async (session: AgentSession) => {
    const title = editingTitle.trim();
    setEditingId(null);
    if (!title || title === session.title) return;
    await updateAgentSession(session.id, { title });
    void invalidate();
  };

  const renderRow = (session: AgentSession) => (
    <SessionRow
      key={session.id}
      session={session}
      active={session.id === activeSessionId}
      editing={editingId === session.id}
      editingTitle={editingTitle}
      onEditingTitle={setEditingTitle}
      onSelect={() => {
        setActiveSessionId(session.id);
        onPick?.();
      }}
      onTogglePin={() => void togglePin(session)}
      onDelete={() => void remove(session)}
      onStartEdit={() => {
        setEditingId(session.id);
        setEditingTitle(session.title);
      }}
      onCommit={() => void commitTitle(session)}
    />
  );

  // 当前会话的光斑在列表内滑动，和主导航那条线是同一套动画语言。
  useGSAP(
    () => {
      const bar = barRef.current;
      const list = listRef.current;
      if (!bar || !list) return;
      const target = list.querySelector<HTMLElement>('[data-session-active="true"]');
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!target) {
        gsap.to(bar, { autoAlpha: 0, duration: reduce ? 0 : 0.15 });
        return;
      }
      const listRect = list.getBoundingClientRect();
      const rect = target.getBoundingClientRect();
      const height = 14;
      const x = rect.left - listRect.left + list.scrollLeft;
      const y = rect.top - listRect.top + list.scrollTop + (rect.height - height) / 2;
      if (!barPlaced.current || reduce) {
        gsap.set(bar, { x, y, height, autoAlpha: 1 });
        barPlaced.current = true;
        return;
      }
      gsap.to(bar, {
        x,
        y,
        height,
        autoAlpha: 1,
        duration: 0.32,
        ease: 'power3.out',
        overwrite: 'auto',
      });
    },
    { dependencies: [activeSessionId, filtered.length, pinned.length], scope: listRef },
  );

  return (
    <div className={`flex min-h-0 flex-col ${fill ? 'flex-1' : ''}`}>
      <div className="flex shrink-0 items-center justify-between gap-1 px-1 pb-1.5">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="text-meta text-[var(--text-tertiary)]">会话</span>
          {sessions.length > 0 ? (
            <span className="font-mono-code text-meta tabular-nums text-[var(--text-tertiary)]">
              {sessions.length}
            </span>
          ) : null}
        </div>
        <Tooltip content="新会话" side="top">
          <IconButton label="新会话" onClick={() => void startNew()} className="size-6">
            <Plus className="size-3" strokeWidth={1.9} />
          </IconButton>
        </Tooltip>
      </div>

      {withSearch ? (
        <div className="mb-1.5 flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--surface-inset)] px-2 transition-colors focus-within:bg-[var(--surface-elevated)]">
          <Search className="size-3.5 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.6} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜索会话"
            aria-label="搜索会话"
            className="h-7 w-full bg-transparent text-meta text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
          />
        </div>
      ) : null}

      <div
        ref={listRef}
        className={`relative min-h-0 overflow-y-auto overscroll-contain ${
          fill ? 'flex-1' : variant === 'sidebar' ? 'max-h-[34vh] pr-0.5' : 'max-h-[320px]'
        }`}
      >
        <span
          ref={barRef}
          aria-hidden
          className="pointer-events-none absolute left-0 top-0 z-10 w-0.5 rounded-full bg-[var(--accent-primary)] opacity-0"
        />
        {sessionsQuery.isLoading ? (
          <div className="flex justify-center py-5">
            <Spinner />
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-1 py-4 text-meta text-[var(--text-tertiary)]">
            {search.trim() ? '没有匹配的会话' : '还没有会话'}
          </p>
        ) : (
          <>
            {pinned.length > 0 ? (
              <div className="mb-2">
                <GroupLabel label="置顶" count={pinned.length} />
                <div className="space-y-1">{pinned.map(renderRow)}</div>
              </div>
            ) : null}
            {groups.map((group) => (
              <div key={group.label} className="mb-2 last:mb-0">
                <GroupLabel label={group.label} count={group.items.length} />
                <div className="space-y-1">{group.items.map(renderRow)}</div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
};

const GroupLabel: React.FC<{ label: string; count: number }> = ({ label, count }) => (
  <div className="flex items-baseline justify-between px-2 pb-1">
    <span className="text-meta font-medium text-[var(--text-tertiary)]">{label}</span>
    <span className="font-mono-code text-meta tabular-nums text-[var(--text-tertiary)] opacity-60">
      {count}
    </span>
  </div>
);

interface SessionRowProps {
  session: AgentSession;
  active: boolean;
  editing: boolean;
  editingTitle: string;
  onEditingTitle: (value: string) => void;
  onSelect: () => void;
  onTogglePin: () => void;
  onDelete: () => void;
  onStartEdit: () => void;
  onCommit: () => void;
}

const SessionRow: React.FC<SessionRowProps> = ({
  session,
  active,
  editing,
  editingTitle,
  onEditingTitle,
  onSelect,
  onTogglePin,
  onDelete,
  onStartEdit,
  onCommit,
}) => {
  const titleRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) titleRef.current?.focus();
  }, [editing]);

  return (
    <div
      data-session-active={active ? 'true' : 'false'}
      className={`group relative flex items-start gap-1 rounded-md transition-colors duration-[var(--dur-fast)] ease-[var(--ease-out)] ${
        active ? 'bg-[var(--surface-elevated)]' : 'hover:bg-[var(--surface-inset)]'
      }`}
    >
      <button
        type="button"
        onClick={onSelect}
        onDoubleClick={onStartEdit}
        className="min-w-0 flex-1 py-1.5 pl-2.5 pr-1.5 text-left"
      >
        {editing ? (
          <input
            ref={titleRef}
            value={editingTitle}
            onChange={(event) => onEditingTitle(event.target.value)}
            onBlur={onCommit}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === 'Escape') onCommit();
            }}
            className="w-full rounded border border-[var(--border-strong)] bg-[var(--surface-base)] px-1 text-dense text-[var(--text-primary)] outline-none"
          />
        ) : (
          <>
            <div className="flex items-center gap-1">
              {session.pinned ? (
                <Pin className="size-2.5 shrink-0 text-[var(--accent-primary)]" strokeWidth={2} />
              ) : null}
              <span
                className={`truncate text-dense leading-snug ${
                  active ? 'font-medium text-[var(--text-primary)]' : 'text-[var(--text-secondary)]'
                }`}
              >
                {session.title}
              </span>
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-meta text-[var(--text-tertiary)]">
              <span className="tabular-nums">{timeLabel(session.updated_at)}</span>
              <span aria-hidden className="opacity-50">
                ·
              </span>
              <span className="tabular-nums">{session.message_count} 条</span>
            </div>
          </>
        )}
      </button>
      <div className="absolute right-1 top-1 flex items-center gap-px rounded bg-[var(--surface-elevated)] opacity-0 shadow-[var(--shadow-e1)] transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
        <Tooltip content={session.pinned ? '取消置顶' : '置顶'} side="top">
          <IconButton label={session.pinned ? '取消置顶' : '置顶'} onClick={onTogglePin} className="size-5">
            {session.pinned ? (
              <PinOff className="size-2.5" strokeWidth={1.7} />
            ) : (
              <Pin className="size-2.5" strokeWidth={1.7} />
            )}
          </IconButton>
        </Tooltip>
        <Tooltip content="删除会话" side="top">
          <IconButton label="删除会话" onClick={onDelete} className="size-5">
            <Trash2 className="size-2.5" strokeWidth={1.7} />
          </IconButton>
        </Tooltip>
      </div>
    </div>
  );
};
