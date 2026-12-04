import { A2uiSurfaceRenderer, useA2uiStore } from '@cbr-maw/a2ui-react';
import type { AgentMessage } from '@cbr-maw/contracts';
import { Badge, IconButton, Spinner, Textarea, Tooltip } from '@cbr-maw/design-system';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { gsap } from 'gsap';
import { ChevronDown, Maximize2, PanelRightClose, Send, Square, X } from 'lucide-react';
import type React from 'react';
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchAgentSession,
  fetchMonitor,
  streamAgentChat,
  submitA2uiAction,
  triggerIntraday,
  triggerKbIndex,
  triggerSweep,
} from '../../lib/api';
import { getScrollTop, makeScrollKey, setScrollTop } from '../../lib/scrollMemory';
import { isSpace, SPACE_META } from '../../lib/spaces';
import { useResizableWidth } from '../../lib/useResizableWidth';
import { useAgentSessionStore } from '../../store/agentSession';
import { useCaseStore } from '../../store/case';
import { usePageContextStore } from '../../store/pageContext';
import { useUiStore } from '../../store/ui';
import { AssistantContent } from './AssistantContent';
import type { OpenUiAction } from './openui';
import { SuggestionChips } from './SuggestionChips';
import { usePageSuggestions } from './usePageSuggestions';

/**
 * 右侧 AI 侧舱。
 *
 * 会话切换在左侧会话栏完成，这里只跟随当前会话；上下文来自主画面登记的事实。
 * 底部输入区是浮在对话之上的毛玻璃层，消息从它下面滚过。
 */

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

function eventTone(level: string): string {
  if (level === 'danger' || level === 'critical') return 'bg-[var(--danger-solid)]';
  if (level === 'warn' || level === 'warning') return 'bg-[var(--warn-solid)]';
  if (level === 'info') return 'bg-[var(--info-solid)]';
  return 'bg-[var(--idle-solid)]';
}

