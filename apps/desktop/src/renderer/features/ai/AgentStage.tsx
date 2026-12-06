import type { AgentMessage, PendingAction } from '@cbr-maw/contracts';
import { Badge, Button, cn, formatTokenCount, IconButton, Spinner, Tooltip } from '@cbr-maw/design-system';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Database, PanelRight, PanelRightClose } from 'lucide-react';
import type React from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Group, Panel, Separator, usePanelRef } from 'react-resizable-panels';
import { useAppCommand } from '../../lib/appCommands';
import { makeEvidenceResolver } from '../../lib/evidenceResolver';
import { orpcClient } from '../../lib/orpc';
import type { AgentDreamResponse } from '../../lib/types';
import { useAgentSessionStore } from '../../store/agentSession';
import { useCaseStore } from '../../store/case';
import { useChatSlice, useChatStore } from '../../store/chat';
import { runPageAction } from '../../store/pageActions';
import { usePageContextStore } from '../../store/pageContext';
import { useUiStore } from '../../store/ui';
import type { OpenUiAction } from './AssistantContent';
import { ChatComposer } from './ChatComposer';
import { ConversationView } from './ConversationView';
import { ResourceDetailProvider } from './ResourceDetail';
import { SuggestionChips } from './SuggestionChips';
import { usePageSuggestions } from './usePageSuggestions';

/**
 * AI 工作台（全屏）。
 *
 * 与侧舱共用同一个会话运行时与同一套对话组件；右侧「本轮洞察」只保留
 * 指标、引用、记忆与复盘，工具过程交给对话内的时间线，避免两处重复。
 */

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

