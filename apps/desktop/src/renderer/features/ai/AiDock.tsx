import type { AgentMessage, PendingAction } from '@cbr-maw/contracts';
import { Collapse, IconButton, Tooltip } from '@cbr-maw/design-system';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { gsap } from 'gsap';
import { ChevronDown, Maximize2, PanelRightClose, PencilLine, X } from 'lucide-react';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppCommand } from '../../lib/appCommands';
import { makeEvidenceResolver } from '../../lib/evidenceResolver';
import { resolveNavIntent } from '../../lib/navIntent';
import { orpcClient } from '../../lib/orpc';
import { isSpace, SPACE_META } from '../../lib/spaces';
import type { MonitorSnapshotResponse } from '../../lib/types';
import { useAgentSessionStore } from '../../store/agentSession';
import { useCaseStore } from '../../store/case';
import { useChatSlice, useChatStore } from '../../store/chat';
import { runPageAction, usePageActionStore } from '../../store/pageActions';
import { composeViewContext, usePageContextStore } from '../../store/pageContext';
import { useUiStore } from '../../store/ui';
import { ChatComposer } from './ChatComposer';
import { ConversationView } from './ConversationView';
import { ResourceDetailProvider } from './ResourceDetail';
import { SuggestionChips } from './SuggestionChips';
import { usePageSuggestions } from './usePageSuggestions';

