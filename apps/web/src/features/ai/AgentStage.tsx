import { A2uiSurfaceRenderer, useA2uiStore } from '@cbr-maw/a2ui-react';
import type { AgentMessage, AgentToolTrace } from '@cbr-maw/contracts';
import { Badge, IconButton, Spinner, Tooltip } from '@cbr-maw/design-system';
import { Attachment01Icon, ChartLineData01Icon, File02Icon, Globe02Icon } from '@hugeicons/core-free-icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { gsap } from 'gsap';
import { Database, FileText, PanelRight, PanelRightClose } from 'lucide-react';
import type React from 'react';
import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AgentPromptBar } from '../../components/AgentPromptBar';
import type {
  PromptBarCommand,
  PromptBarModel,
  PromptBarSendDetail,
  PromptBarSource,
} from '../../components/PromptBar';
import { SituationSpecularButton } from '../../components/SituationSpecularButton';
import {
  type AgentDreamResponse,
  fetchAgentMemory,
  fetchAgentRuntime,
  fetchAgentSession,
  fetchAgentSessions,
  runAgentDream,
  streamAgentChat,
  submitA2uiAction,
  triggerIntraday,
  triggerKbIndex,
  triggerSweep,
  uploadDroppedFile,
} from '../../lib/api';
import { getScrollTop, makeScrollKey, setScrollTop } from '../../lib/scrollMemory';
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
 * AI 工作台（全屏）。
 *
 * 会话切换统一在左侧栏完成，这里只跟随当前会话；右侧「过程」抽屉按需展开。
 * 输入区浮在对话之上，透明毛玻璃，不挤占正文高度。
 */

const PROMPT_COMMANDS: PromptBarCommand[] = [
  { key: 'summary', name: '/总结', description: '汇总当前上下文的风险结论与关键证据' },
  { key: 'sweep', name: '/巡检', description: '立即触发一次跨市场风险巡检' },
  { key: 'intraday', name: '/盘中', description: '执行盘中快速监测与升级检查' },
  { key: 'dream', name: '/复盘', description: '运行 120 个交易日历史预警复盘' },
  { key: 'reindex', name: '/索引', description: '刷新本地知识库文档索引' },
];