export const AiDock: React.FC = () => {
  const open = useUiStore((s) => s.aiDockOpen);
  const setOpen = useUiStore((s) => s.setAiDockOpen);
  const currentCard = useCaseStore((s) => s.currentCard);
  const asOf = useCaseStore((s) => s.asOf);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const space = pathname.replace(/^\//, '');
  const page = usePageContextStore((s) => s);

  const sessionId = useAgentSessionStore((s) => s.activeSessionId);
  const [turns, setTurns] = useState<AgentMessage[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [dismissedEvent, setDismissedEvent] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const applyA2ui = useA2uiStore((s) => s.applyMessage);
  const abortRef = useRef<AbortController | null>(null);
  const loadedRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const eventRef = useRef<HTMLDivElement>(null);
  const turnsCountRef = useRef(0);
  const prevTurnsRef = useRef(0);
  const hasRenderedRef = useRef(false);
  const [listHidden, setListHidden] = useState(false);
  const dockInnerRef = useRef<HTMLDivElement>(null);
  const pendingRestoreRef = useRef<string | null>(null);
  const displayedSessionRef = useRef<string | null>(null);
  const saveFrameRef = useRef<number>(0);
  const panel = useResizableWidth('cbr_ai_dock_width', { defaultWidth: 372, min: 320, max: 640 });

  const monitorQuery = useQuery({
    queryKey: ['monitor'],
    queryFn: fetchMonitor,
    enabled: open,
    staleTime: 30_000,
    refetchInterval: open ? 60_000 : false,
  });

  const fallback = useMemo(() => {
    const label = isSpace(space) ? SPACE_META[space].label : '工作台';
    if (currentCard) {
      return {
        space: space || 'investigation',
        title: `研判 ${currentCard.run_id.slice(-8)}`,
        facts: [
          { label: '定级', value: currentCard.risk_level },
          {
            label: 'CFSI',
            value: typeof currentCard.cfsi_value === 'number' ? currentCard.cfsi_value.toFixed(1) : '—',
          },
          { label: '冲突', value: String(currentCard.verification.unresolved_conflicts) },
        ],
      };
    }
    return { space, title: label, facts: [{ label: '时点', value: shortDate(asOf) }] };
  }, [currentCard, asOf, space]);

  const context = page.space === space && page.facts.length > 0 ? page : fallback;
  const visibleFacts = context.facts.filter((fact) => fact.value && fact.value !== '—');
  const contextLine = [
    context.title,
    ...visibleFacts.slice(0, 3).map((fact) => `${fact.label} ${fact.value}`),
  ]
    .filter(Boolean)
    .join(' · ');
  const suggestions = usePageSuggestions({
    asOf,
    context,
    contextCard: currentCard,
    enabled: open && space !== 'ai',
  });

  const latestEvent = monitorQuery.data?.events?.find(
    (event) => event.ts !== dismissedEvent && event.level !== 'info',
  );

  // 系统提示（监测事件）出现时做一次克制的高层显影，不做位移堆叠。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 事件时间戳变化即视为“有新提示”。
  useEffect(() => {
    const el = eventRef.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo(
      el,
      { opacity: 0, y: -3 },
      { opacity: 1, y: 0, duration: 0.18, ease: 'power2.out', clearProps: 'transform,opacity' },
    );
  }, [latestEvent?.ts]);

  // 跟随左侧会话栏的当前会话；切换后重新载入消息。
  useEffect(() => {
    if (!open || !sessionId) {
      if (!sessionId) setTurns([]);
      return;
    }
    if (loadedRef.current === sessionId) return;
    loadedRef.current = sessionId;
    void fetchAgentSession(sessionId)
      .then((detail) => {
        // 切会话属于低优先级更新，用 transition 让输入与滚动保持跟手，减少掉帧。
        displayedSessionRef.current = sessionId;
        // 只在「屏幕上已有内容、且新会话也有内容」时才做换页显影；
        // 首次打开或空会话不隐藏，避免空白与卡在透明的风险。
        if (hasRenderedRef.current && detail.messages.length > 0) {
          setListHidden(true);
        }
        startTransition(() => setTurns(detail.messages));
        // 内容就位后的下一个 effect 负责把该会话上次的滚动位置还原。
        pendingRestoreRef.current = sessionId;
      })
      .catch(() => undefined);
  }, [open, sessionId]);

  // 全屏工作台本身就是 AI 界面，侧舱不再叠加；只隐藏，不改开合状态，
  // 从 /ai 返回时仍然保持用户上次的选择。
  const onAiStage = space === 'ai';

  // 记录是否已有内容渲染过：只有内容替换时才做换页显影。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 以条数变化作为“已有内容”的信号。
  useEffect(() => {
    if (turns.length > 0) hasRenderedRef.current = true;
  }, [turns.length]);

  // 安全兜底：列表不允许长期停在透明状态（否则新对话内容会消失到刷新）。
  useEffect(() => {
    if (!listHidden) return;
    const timer = window.setTimeout(() => setListHidden(false), 800);
    return () => window.clearTimeout(timer);
  }, [listHidden]);

  // 滚动策略：切会话时还原该会话上次的位置；同一会话内仅在
  // 正在生成或本来就在底部时跟随新消息，避免每次切会话都被拽到底。
  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId 只用于比对待还原会话。
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // 只有「条数确实变多」（新消息）才允许自动跟随；
    // 切会话带来的整段替换、或卡片等引起的重渲染不再把视图拽到底。
    const appended = turns.length > prevTurnsRef.current;
    prevTurnsRef.current = turns.length;
    if (pendingRestoreRef.current === sessionId) {
      pendingRestoreRef.current = null;
      const key = makeScrollKey('dock', sessionId);
      const saved = key ? getScrollTop(key) : null;
      requestAnimationFrame(() => {
        el.scrollTop = saved ?? el.scrollHeight;
        // 先定位、后显影：由隐藏状态切回可见，CSS 过渡完成淡入。
        setListHidden(false);
      });
      return;
    }
    // 非换页路径下确保列表可见（自愈）。
    setListHidden(false);
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (busy || (appended && nearBottom)) {
      el.scrollTo({ top: el.scrollHeight, behavior: busy ? 'auto' : 'smooth' });
    }
  }, [turns, busy]);

  // 滚动时按帧节流写入该会话的位置。
  const handleScroll = useCallback(() => {
    const key = makeScrollKey('dock', sessionId);
    // 内容还没切换到该会话前，旧内容产生的滚动事件不能写进新会话的记忆。
    if (!key || displayedSessionRef.current !== sessionId || saveFrameRef.current) return;
    saveFrameRef.current = requestAnimationFrame(() => {
      saveFrameRef.current = 0;
      const el = scrollRef.current;
      if (el) setScrollTop(key, el.scrollTop);
    });
  }, [sessionId]);

  useEffect(
    () => () => {
      if (saveFrameRef.current) cancelAnimationFrame(saveFrameRef.current);
    },
    [],
  );

  // 新消息入场：只在「逐条追加」时给最后一条做一次轻微显影；
  // 切换会话是整段批量替换，不播放逐条动画，否则会闪。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 以长度变化作为“有新消息”的触发信号。
  useEffect(() => {
    const prev = turnsCountRef.current;
    turnsCountRef.current = turns.length;
    if (prev === 0 || turns.length - prev !== 1) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const list = messageListRef.current;
    const last = list?.lastElementChild as HTMLElement | null;
    if (!last) return;
    gsap.fromTo(
      last,
      { opacity: 0, y: 6 },
      { opacity: 1, y: 0, duration: 0.2, ease: 'power2.out', clearProps: 'transform,opacity' },
    );
  }, [turns.length]);

  const appendDelta = (messageId: string, delta: string) =>
    setTurns((prev) => prev.map((m) => (m.id === messageId ? { ...m, content: m.content + delta } : m)));

  const appendNote = (content: string) =>
    setTurns((prev) => [
      ...prev,
      {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
        session_id: sessionId ?? 'pending',
        role: 'assistant',
        content,
        created_at: new Date().toISOString(),
        citations: [],
        tools: [],
        surface_ids: [],
      },
    ]);

  const send = async (text?: string) => {
    const question = (text ?? input).trim();
    if (!question || busy) return;
    if (!text) setInput('');
    setError(null);

    const history = turns.filter((m) => m.content.trim()).map((m) => ({ role: m.role, content: m.content }));
    const userMessage: AgentMessage = {
      id: `u_${Date.now()}`,
      session_id: sessionId ?? 'pending',
      role: 'user',
      content: question,
      created_at: new Date().toISOString(),
      citations: [],
      tools: [],
      surface_ids: [],
    };
    const placeholder: AgentMessage = {
      id: `a_${Date.now()}`,
      session_id: sessionId ?? 'pending',
      role: 'assistant',
      content: '',
      created_at: new Date().toISOString(),
      citations: [],
      tools: [],
      surface_ids: [],
    };
    setTurns((prev) => [...prev, userMessage, placeholder]);

    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    try {
      await streamAgentChat({
        sessionId: sessionId ?? undefined,
        question,
        contextCard: currentCard,
        asOf,
        pageContext: {
          space: context.space,
          title: context.title,
          facts: visibleFacts,
        },
        history,
        signal: controller.signal,
        onSession: (session) => {
          if (session.id !== sessionId) {
            useAgentSessionStore.getState().setActiveSessionId(session.id);
            loadedRef.current = session.id;
          }
          void queryClient.invalidateQueries({ queryKey: ['agent-sessions'] });
        },
        onTool: () => undefined,
        onDelta: (delta) => appendDelta(placeholder.id, delta),
        onA2ui: (message) => applyA2ui(message),
        onDone: ({ message, session }) => {
          setTurns((prev) => prev.map((m) => (m.id === placeholder.id ? message : m)));
          if (session.id !== sessionId) {
            useAgentSessionStore.getState().setActiveSessionId(session.id);
            loadedRef.current = session.id;
          }
          void queryClient.invalidateQueries({ queryKey: ['agent-sessions'] });
        },
        onError: (msg) => setError(msg),
      });
    } catch (err) {
      if (controller.signal.aborted) setError('已停止。');
      else setError(err instanceof Error ? err.message : String(err));
    } finally {
      abortRef.current = null;
      setBusy(false);
    }
  };

  const stop = () => abortRef.current?.abort();

  const expand = () => {
    // 不改侧舱开合状态：/ai 本来就会隐藏侧舱，返回时仍保持原样，
    // 全屏页自带淡入，切过去不会像整块布局被硬替换。
    void navigate({ to: '/$space', params: { space: 'ai' }, search: {} });
  };

  const runAction = async (action: OpenUiAction) => {
    if (busyAction) return;
    if (action === 'open_situation' || action === 'open_library' || action === 'open_doctor') {
      const target =
        action === 'open_situation' ? 'situation' : action === 'open_library' ? 'library' : 'doctor';
      setOpen(false);
      void navigate({ to: '/$space', params: { space: target }, search: {} });
      return;
    }

    setBusyAction(action);
    try {
      if (action === 'sweep') {
        const result = await triggerSweep();
        appendNote(result.ran ? '巡检已执行。' : `巡检未执行：${result.reason || '条件未满足'}。`);
        void queryClient.invalidateQueries({ queryKey: ['monitor'] });
        void queryClient.invalidateQueries({ queryKey: ['situation-overview'] });
      } else if (action === 'intraday') {
        const result = await triggerIntraday();
        appendNote(
          result.ran
            ? result.escalated
              ? '盘中巡检已执行，并触发升级。'
              : '盘中巡检已执行。'
            : `盘中巡检未执行：${result.reason || '条件未满足'}。`,
        );
        void queryClient.invalidateQueries({ queryKey: ['monitor'] });
        void queryClient.invalidateQueries({ queryKey: ['situation-overview'] });
      } else if (action === 'reindex') {
        const result = await triggerKbIndex(true);
        appendNote(result.ok ? '知识库索引已更新。' : `索引失败：${result.error ?? '未知原因'}。`);
        void queryClient.invalidateQueries({ queryKey: ['library-sources'] });
      }
    } catch (err) {
      appendNote(`动作失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  if (onAiStage) return null;

  return (
    <aside
      aria-label="AI 工作台"
      aria-hidden={!open}
      inert={!open}
      className={`relative flex shrink-0 flex-col overflow-hidden ${
        panel.dragging
          ? 'transition-none'
          : 'transition-[width] duration-[var(--dur-slow)] ease-[var(--ease-out)]'
      }`}
      style={{ width: open ? panel.width : 0 }}
    >
      <hr
        aria-label="调整工作台宽度"
        aria-orientation="vertical"
        {...panel.handleProps}
        className={`absolute top-0 left-0 z-20 h-full w-3 cursor-col-resize touch-none border-y-0 border-r-0 border-l-2 transition-[border-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] focus-visible:outline-none ${
          panel.dragging
            ? 'border-[var(--accent-primary)]'
            : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
        }`}
      />
      <div
        ref={dockInnerRef}
        className={`relative flex h-full flex-col transition-[opacity,transform] duration-[var(--dur-slow)] ease-[var(--ease-out)] ${
          open ? 'translate-x-0 opacity-100' : 'translate-x-3 opacity-0'
        }`}
        style={{ width: panel.width }}
      >
        <header className="shrink-0">
          <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="text-dense font-medium text-[var(--text-primary)]">工作台</span>
              {busy ? (
                <span className="inline-flex items-center gap-1 text-meta text-[var(--text-tertiary)]">
                  <span className="size-1 animate-pulse rounded-full bg-[var(--accent-primary)]" />
                  生成中
                </span>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <Tooltip content="全屏" side="left">
                <IconButton label="全屏" onClick={expand}>
                  <Maximize2 className="size-3.5" strokeWidth={1.7} />
                </IconButton>
              </Tooltip>
              <Tooltip content="收起" side="left">
                <IconButton label="收起" onClick={() => setOpen(false)}>
                  <PanelRightClose className="size-4" strokeWidth={1.6} />
                </IconButton>
              </Tooltip>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setContextOpen((value) => !value)}
            aria-expanded={contextOpen}
            className="flex w-full items-center gap-1.5 px-3 pb-2 pt-0.5 text-left"
          >
            <span className="min-w-0 flex-1 truncate text-meta text-[var(--text-tertiary)]">
              {contextLine}
            </span>
            <ChevronDown
              className={`size-3 shrink-0 text-[var(--text-tertiary)] transition-transform duration-[var(--dur-base)] ease-[var(--ease-out)] ${
                contextOpen ? 'rotate-180' : ''
              }`}
              strokeWidth={1.7}
            />
          </button>
          <div
            className={`grid border-b border-[var(--border-subtle)] transition-[grid-template-rows] duration-[var(--dur-base)] ease-[var(--ease-out)] ${
              contextOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
            }`}
          >
            <div className="overflow-hidden">
              <dl className="space-y-1 px-3 py-2">
                <div className="flex items-center justify-between gap-3">
                  <dt className="text-meta text-[var(--text-tertiary)]">页面</dt>
                  <dd className="truncate text-meta text-[var(--text-secondary)]">{context.title}</dd>
                </div>
                {context.facts.map((fact) => (
                  <div key={fact.label} className="flex items-center justify-between gap-3">
                    <dt className="text-meta text-[var(--text-tertiary)]">{fact.label}</dt>
                    <dd className="truncate font-mono-code text-meta text-[var(--text-secondary)]">
                      {fact.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            onScroll={handleScroll}
            className="scrollbar-on-hover min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-3"
          >
            {turns.length === 0 ? (
              <div className="space-y-1.5 px-1 py-1">
                <div className="text-meta text-[var(--text-tertiary)]">当前页面</div>
                <div className="text-dense text-[var(--text-primary)]">{context.title}</div>
                <dl className="space-y-1 pt-1">
                  {visibleFacts.map((fact) => (
                    <div key={fact.label} className="flex items-baseline justify-between gap-3">
                      <dt className="shrink-0 text-meta text-[var(--text-tertiary)]">{fact.label}</dt>
                      <dd className="truncate font-mono-code text-meta text-[var(--text-secondary)]">
                        {fact.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            ) : (
              <div
                ref={messageListRef}
                className={`space-y-3 transition-opacity duration-300 ease-[var(--ease-out)] ${
                  listHidden ? 'opacity-0' : 'opacity-100'
                }`}
              >
                {turns.map((turn, index) =>
                  turn.role === 'user' ? (
                    <div
                      key={turn.id}
                      className="ml-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5 text-dense leading-relaxed text-[var(--text-primary)]"
                    >
                      {turn.content}
                    </div>
                  ) : (
                    <div key={turn.id} className="mr-1">
                      <AssistantContent
                        text={turn.content}
                        streaming={busy && index === turns.length - 1}
                        onAction={(action) => void runAction(action)}
                        busyAction={busyAction}
                      />
                      {turn.surface_ids?.map((id) => (
                        <div key={id} className="mt-2">
                          <A2uiSurfaces surfaceId={id} onDone={(label) => appendNote(label)} />
                        </div>
                      ))}
                      {turn.citations.length ? (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {turn.citations.slice(0, 3).map((citation) => (
                            <Badge
                              key={citation.id}
                              tone={
                                citation.kind === 'memory'
                                  ? 'accent'
                                  : citation.kind === 'kb'
                                    ? 'info'
                                    : 'neutral'
                              }
                            >
                              {citation.kind === 'memory' ? '记忆' : citation.kind === 'kb' ? '知识' : '研判'}
                              ·{citation.title.slice(0, 14)}
                            </Badge>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ),
                )}
                {error ? (
                  <p className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5 py-1.5 text-meta leading-relaxed text-[var(--text-secondary)]">
                    {error}
                  </p>
                ) : null}
              </div>
            )}
          </div>

          <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-base)]/55 px-2 pb-2 pt-1.5 backdrop-blur-xl">
            {latestEvent ? (
              <div
                ref={eventRef}
                className="mb-1.5 flex items-start gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)]/70 px-2 py-1.5"
              >
                <span
                  aria-hidden
                  className={`mt-1.5 size-1.5 shrink-0 rounded-full ${eventTone(latestEvent.level)}`}
                />
                <button
                  type="button"
                  onClick={() => void send(`监测里「${latestEvent.title}」这条，对当前判断意味着什么？`)}
                  className="min-w-0 flex-1 text-left"
                >
                  <span className="block truncate text-meta text-[var(--text-secondary)]">
                    {latestEvent.title}
                  </span>
                  <span className="block truncate text-meta text-[var(--text-tertiary)]">
                    {latestEvent.body}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label="忽略这条监测"
                  onClick={() => setDismissedEvent(latestEvent.ts)}
                  className="shrink-0 rounded p-0.5 text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-primary)]"
                >
                  <X className="size-3" strokeWidth={1.8} />
                </button>
              </div>
            ) : null}

            {turns.length === 0 ? (
              <SuggestionChips
                questions={suggestions.questions}
                loading={suggestions.loading}
                onPick={(question) => void send(question)}
                disabled={busy}
                className="mb-1.5 px-0.5"
              />
            ) : null}

            <div className="flex items-end gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--surface-inset)]/80 p-1.5 transition-colors focus-within:border-[var(--border-strong)] focus-within:ring-1 focus-within:ring-[var(--focus-ring)]">
              <Textarea
                value={input}
                onChange={(event) => setInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void send();
                  }
                }}
                rows={2}
                aria-label="向工作台提问"
                placeholder="问当前页面…"
                className="min-h-9 border-0 bg-transparent p-1 text-dense focus-visible:outline-none"
              />
              {busy ? (
                <IconButton label="停止生成" tone="danger" onClick={stop}>
                  <Square className="size-3" strokeWidth={2} />
                </IconButton>
              ) : (
                <IconButton
                  label="发送"
                  onClick={() => void send()}
                  disabled={!input.trim()}
                  className="bg-[var(--accent-primary)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] hover:text-[var(--accent-ink)] disabled:opacity-40"
                >
                  <Send className="size-3.5" strokeWidth={1.8} />
                </IconButton>
              )}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};

/** A2UI 是旧协议的回退展示；动作结果只回一行事实，不展示幂等键。 */
const A2uiSurfaces: React.FC<{ surfaceId: string; onDone: (label: string) => void }> = ({
  surfaceId,
  onDone,
}) => {
  const [pending, setPending] = useState(false);
  const surfaceRef = useRef<HTMLDivElement>(null);
  // 结构化卡片是动态生成的，出现时做一次克制显影，避免整块硬切入。
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.fromTo(
      el,
      { opacity: 0, y: 6 },
      { opacity: 1, y: 0, duration: 0.22, ease: 'power2.out', clearProps: 'transform,opacity' },
    );
  }, []);
  return (
    <div ref={surfaceRef}>
      {pending ? <Spinner className="mb-1 size-3" /> : null}
      <A2uiRendererBridge
        surfaceId={surfaceId}
        onAction={async (actionId, key) => {
          setPending(true);
          try {
            await submitA2uiAction(actionId, key);
            onDone(`动作已执行：${actionId}`);
          } finally {
            setPending(false);
          }
        }}
      />
    </div>
  );
};

const A2uiRendererBridge: React.FC<{
  surfaceId: string;
  onAction: (actionId: string, key: string) => Promise<void>;
}> = ({ surfaceId, onAction }) => <A2uiSurfaceRenderer surfaceId={surfaceId} onAction={onAction} />;