export const AgentStage: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const currentCard = useCaseStore((s) => s.currentCard);
  const asOf = useCaseStore((s) => s.asOf);
  const page = usePageContextStore((s) => s);
  const sessionId = useAgentSessionStore((s) => s.activeSessionId);
  const setActiveSessionId = useAgentSessionStore((s) => s.setActiveSessionId);

  const slice = useChatSlice(sessionId);
  const load = useChatStore((s) => s.load);
  const syncRun = useChatStore((s) => s.syncRun);
  const send = useChatStore((s) => s.send);
  const editUser = useChatStore((s) => s.editUser);
  const regenerate = useChatStore((s) => s.regenerate);
  const stop = useChatStore((s) => s.stop);
  const switchVersion = useChatStore((s) => s.switchVersion);
  const setDraft = useChatStore((s) => s.setDraft);

  const [dream, setDream] = useState<AgentDreamResponse | null>(null);
  const [dreamBusy, setDreamBusy] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pendingBusy, setPendingBusy] = useState(false);
  const runAppCommand = useAppCommand();
  const evidenceResolver = useMemo(() => makeEvidenceResolver(currentCard), [currentCard]);
  const [editingUser, setEditingUser] = useState<AgentMessage | null>(null);
  const drawerOpen = useUiStore((s) => s.processDrawerOpen);
  const setDrawerOpen = useUiStore((s) => s.setProcessDrawerOpen);
  const drawerLayout = useUiStore((s) => s.drawerLayout);
  const setDrawerLayout = useUiStore((s) => s.setDrawerLayout);
  const drawerPanelRef = usePanelRef();
  const drawerReady = useRef(false);
  const [drawerAnimating, setDrawerAnimating] = useState(false);
  useLayoutEffect(() => {
    const panel = drawerPanelRef.current;
    if (!panel) return;
    if (!drawerReady.current) {
      drawerReady.current = true;
      if (!drawerOpen) panel.collapse();
      return;
    }
    setDrawerAnimating(true);
    const frame = requestAnimationFrame(() => (drawerOpen ? panel.expand() : panel.collapse()));
    const timer = window.setTimeout(() => setDrawerAnimating(false), 360);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [drawerOpen, drawerPanelRef]);
  const running = slice?.running ?? false;
  const attached = slice?.attached ?? false;
  const sessionsQuery = useQuery({
    queryKey: ['agent-sessions'],
    queryFn: () => orpcClient.agent.sessionsList(),
  });
  const memoryQuery = useQuery({
    queryKey: ['agent-memory', asOf],
    queryFn: () => orpcClient.agent.memory({ q: '跨境金融风险', as_of: asOf, top_k: 6 }),
    enabled: drawerOpen,
    staleTime: 60_000,
  });

  const sessions = sessionsQuery.data ?? [];
  const activeSession = sessions.find((s) => s.id === sessionId) ?? null;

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

  // 切换会话载入历史；运行中的会话切回来接管快照。
  useEffect(() => {
    if (!sessionId) return;
    setEditingUser(null);
    void load(sessionId);
  }, [sessionId, load]);

  // 刷新/无本地流时轮询接续实时过程。
  useEffect(() => {
    if (!sessionId || !running || attached) return;
    const timer = window.setInterval(() => void syncRun(sessionId), 1_500);
    return () => window.clearInterval(timer);
  }, [sessionId, running, attached, syncRun]);

  const requestContext = () => ({
    contextCard: currentCard,
    asOf,
    pageContext: { space: context.space, title: context.title, facts: visibleFacts },
  });

  const handleSend = async (text: string) => {
    let id = sessionId;
    if (!id) {
      const created = await orpcClient.agent.sessionsCreate();
      setActiveSessionId(created.id);
      id = created.id;
    }
    setDream(null);
    if (editingUser) {
      void editUser(id, editingUser.id, text, requestContext());
      setEditingUser(null);
      return;
    }
    void send(id, text, requestContext());
  };

  const quote = (text: string) => {
    if (!sessionId) return;
    const current = slice?.draft ?? '';
    setDraft(sessionId, `${current}${current ? '\n\n' : ''}> ${text}`);
  };

  const startEdit = (message: AgentMessage) => {
    if (!sessionId) return;
    setEditingUser(message);
    setDraft(sessionId, message.content);
  };

  const runDream = async () => {
    setDreamBusy(true);
    try {
      const res = (await orpcClient.agent.dream({
        as_of: asOf,
        session_id: sessionId ?? undefined,
        lookback_days: 120,
        horizon: 20,
      })) as AgentDreamResponse;
      setDream(res);
    } finally {
      setDreamBusy(false);
    }
  };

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
      const note = (content: string) => {
        if (sessionId) useChatStore.getState().appendNote(sessionId, content);
      };
      if (action === 'sweep') {
        const result = await orpcClient.monitor.sweep();
        note(result.ran ? '巡检已执行。' : `巡检未执行：${result.reason || '条件未满足'}。`);
        void queryClient.invalidateQueries({ queryKey: ['monitor'] });
        void queryClient.invalidateQueries({ queryKey: ['situation-overview'] });
      } else if (action === 'intraday') {
        const result = await orpcClient.monitor.intraday();
        note(
          result.ran
            ? result.escalated
              ? '盘中巡检已执行，并触发升级。'
              : '盘中巡检已执行。'
            : `盘中巡检未执行：${result.reason || '条件未满足'}。`,
        );
        void queryClient.invalidateQueries({ queryKey: ['monitor'] });
        void queryClient.invalidateQueries({ queryKey: ['situation-overview'] });
      } else if (action === 'reindex') {
        const result = await orpcClient.knowledge.kbIndex({ force: true });
        note(result.ok ? '知识库索引已更新。' : '知识库索引未更新。');
        void queryClient.invalidateQueries({ queryKey: ['library-sources'] });
      }
    } catch (err) {
      if (sessionId) {
        useChatStore
          .getState()
          .appendNote(sessionId, `动作失败：${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const resolvePendingAction = async (
    pending: PendingAction,
    decision: 'approve' | 'reject',
    confirmed: boolean,
  ) => {
    if (!sessionId || pendingBusy) return;
    setPendingBusy(true);
    const note = (content: string) => useChatStore.getState().appendNote(sessionId, content);
    try {
      if (decision === 'reject') {
        await orpcClient.agent.action({ sessionId, requestId: pending.request_id, decision: 'reject' });
        return;
      }
      const pageResult = await runPageAction(pending.action_id);
      let result = pageResult.found ? pageResult.result : undefined;
      const commandRan = !pageResult.found && runAppCommand(pending.action_id, 'human');
      if (commandRan) result = '已执行';
      if (!pageResult.found && !commandRan) {
        note(`「${pending.label}」需要回对应页面执行，已跳过本次确认。`);
        await orpcClient.agent.action({ sessionId, requestId: pending.request_id, decision: 'reject' });
        return;
      }
      await orpcClient.agent.action({
        sessionId,
        requestId: pending.request_id,
        decision: 'approve',
        confirmed,
        result,
      });
    } catch (err) {
      note(`动作失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPendingBusy(false);
    }
  };

  const messages = slice?.messages ?? [];
  const lastAssistant = useMemo(
    () => [...messages].reverse().find((m) => m.role === 'assistant' && m.content.trim()),
    [messages],
  );
  const citationsShown = lastAssistant?.citations ?? [];
  const usage = lastAssistant?.usage ?? null;
  const memoryHits = memoryQuery.data?.res?.hits ?? [];
  const memoryStats = memoryQuery.data?.stats ?? {};

  const empty = (
    <div className="mx-auto max-w-[720px]">
      <div className="text-meta text-[var(--text-tertiary)]">当前上下文</div>
      <h1 className="mt-1 text-title font-semibold text-[var(--text-primary)]">{context.title}</h1>
      {context.facts.length > 0 ? (
        <dl className="mt-4 grid grid-cols-2 gap-x-8 gap-y-2 @lg:grid-cols-3">
          {context.facts.map((fact) => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-meta text-[var(--text-tertiary)]">{fact.label}</dt>
              <dd className="truncate font-mono-code text-dense text-[var(--text-primary)]">{fact.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
  return (
    <ResourceDetailProvider>
      <div className="flex h-full min-h-0 w-full">
        <Group
          orientation="horizontal"
          defaultLayout={drawerLayout ?? undefined}
          onLayoutChanged={(layout, meta) => drawerOpen && meta.isUserInteraction && setDrawerLayout(layout)}
          className={cn('min-w-0 flex-1 overflow-hidden', drawerAnimating && 'shell-panel-animating')}
        >
          <Panel id="stage" minSize={420} className="min-w-0">
            <section className="@container flex h-full min-w-0 flex-col bg-[var(--surface-sunken)]">
              <header className="flex h-12 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-dense font-medium text-[var(--text-primary)]">
                      {activeSession?.title ?? '新会话'}
                    </span>
                    {running ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-meta text-[var(--text-tertiary)]">
                        <span className="size-1 animate-pulse rounded-full bg-[var(--accent-primary)]" />
                        {slice?.statusText || '生成中'}
                      </span>
                    ) : null}
                  </div>
                  <div className="truncate text-meta text-[var(--text-tertiary)]">{contextLine}</div>
                </div>
                <Tooltip content={drawerOpen ? '收起洞察' : '本轮洞察'} side="bottom">
                  <IconButton
                    label={drawerOpen ? '收起洞察' : '本轮洞察'}
                    onClick={() => setDrawerOpen(!drawerOpen)}
                    className={drawerOpen ? 'bg-[var(--surface-elevated)] text-[var(--text-primary)]' : ''}
                  >
                    <PanelRight className="size-4" strokeWidth={1.6} />
                  </IconButton>
                </Tooltip>
              </header>

              <div className="flex min-h-0 flex-1 flex-col">
                <ConversationView
                  variant="stage"
                  sessionId={sessionId}
                  slice={slice}
                  empty={empty}
                  onAction={(action) => void runAction(action)}
                  busyAction={busyAction}
                  onQuote={quote}
                  onEdit={startEdit}
                  onRegenerate={(message) =>
                    sessionId && void regenerate(sessionId, message.id, requestContext())
                  }
                  onSwitchVersion={(id) => sessionId && void switchVersion(sessionId, id)}
                  onResolvePendingAction={(pending, decision, confirmed) =>
                    void resolvePendingAction(pending, decision, confirmed)
                  }
                  pendingBusy={pendingBusy}
                  resolveEvidence={evidenceResolver}
                />

                <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-base)] px-6 pb-3 pt-2">
                  <div className="mx-auto max-w-[760px]">
                    {editingUser ? (
                      <div className="mb-1.5 flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--surface-inset)] px-2 py-1 text-meta text-[var(--text-tertiary)]">
                        <span className="min-w-0 flex-1 truncate">编辑后重新提问</span>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUser(null);
                            if (sessionId) setDraft(sessionId, '');
                          }}
                          className="shrink-0 rounded p-0.5 hover:text-[var(--text-primary)]"
                        >
                          取消
                        </button>
                      </div>
                    ) : null}
                    <ChatComposer
                      sessionId={sessionId}
                      running={running}
                      onSend={(text) => void handleSend(text)}
                      onStop={() => sessionId && void stop(sessionId)}
                      placeholder={editingUser ? '修改后重新提问…' : '问当前页面…'}
                      above={
                        messages.length === 0 ? (
                          <SuggestionChips
                            questions={suggestions.questions}
                            loading={suggestions.loading}
                            onPick={(question) => void handleSend(question)}
                            disabled={running}
                            className="mb-2"
                          />
                        ) : null
                      }
                    />
                  </div>
                </div>
              </div>
            </section>
          </Panel>
          <Separator
            className={cn(
              'w-1 shrink-0 cursor-col-resize bg-[var(--border-subtle)] transition-[opacity,background-color] duration-[var(--dur-base)] hover:bg-[var(--border-strong)]',
              !drawerOpen && 'pointer-events-none opacity-0',
            )}
          />
          <Panel
            id="insight"
            panelRef={drawerPanelRef}
            collapsible
            collapsedSize={0}
            defaultSize="26%"
            minSize={240}
            maxSize="45%"
            className="min-w-0"
          >
            <aside
              aria-label="本轮洞察"
              className={cn(
                'flex h-full w-full flex-col overflow-hidden bg-[var(--surface-base)] transition-opacity duration-[var(--dur-slow)] ease-[var(--ease-out)]',
                drawerOpen ? 'opacity-100' : 'opacity-0',
              )}
            >
              <div className="relative flex h-full w-full flex-col">
                <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3">
                  <span className="text-dense font-medium text-[var(--text-primary)]">本轮洞察</span>
                  <IconButton label="收起洞察" onClick={() => setDrawerOpen(false)}>
                    <PanelRightClose className="size-4" strokeWidth={1.6} />
                  </IconButton>
                </header>

                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
                  <section>
                    <div className="mb-1.5 text-meta text-[var(--text-tertiary)]">本轮概览</div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <MetricTile label="工具调用" value={usage ? String(usage.tool_calls) : '—'} />
                      <MetricTile label="检索命中" value={usage ? String(usage.recall_hits) : '—'} />
                      <MetricTile
                        label="总耗时"
                        value={usage ? `${(usage.latency_ms / 1000).toFixed(1)}s` : '—'}
                      />
                      <MetricTile
                        label="Tokens"
                        value={usage?.total_tokens ? formatTokenCount(usage.total_tokens) : '—'}
                      />
                    </div>
                  </section>

                  <section>
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-meta text-[var(--text-tertiary)]">引用来源</span>
                      <span className="text-meta text-[var(--text-tertiary)]">{citationsShown.length}</span>
                    </div>
                    {citationsShown.length === 0 ? (
                      <p className="text-meta text-[var(--text-tertiary)]">本轮还没有引用。</p>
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
                                {citation.kind === 'memory'
                                  ? '记忆'
                                  : citation.kind === 'kb'
                                    ? '知识'
                                    : '研判'}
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
                              {typeof citation.score === 'number' ? (
                                <span>{citation.score.toFixed(2)}</span>
                              ) : null}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section>
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-meta text-[var(--text-tertiary)]">记忆命中</span>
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
                      <Button
                        variant="ghost"
                        size="sm"
                        className="mt-1.5 w-full justify-start px-1"
                        onClick={() =>
                          void navigate({ to: '/$space', params: { space: 'library' }, search: {} })
                        }
                      >
                        <Database className="size-3.5" strokeWidth={1.7} />
                        在资料库中查看
                      </Button>
                    </div>
                  </section>

                  <section>
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-meta text-[var(--text-tertiary)]">事后复盘</span>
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
                        <Button
                          variant="secondary"
                          size="sm"
                          className="w-full justify-center"
                          onClick={() => void runDream()}
                          disabled={dreamBusy}
                        >
                          运行复盘
                        </Button>
                      </div>
                    )}
                  </section>
                </div>
              </div>
            </aside>
          </Panel>
        </Group>
      </div>
    </ResourceDetailProvider>
  );
};