function newLocalId(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

const ToolRow: React.FC<{ trace: AgentToolTrace }> = ({ trace }) => (
  <div className="flex items-start gap-2 border-t border-[var(--border-subtle)] py-1.5 first:border-t-0">
    <span
      aria-hidden
      className={`mt-1.5 size-1.5 shrink-0 rounded-full ${
        trace.status === 'ok'
          ? 'bg-[var(--ok-solid)]'
          : trace.status === 'error'
            ? 'bg-[var(--danger-solid)]'
            : 'bg-[var(--idle-solid)]'
      }`}
    />
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-meta font-medium text-[var(--text-primary)]">{trace.label}</span>
        <span className="shrink-0 font-mono-code text-meta text-[var(--text-tertiary)]">
          {trace.latency_ms}ms
        </span>
      </div>
      <div className="truncate text-meta text-[var(--text-tertiary)]" title={trace.summary}>
        {trace.summary}
      </div>
    </div>
  </div>
);

export const AgentStage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentCard = useCaseStore((s) => s.currentCard);
  const asOf = useCaseStore((s) => s.asOf);
  const page = usePageContextStore((s) => s);
  const applyA2ui = useA2uiStore((s) => s.applyMessage);
  const sessionId = useAgentSessionStore((s) => s.activeSessionId);
  const setActiveSessionId = useAgentSessionStore((s) => s.setActiveSessionId);

  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [liveTools, setLiveTools] = useState<AgentToolTrace[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dream, setDream] = useState<AgentDreamResponse | null>(null);
  const [dreamBusy, setDreamBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const drawerOpen = useUiStore((s) => s.processDrawerOpen);
  const setDrawerOpen = useUiStore((s) => s.setProcessDrawerOpen);
  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachResolverRef = useRef<((name: string | undefined) => void) | null>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const lastCountRef = useRef(0);
  const prevMessagesRef = useRef(0);
  const hasRenderedRef = useRef(false);
  const [listHidden, setListHidden] = useState(false);
  const pendingRestoreRef = useRef<string | null>(null);
  const displayedSessionRef = useRef<string | null>(null);
  const saveFrameRef = useRef<number>(0);
  const drawerPanel = useResizableWidth('cbr_process_drawer_width', {
    defaultWidth: 300,
    min: 260,
    max: 560,
  });

  const sessionsQuery = useQuery({ queryKey: ['agent-sessions'], queryFn: fetchAgentSessions });
  const detailQuery = useQuery({
    queryKey: ['agent-session', sessionId],
    queryFn: () => fetchAgentSession(sessionId as string),
    enabled: Boolean(sessionId),
  });
  const memoryQuery = useQuery({
    queryKey: ['agent-memory', asOf],
    queryFn: () => fetchAgentMemory('跨境金融风险', asOf, 6),
    enabled: drawerOpen,
    staleTime: 60_000,
  });
  const runtimeQuery = useQuery({
    queryKey: ['agent-runtime'],
    queryFn: fetchAgentRuntime,
    staleTime: 60_000,
  });

  const sessions = sessionsQuery.data ?? [];
  const activeSession = sessions.find((s) => s.id === sessionId) ?? detailQuery.data?.session ?? null;

  const context = useMemo(() => {
    if (page.facts.length > 0) return page;
    if (currentCard) {
      return {
        space: 'investigation',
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
    return { space: '', title: '工作台', facts: [] };
  }, [page, currentCard]);

  const visibleFacts = context.facts.filter((fact) => fact.value && fact.value !== '—');
  const contextLine = [
    context.title,
    ...visibleFacts.slice(0, 3).map((fact) => `${fact.label} ${fact.value}`),
  ]
    .filter(Boolean)
    .join(' · ');
  const suggestions = usePageSuggestions({ asOf, context, contextCard: currentCard });

  // 没有会话时落到最近一段，避免空白工作台。
  useEffect(() => {
    if (!sessionId && sessions.length > 0) setActiveSessionId(sessions[0].id);
  }, [sessionId, sessions, setActiveSessionId]);

  // 切换会话时载入历史；生成过程中不覆盖流式内容。
  // biome-ignore lint/correctness/useExhaustiveDependencies: busy 刻意不加入依赖，避免打断流式回答。
  useEffect(() => {
    if (detailQuery.data && !busy) {
      // 切会话属于低优先级更新，用 transition 保持滚动与输入跟手，减少掉帧。
      displayedSessionRef.current = sessionId;
      // 只在「屏幕上已有内容、且新会话也有内容」时才做换页显影；
      // 首次进入或空会话不隐藏，避免出现空白与卡在透明的风险。
      if (hasRenderedRef.current && detailQuery.data.messages.length > 0) {
        setListHidden(true);
      }
      startTransition(() => setMessages(detailQuery.data.messages));
      setLiveTools([]);
      setError(null);
      // 内容就位后还原该会话上次的滚动位置。
      pendingRestoreRef.current = sessionId;
    }
  }, [detailQuery.dataUpdatedAt]);

  useEffect(() => {
    if (!stageRef.current) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    // 只做极轻微的缩放就位，不做透明度：进入全屏应立即看到内容，
    // 不能先空白几百毫秒再淡入。
    const ctx = gsap.context(() => {
      gsap.fromTo(
        stageRef.current,
        { scale: 0.996 },
        { scale: 1, duration: 0.18, ease: 'power2.out', clearProps: 'transform' },
      );
    });
    return () => ctx.revert();
  }, []);

  // 记录是否已有内容渲染过：只有内容替换时才做换页显影。
  useEffect(() => {
    if (messages.length > 0) hasRenderedRef.current = true;
  }, [messages.length]);

  // 安全兜底：任何情况下不允许列表长期停在透明状态。
  useEffect(() => {
    if (!listHidden) return;
    const timer = window.setTimeout(() => setListHidden(false), 800);
    return () => window.clearTimeout(timer);
  }, [listHidden]);

  // 滚动策略：切会话时还原该会话上次的位置；同一会话内仅在
  // 正在生成或本来就在底部时跟随新消息。
  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId 只用于比对待还原会话。
  useEffect(() => {
    const el = threadRef.current;
    if (!el) return;
    // 只有条数确实变多（新消息）才自动跟随；整段替换不拽到底。
    const appended = messages.length > prevMessagesRef.current;
    prevMessagesRef.current = messages.length;
    if (pendingRestoreRef.current === sessionId) {
      pendingRestoreRef.current = null;
      const key = makeScrollKey('stage', sessionId);
      const saved = key ? getScrollTop(key) : null;
      requestAnimationFrame(() => {
        el.scrollTop = saved ?? el.scrollHeight;
        // 先定位、后显影：由隐藏状态切回可见，CSS 过渡完成淡入。
        setListHidden(false);
      });
      return;
    }
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    // 非换页路径下确保列表是可见的（自愈）。
    setListHidden(false);
    if (busy || (appended && nearBottom)) {
      el.scrollTo({ top: el.scrollHeight, behavior: busy ? 'auto' : 'smooth' });
    }
  }, [messages, busy]);

  // 新消息入场：只在「逐条追加」时给最后一条做轻微显影，
  // 批量载入历史（长度跳跃）不逐条播动画，避免整屏乱动。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 以长度变化作为“有新消息”的触发信号。
  useEffect(() => {
    const prev = lastCountRef.current;
    lastCountRef.current = messages.length;
    if (prev === 0 || messages.length - prev !== 1) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const last = messageListRef.current?.lastElementChild as HTMLElement | null;
    if (!last) return;
    gsap.fromTo(
      last,
      { opacity: 0, y: 6 },
      { opacity: 1, y: 0, duration: 0.2, ease: 'power2.out', clearProps: 'transform,opacity' },
    );
  }, [messages.length]);

  const lastAssistant = useMemo(
    () => [...messages].reverse().find((m) => m.role === 'assistant' && m.content.trim()),
    [messages],
  );
  const toolsShown = busy ? liveTools : (lastAssistant?.tools ?? []);
  const citationsShown = lastAssistant?.citations ?? [];
  const usage = lastAssistant?.usage ?? null;

  const runDream = async () => {
    setDreamBusy(true);
    try {
      const res = await runAgentDream({
        as_of: asOf,
        session_id: sessionId ?? undefined,
        lookback_days: 120,
        horizon: 20,
      });
      setDream(res);
    } finally {
      setDreamBusy(false);
    }
  };

  const appendNote = (content: string) =>
    setMessages((prev) => [
      ...prev,
      {
        id: newLocalId('note'),
        session_id: sessionId ?? 'pending',
        role: 'assistant',
        content,
        created_at: new Date().toISOString(),
        citations: [],
        tools: [],
        surface_ids: [],
      },
    ]);

  const runAction = async (action: OpenUiAction) => {
    if (busyAction) return;
    if (action === 'open_situation' || action === 'open_library' || action === 'open_doctor') {
      const target =
        action === 'open_situation' ? 'situation' : action === 'open_library' ? 'library' : 'doctor';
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

  const send = async (raw: string) => {
    const question = raw.trim();
    if (!question || busy) return;
    setError(null);
    setDream(null);

    const history = messages
      .filter((m) => m.content.trim())
      .map((m) => ({ role: m.role, content: m.content }));
    const userMessage: AgentMessage = {
      id: newLocalId('u'),
      session_id: sessionId ?? 'pending',
      role: 'user',
      content: question,
      created_at: new Date().toISOString(),
      citations: [],
      tools: [],
      surface_ids: [],
    };
    const placeholder: AgentMessage = {
      id: newLocalId('a'),
      session_id: sessionId ?? 'pending',
      role: 'assistant',
      content: '',
      created_at: new Date().toISOString(),
      citations: [],
      tools: [],
      surface_ids: [],
    };
    setMessages((prev) => [...prev, userMessage, placeholder]);
    setLiveTools([]);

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
          if (session.id !== sessionId) setActiveSessionId(session.id);
          void queryClient.invalidateQueries({ queryKey: ['agent-sessions'] });
        },
        onTool: (trace) => setLiveTools((prev) => [...prev, trace]),
        onDelta: (delta) =>
          setMessages((prev) =>
            prev.map((m) => (m.id === placeholder.id ? { ...m, content: m.content + delta } : m)),
          ),
        onA2ui: (msg) => applyA2ui(msg),
        onDone: ({ message, session }) => {
          setMessages((prev) => prev.map((m) => (m.id === placeholder.id ? message : m)));
          if (session.id !== sessionId) setActiveSessionId(session.id);
          void queryClient.invalidateQueries({ queryKey: ['agent-sessions'] });
          void queryClient.invalidateQueries({ queryKey: ['agent-session', session.id] });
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

  const models = useMemo<PromptBarModel[]>(() => {
    const m = runtimeQuery.data?.model;
    if (!m) return [];
    return [{ key: m, name: m, tag: runtimeQuery.data?.harness === 'pi' ? 'Agent' : '内置' }];
  }, [runtimeQuery.data]);

  const sources = useMemo<PromptBarSource[]>(
    () => [
      {
        key: 'files',
        name: '上传资料文件',
        description: '导入 CSV / Excel / PDF 至资料库',
        icon: Attachment01Icon,
        attach: true,
      },
      {
        key: 'situation',
        name: '市场态势',
        description: '引用当前 CFSI 与六维压力数据',
        icon: ChartLineData01Icon,
      },
      {
        key: 'investigation',
        name: '当前研判',
        description: currentCard ? `研判 #${currentCard.run_id.slice(-8)}` : '引用最近协同研判结论',
        icon: File02Icon,
      },
      {
        key: 'memory',
        name: '案例记忆',
        description: '检索历史危机与知识库片段',
        icon: Globe02Icon,
      },
    ],
    [currentCard],
  );

  const handleAttach = () =>
    new Promise<string | undefined>((resolve) => {
      attachResolverRef.current?.(undefined);
      attachResolverRef.current = resolve;
      fileInputRef.current?.click();
    });

  useEffect(() => {
    const inputEl = fileInputRef.current;
    if (!inputEl) return undefined;
    const onCancel = () => {
      attachResolverRef.current?.(undefined);
      attachResolverRef.current = null;
    };
    inputEl.addEventListener('cancel', onCancel);
    return () => {
      inputEl.removeEventListener('cancel', onCancel);
      attachResolverRef.current?.(undefined);
      attachResolverRef.current = null;
    };
  }, []);

  const handleFilePicked = async (file: File | undefined) => {
    const resolve = attachResolverRef.current;
    attachResolverRef.current = null;
    if (!file) {
      resolve?.(undefined);
      return;
    }
    try {
      const res = await uploadDroppedFile(file);
      if (res.error) {
        setError(`资料上传失败：${res.error}`);
        resolve?.(undefined);
        return;
      }
      void queryClient.invalidateQueries({ queryKey: ['library-sources'] });
      void queryClient.invalidateQueries({ queryKey: ['agent-memory'] });
      resolve?.(file.name);
    } catch (err) {
      setError(`资料上传失败：${err instanceof Error ? err.message : String(err)}`);
      resolve?.(undefined);
    }
  };

  const handlePromptSend = (text: string, detail: PromptBarSendDetail) => {
    const trimmed = text.trim();
    if (detail.attachments.length === 0) {
      if (trimmed === '/巡检') {
        void runAction('sweep');
        return;
      }
      if (trimmed === '/盘中') {
        void runAction('intraday');
        return;
      }
      if (trimmed === '/索引') {
        void runAction('reindex');
        return;
      }
      if (trimmed === '/复盘') {
        void runDream();
        return;
      }
      if (trimmed === '/总结') {
        void send('请结合当前上下文，梳理核心风险点、关键数值指标与主要证据。');
        return;
      }
    }
    const attachNote = detail.attachments.length > 0 ? `[已附资料: ${detail.attachments.join(', ')}]\n` : '';
    const body = trimmed || '请解析并结合我刚刚上传的资料进行分析。';
    void send(`${attachNote}${body}`);
  };

  // 滚动时按帧节流写入该会话的位置。
  const handleScroll = useCallback(() => {
    const key = makeScrollKey('stage', sessionId);
    // 内容还没切换到该会话前，旧内容产生的滚动事件不能写进新会话的记忆。
    if (!key || displayedSessionRef.current !== sessionId || saveFrameRef.current) return;
    saveFrameRef.current = requestAnimationFrame(() => {
      saveFrameRef.current = 0;
      const el = threadRef.current;
      if (el) setScrollTop(key, el.scrollTop);
    });
  }, [sessionId]);

  useEffect(
    () => () => {
      if (saveFrameRef.current) cancelAnimationFrame(saveFrameRef.current);
    },
    [],
  );

  const memoryHits = memoryQuery.data?.res?.hits ?? [];
  const memoryStats = memoryQuery.data?.stats ?? {};

  return (
    <div ref={stageRef} className="flex h-full min-h-0 w-full">
      <section className="flex min-w-0 flex-1 flex-col bg-[var(--surface-sunken)]">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate text-dense font-medium text-[var(--text-primary)]">
                {activeSession?.title ?? '新会话'}
              </span>
              {busy ? (
                <span className="inline-flex shrink-0 items-center gap-1 text-meta text-[var(--text-tertiary)]">
                  <span className="size-1 animate-pulse rounded-full bg-[var(--accent-primary)]" />
                  生成中
                </span>
              ) : null}
            </div>
            <div className="truncate text-meta text-[var(--text-tertiary)]">{contextLine}</div>
          </div>
          <Tooltip content={drawerOpen ? '收起过程' : '过程'} side="bottom">
            <IconButton
              label={drawerOpen ? '收起过程' : '过程'}
              onClick={() => setDrawerOpen(!drawerOpen)}
              className={drawerOpen ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)]' : ''}
            >
              <PanelRight className="size-4" strokeWidth={1.6} />
            </IconButton>
          </Tooltip>
        </header>

        <div className="flex min-h-0 flex-1 flex-col">
          <div
            ref={threadRef}
            onScroll={handleScroll}
            className="scrollbar-on-hover min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pb-4 pt-5"
          >
            {messages.length === 0 ? (
              <div className="mx-auto max-w-[720px]">
                <div className="text-meta text-[var(--text-tertiary)]">当前上下文</div>
                <h1 className="mt-1 text-title font-semibold text-[var(--text-primary)]">{context.title}</h1>
                {context.facts.length > 0 ? (
                  <dl className="mt-4 grid grid-cols-2 gap-x-8 gap-y-2 sm:grid-cols-3">
                    {context.facts.map((fact) => (
                      <div key={fact.label} className="min-w-0">
                        <dt className="text-meta text-[var(--text-tertiary)]">{fact.label}</dt>
                        <dd className="truncate font-mono-code text-dense text-[var(--text-primary)]">
                          {fact.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </div>
            ) : (
              <div
                ref={messageListRef}
                className={`mx-auto max-w-[760px] space-y-4 transition-opacity duration-300 ease-[var(--ease-out)] ${
                  listHidden ? 'opacity-0' : 'opacity-100'
                }`}
              >
                {messages.map((message, index) => (
                  <MessageBubble
                    key={message.id}
                    message={message}
                    streaming={busy && index === messages.length - 1}
                    onAction={(action) => void runAction(action)}
                    busyAction={busyAction}
                    onSurfaceAction={(label) => appendNote(label)}
                  />
                ))}
                {error ? (
                  <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-base)] px-3 py-2 text-dense text-[var(--text-secondary)]">
                    {error}
                  </div>
                ) : null}
              </div>
            )}
          </div>

          <div className="relative z-10 shrink-0 px-6 pb-4 pt-2">
            <div className="mx-auto max-w-[760px]">
              {messages.length === 0 ? (
                <SuggestionChips
                  questions={suggestions.questions}
                  loading={suggestions.loading}
                  onPick={(question) => void send(question)}
                  disabled={busy}
                  className="mb-2"
                />
              ) : null}
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls,.pdf,.txt,.md,.json"
                className="hidden"
                aria-label="选择上传资料文件"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleFilePicked(file);
                }}
              />
              <AgentPromptBar
                placeholder="问当前页面… 输入 @ 引用上下文，/ 使用快捷指令"
                sources={sources}
                commands={PROMPT_COMMANDS}
                models={models}
                efforts={[]}
                busy={busy}
                onSend={handlePromptSend}
                onStop={stop}
                onAttach={handleAttach}
              />
            </div>
          </div>
        </div>
      </section>

      <aside
        aria-label="过程"
        aria-hidden={!drawerOpen}
        inert={!drawerOpen}
        className={`relative flex shrink-0 flex-col overflow-hidden bg-[var(--surface-base)] ${
          drawerPanel.dragging
            ? 'transition-none'
            : 'transition-[width] duration-[var(--dur-slow)] ease-[var(--ease-out)]'
        }`}
        style={{ width: drawerOpen ? drawerPanel.width : 0 }}
      >
        <hr
          aria-label="调整过程面板宽度"
          aria-orientation="vertical"
          {...drawerPanel.handleProps}
          className={`absolute top-0 left-0 z-20 h-full w-3 cursor-col-resize touch-none border-y-0 border-r-0 border-l-2 transition-[border-color] duration-[var(--dur-fast)] ease-[var(--ease-out)] focus-visible:outline-none ${
            drawerPanel.dragging
              ? 'border-[var(--accent-primary)]'
              : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
          }`}
        />
        <div
          className={`relative flex h-full flex-col transition-[opacity,transform] duration-[var(--dur-slow)] ease-[var(--ease-out)] ${
            drawerOpen ? 'translate-x-0 opacity-100' : 'translate-x-3 opacity-0'
          }`}
          style={{ width: drawerPanel.width }}
        >
          <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3">
            <span className="text-dense font-medium text-[var(--text-primary)]">过程</span>
            <IconButton label="收起过程" onClick={() => setDrawerOpen(false)}>
              <PanelRightClose className="size-4" strokeWidth={1.6} />
            </IconButton>
          </header>

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden p-3">
            <section>
              <div className="mb-1.5 text-meta text-[var(--text-tertiary)]">本次回答</div>
              <div className="grid grid-cols-2 gap-1.5">
                <MetricTile label="工具" value={usage ? String(usage.tool_calls) : '—'} />
                <MetricTile label="命中" value={usage ? String(usage.recall_hits) : '—'} />
                <MetricTile label="耗时" value={usage ? `${(usage.latency_ms / 1000).toFixed(1)}s` : '—'} />
                <MetricTile label="Token" value={usage?.total_tokens ? String(usage.total_tokens) : '—'} />
              </div>
            </section>

            <section>
              <div className="mb-1 text-meta text-[var(--text-tertiary)]">工具调用</div>
              {toolsShown.length === 0 ? (
                <p className="text-meta text-[var(--text-tertiary)]">本次没有调用。</p>
              ) : (
                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5">
                  {toolsShown.map((trace) => (
                    <ToolRow key={trace.id} trace={trace} />
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-meta text-[var(--text-tertiary)]">引用</span>
                <span className="text-meta text-[var(--text-tertiary)]">{citationsShown.length}</span>
              </div>
              {citationsShown.length === 0 ? (
                <p className="text-meta text-[var(--text-tertiary)]">本次没有引用。</p>
              ) : (
                <div className="space-y-1.5">
                  {citationsShown.slice(0, 6).map((citation) => (
                    <div
                      key={citation.id}
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5 py-2"
                    >
                      <div className="flex items-center gap-1.5">
                        <Badge
                          tone={
                            citation.kind === 'memory'
                              ? 'accent'
                              : citation.kind === 'kb'
                                ? 'info'
                                : 'neutral'
                          }
                        >
                          {citation.kind === 'memory' ? '记忆' : citation.kind === 'kb' ? '知识' : '研判'}
                        </Badge>
                        <span className="truncate text-meta font-medium text-[var(--text-primary)]">
                          {citation.title}
                        </span>
                      </div>
                      {citation.excerpt ? (
                        <p className="mt-1 line-clamp-3 text-meta leading-relaxed text-[var(--text-tertiary)]">
                          {citation.excerpt}
                        </p>
                      ) : null}
                      <div className="mt-1 flex items-center justify-between text-meta text-[var(--text-tertiary)]">
                        <span className="truncate">{citation.source}</span>
                        {typeof citation.score === 'number' ? <span>{citation.score.toFixed(2)}</span> : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-meta text-[var(--text-tertiary)]">记忆</span>
                <span className="text-meta text-[var(--text-tertiary)]">{memoryHits.length} 条</span>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5 py-2">
                <div className="flex items-center justify-between text-meta text-[var(--text-secondary)]">
                  <span>记忆条目</span>
                  <span className="font-mono-code">
                    {String(
                      (memoryStats as Record<string, unknown>).total ??
                        (memoryStats as Record<string, unknown>).count ??
                        memoryHits.length,
                    )}
                  </span>
                </div>
                <SituationSpecularButton
                  variant="ghost"
                  size="sm"
                  className="mt-1.5 w-full justify-start px-1"
                  onClick={() => void navigate({ to: '/$space', params: { space: 'library' }, search: {} })}
                >
                  <Database className="size-3.5" strokeWidth={1.7} />
                  在资料库中查看
                </SituationSpecularButton>
              </div>
            </section>

            <section>
              <div className="mb-1 flex items-center justify-between">
                <span className="text-meta text-[var(--text-tertiary)]">复盘</span>
                {dreamBusy ? <Spinner className="size-3" /> : null}
              </div>
              {dream ? (
                dream.ok ? (
                  <div className="space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5 py-2">
                    <DreamMetric label="精确率" value={readPerf(dream, 'precision')} />
                    <DreamMetric label="召回率" value={readPerf(dream, 'recall')} />
                    <DreamMetric label="提升度" value={readPerf(dream, 'lift')} />
                    <DreamMetric label="复盘样本" value={String(dream.cases ?? 0)} />
                    {dream.backfilled_days ? (
                      <DreamMetric label="回填信号" value={`${dream.backfilled_days} 个交易日`} />
                    ) : null}
                    {dream.limitations?.length ? (
                      <p className="pt-1 text-meta leading-relaxed text-[var(--text-tertiary)]">
                        {dream.limitations[0]}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-meta leading-relaxed text-[var(--text-tertiary)]">
                    {dream.error ?? '没有足够的历史样本。'}
                  </p>
                )
              ) : (
                <div className="space-y-1.5">
                  <p className="text-meta leading-relaxed text-[var(--text-tertiary)]">
                    对照 120 个交易日的预警与事后走势。
                  </p>
                  <SituationSpecularButton
                    variant="secondary"
                    size="sm"
                    className="w-full justify-center"
                    onClick={() => void runDream()}
                    disabled={dreamBusy}
                  >
                    运行复盘
                  </SituationSpecularButton>
                </div>
              )}
            </section>
          </div>
        </div>
      </aside>
    </div>
  );
};

function readPerf(dream: AgentDreamResponse, key: string): string {
  const perf = (dream.performance ?? {}) as Record<string, unknown>;
  const raw = perf[key];
  return typeof raw === 'number' ? raw.toFixed(2) : '—';
}

const MetricTile: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 py-1.5">
    <div className="text-meta text-[var(--text-tertiary)]">{label}</div>
    <div className="font-mono-code text-dense text-[var(--text-primary)]">{value}</div>
  </div>
);

const DreamMetric: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="flex items-center justify-between text-meta">
    <span className="text-[var(--text-secondary)]">{label}</span>
    <span className="font-mono-code text-[var(--text-primary)]">{value}</span>
  </div>
);

const MessageBubble: React.FC<{
  message: AgentMessage;
  streaming: boolean;
  onAction: (action: OpenUiAction) => void;
  busyAction: string | null;
  onSurfaceAction: (label: string) => void;
}> = ({ message, streaming, onAction, busyAction, onSurfaceAction }) => {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end">
        <div className="max-w-[82%] rounded-xl rounded-br-sm border border-[var(--border-default)] bg-[var(--surface-elevated)] px-3 py-2 text-dense leading-relaxed text-[var(--text-primary)]">
          {message.content}
        </div>
      </div>
    );
  }
  return (
    <div className="max-w-full">
      <AssistantContent
        text={message.content}
        streaming={streaming}
        onAction={onAction}
        busyAction={busyAction}
      />
      {message.surface_ids?.length ? (
        <div className="mt-2 space-y-2">
          {message.surface_ids.map((id) => (
            <A2uiSurfaceRenderer
              key={id}
              surfaceId={id}
              onAction={async (actionId, key) => {
                await submitA2uiAction(actionId, key);
                onSurfaceAction(`动作已执行：${actionId}`);
              }}
            />
          ))}
        </div>
      ) : null}
      {message.citations.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1">
          {message.citations.slice(0, 4).map((citation) => (
            <Badge
              key={citation.id}
              tone={citation.kind === 'memory' ? 'accent' : citation.kind === 'kb' ? 'info' : 'neutral'}
            >
              <FileText className="mr-1 size-2.5" strokeWidth={1.8} />
              {citation.title.slice(0, 18)}
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  );
};