/**
 * 右侧 AI 侧舱。
 *
 * 对话运行时在全局 store 里按会话切片，切会话不中断思考与流式内容；
 * 会话切换在左侧会话栏完成，这里只跟随当前会话。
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
  const pageActions = usePageActionStore((s) => s.actions);
  const runAppCommand = useAppCommand();
  const evidenceResolver = useMemo(() => makeEvidenceResolver(currentCard), [currentCard]);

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

  const [contextOpen, setContextOpen] = useState(false);
  const [dismissedEvent, setDismissedEvent] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pendingBusy, setPendingBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [editingUser, setEditingUser] = useState<AgentMessage | null>(null);
  const eventRef = useRef<HTMLDivElement>(null);

  const running = slice?.running ?? false;
  const attached = slice?.attached ?? false;

  const monitorQuery = useQuery({
    queryKey: ['monitor'],
    queryFn: () => orpcClient.monitor.state() as unknown as Promise<MonitorSnapshotResponse>,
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

  // 跟随当前会话载入历史；运行中的会话切回来自动接管快照。
  useEffect(() => {
    if (!open || !sessionId) return;
    setEditingUser(null);
    void load(sessionId);
  }, [open, sessionId, load]);

  // 刷新/无本地流时，1.5s 轮询接续实时过程（本进程有 SSE 时以事件为准）。
  useEffect(() => {
    if (!sessionId || !running || attached) return;
    const timer = window.setInterval(() => void syncRun(sessionId), 1_500);
    return () => window.clearInterval(timer);
  }, [sessionId, running, attached, syncRun]);

  // 全屏工作台本身就是 AI 界面，侧舱不再叠加；只隐藏，不改开合状态。
  const onAiStage = space === 'ai';

  const requestContext = () => ({
    contextCard: currentCard,
    asOf,
    pageContext: { space: context.space, title: context.title, facts: visibleFacts },
    viewContext: composeViewContext(context, page.view, asOf, pageActions),
  });

  const handleSend = async (text: string, opts: { skipIntent?: boolean } = {}) => {
    // 明确的导航请求先落地，再读取新的页面上下文；歧义句交给模型。
    if (!opts.skipIntent) {
      const command = resolveNavIntent(text);
      if (command) {
        runAppCommand(command, 'agent');
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
    }
    let id = sessionId;
    if (!id) {
      const created = await orpcClient.agent.sessionsCreate();
      setActiveSessionId(created.id);
      id = created.id;
    }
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

  const expand = () => {
    void navigate({ to: '/$space', params: { space: 'ai' }, search: {} });
  };

  const runAction = async (action: string) => {
    if (busyAction) return;
    setBusyAction(action);
    const note = (content: string) => {
      if (sessionId) useChatStore.getState().appendNote(sessionId, content);
    };
    const catalog = composeViewContext(context, page.view, asOf, pageActions).action_catalog;
    const entry = catalog.find((item) => item.id === action);
    const label = entry?.label ?? action;
    // L1/L2 只能经动作卡确认；即使模型误放进 Actions，也不能直接执行。
    if (entry && entry.risk !== 'L0') {
      note(`「${label}」需要人工确认，请在动作卡中完成。`);
      return;
    }
    let result: string | undefined;
    try {
      // 1) 页面真实动作：发起研判、切模式、复核裁决等。
      const pageResult = await runPageAction(action);
      if (pageResult.found) {
        result = pageResult.result;
      } else if (action === 'open_situation' || action === 'open_library' || action === 'open_doctor') {
        // 兼容模型仍在使用的旧动作名。
        const target =
          action === 'open_situation' ? 'situation' : action === 'open_library' ? 'library' : 'doctor';
        runAppCommand(`ui.navigate.${target}`, 'agent');
      } else if (runAppCommand(action, 'agent')) {
        // 2) L0 全局命令：导航、回到现在、重看引导等。
        result = '已执行';
      } else if (action === 'sweep') {
        const sweep = await orpcClient.monitor.sweep();
        result = sweep.ran ? '巡检已执行' : `巡检未执行：${sweep.reason || '条件未满足'}`;
        void queryClient.invalidateQueries({ queryKey: ['monitor'] });
        void queryClient.invalidateQueries({ queryKey: ['situation-overview'] });
      } else if (action === 'intraday') {
        const intraday = await orpcClient.monitor.intraday();
        result = intraday.ran
          ? intraday.escalated
            ? '盘中巡检已执行，并触发升级'
            : '盘中巡检已执行'
          : `盘中巡检未执行：${intraday.reason || '条件未满足'}`;
        void queryClient.invalidateQueries({ queryKey: ['monitor'] });
        void queryClient.invalidateQueries({ queryKey: ['situation-overview'] });
      } else if (action === 'reindex') {
        const index = await orpcClient.knowledge.kbIndex({ force: true });
        result = index.ok ? '知识库索引已更新' : '知识库索引未更新';
        void queryClient.invalidateQueries({ queryKey: ['library-sources'] });
      } else {
        note('这个动作在当前页面不可用。');
        return;
      }

      note(`已执行：${label}${result ? `（${result}）` : ''}`);
      void handleSend(`【动作结果】已执行「${label}」：${result ?? '完成'}。请基于结果继续。`, {
        skipIntent: true,
      });
    } catch (err) {
      note(`动作失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction(null);
    }
  };

  // agent 挂起等待人工点击：先执行页面真实动作，再把结果回传，同一条 run 继续。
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
      // 命令表里的 L1 动作（新建研判等）由人工点击后按 human 权限执行。
      const commandRan = !pageResult.found && runAppCommand(pending.action_id, 'human');
      if (commandRan) result = '已执行';
      if (!pageResult.found && !commandRan) {
        note(`「${pending.label}」当前不可执行，已跳过本次确认。`);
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

  // 拖入文件：上传后把回执写进当前会话；无会话时先建一个。
  const handleFiles = async (files: FileList) => {
    if (!files.length) return;
    let id = sessionId;
    if (!id) {
      const created = await orpcClient.agent.sessionsCreate();
      setActiveSessionId(created.id);
      id = created.id;
    }
    const note = (content: string) => useChatStore.getState().appendNote(id as string, content);
    for (const file of Array.from(files)) {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const res = await orpcClient.knowledge.uploadDrop({ name: file.name, bytes });
        note(`已上传 ${file.name}：${res.summary ?? '完成'}`);
      } catch (err) {
        note(`上传失败：${err instanceof Error ? err.message : String(err)}`);
      }
    }
    void queryClient.invalidateQueries({ queryKey: ['library-sources'] });
  };

  if (onAiStage) return null;

  const empty = (
    <div className="space-y-1.5 px-1 py-1">
      <div className="text-meta text-[var(--text-tertiary)]">当前页面</div>
      <div className="text-dense text-[var(--text-primary)]">{context.title}</div>
      <dl className="space-y-1 pt-1">
        {visibleFacts.map((fact) => (
          <div key={fact.label} className="flex items-baseline justify-between gap-3">
            <dt className="shrink-0 text-meta text-[var(--text-tertiary)]">{fact.label}</dt>
            <dd className="truncate font-mono-code text-meta text-[var(--text-secondary)]">{fact.value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-1.5 text-meta text-[var(--text-tertiary)]">
        <span>已连接</span>
        <span aria-hidden>·</span>
        <span>
          可用动作 {composeViewContext(context, page.view, asOf, pageActions).action_catalog.length} 个
        </span>
        {page.view.selection?.text || page.view.selection?.uri ? (
          <>
            <span aria-hidden>·</span>
            <span className="truncate">选中 {page.view.selection.text ?? page.view.selection.uri}</span>
          </>
        ) : null}
      </div>
    </div>
  );

  return (
    <ResourceDetailProvider>
      <aside aria-label="AI 工作台" className="relative flex h-full w-full flex-col overflow-hidden">
        <div className="relative flex h-full w-full flex-col">
          <header className="shrink-0">
            <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="text-dense font-medium text-[var(--text-primary)]">工作台</span>
                {running ? (
                  <span className="inline-flex items-center gap-1 text-meta text-[var(--text-tertiary)]">
                    <span className="size-1 animate-pulse rounded-full bg-[var(--accent-primary)]" />
                    {slice?.statusText || '生成中'}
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
            <Collapse open={contextOpen} contentClassName="border-b border-[var(--border-subtle)]">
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
            </Collapse>
          </header>

          <div className="flex min-h-0 flex-1 flex-col">
            <ConversationView
              variant="dock"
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

            {/* biome-ignore lint/a11y/noStaticElementInteractions: 拖拽上传区，非键盘交互入口 */}
            <div
              className="relative shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface-base)] px-2 pb-2 pt-1.5"
              onDragOver={(event) => {
                if (event.dataTransfer.types.includes('Files')) {
                  event.preventDefault();
                  setDragging(true);
                }
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDragging(false);
                }
              }}
              onDrop={(event) => {
                if (!event.dataTransfer.files.length) return;
                event.preventDefault();
                setDragging(false);
                void handleFiles(event.dataTransfer.files);
              }}
            >
              {dragging ? (
                <div className="pointer-events-none absolute inset-1 z-[var(--z-sticky)] flex items-center justify-center rounded-lg border border-dashed border-[var(--accent-primary)] bg-[var(--surface-inset)]/90 text-dense text-[var(--text-secondary)]">
                  松开以上传文件
                </div>
              ) : null}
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
                    onClick={() => void handleSend(`「${latestEvent.title}」对当前判断意味着什么？`)}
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

              {editingUser ? (
                <div className="mb-1.5 flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--surface-inset)] px-2 py-1 text-meta text-[var(--text-tertiary)]">
                  <PencilLine className="size-3 shrink-0" strokeWidth={1.8} />
                  <span className="min-w-0 flex-1 truncate">编辑后重新提问</span>
                  <button
                    type="button"
                    aria-label="取消编辑"
                    onClick={() => {
                      setEditingUser(null);
                      if (sessionId) setDraft(sessionId, '');
                    }}
                    className="shrink-0 rounded p-0.5 hover:text-[var(--text-primary)]"
                  >
                    <X className="size-3" strokeWidth={1.8} />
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
                  (slice?.messages.length ?? 0) === 0 ? (
                    <SuggestionChips
                      questions={suggestions.questions}
                      loading={suggestions.loading}
                      onPick={(question) => void handleSend(question)}
                      disabled={running}
                      className="mb-1.5 px-0.5"
                    />
                  ) : null
                }
              />
            </div>
          </div>
        </div>
      </aside>
    </ResourceDetailProvider>
  );
};
