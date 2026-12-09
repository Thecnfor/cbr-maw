import type { AgentMessage, ChatQuoteInput, PendingAction } from '@cbr-maw/contracts';
import { cn } from '@cbr-maw/design-system';
import { FileText } from 'lucide-react';
import type React from 'react';
import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useStickToBottom } from 'use-stick-to-bottom';
import { getScrollTop, makeScrollKey, setScrollTop } from '../../lib/scrollMemory';
import type { ChatSlice } from '../../store/chat';
import { ActionRequestCard } from './ActionRequestCard';
import { ActivityTimeline, TimelineEscapeContext } from './ActivityTimeline';
import type { OpenUiAction } from './AssistantContent';
import { QuoteExcerpt } from './DraftContextChips';
import { InvestigationBlock } from './InvestigationBlock';
import { MessageActions, VersionSwitcher } from './MessageControls';
import { partsOf } from './messageParts';
import { SelectionActions } from './SelectionActions';
import { RetryNotice } from './ToolActivity';
import { UriChip } from './UriChip';

/**
 * 两套工作台共用的对话视图：消息、活动时间线、版本切换与消息动作完全一致。
 * 滚动策略集中在这里：切会话还原记忆位置；新提问发出后把该消息钉到顶部，
 * 回答从下方铺满整屏。做法是给底部留一段会随回答增长自动收缩的空白，
 * 让最后一条用户消息稳定停在视口顶部，内容真正超过一屏后再跟随底部。
 */

function uniqueCitations(list: AgentMessage['citations']) {
  return [...new Map(list.map((citation) => [citation.id, citation])).values()].filter(
    (citation) => !citation.id.startsWith('view://'),
  );
}

/** 单条消息渲染失败时只降级这一条，不让整个工作台或应用白屏。 */
class MessageErrorBoundary extends Component<
  React.PropsWithChildren<{ messageId: string }>,
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    console.error('[cbr] 消息渲染失败', this.props.messageId, error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-tint)] px-3 py-2 text-meta leading-relaxed text-[var(--danger-ink)]">
        这条消息的部分内容无法渲染，可复制原文或重新生成。
      </div>
    );
  }
}

const MessageRow: React.FC<{
  message: AgentMessage;
  versions: Record<string, string[]>;
  onSwitchVersion: (messageId: string) => void;
  onQuote: (quote: ChatQuoteInput) => void;
  onEdit: (message: AgentMessage) => void;
  onRegenerate: (message: AgentMessage) => void;
  onAction: (action: OpenUiAction) => void;
  busyAction: string | null;
  disabled: boolean;
  pinned?: boolean;
  resolveEvidence?: (evidenceId: string) => { value: number; unit?: string } | null;
}> = ({
  message,
  versions,
  onSwitchVersion,
  onQuote,
  onEdit,
  onRegenerate,
  onAction,
  busyAction,
  disabled,
  pinned = false,
  resolveEvidence,
}) => {
  if (message.role === 'user') {
    // 页面按钮触发的隐藏指令只用于回溯，不进入可见消息流。
    if (message.hidden_user) return null;
    return (
      <div
        data-msg-role="user"
        data-message-id={message.id}
        data-pinned={pinned ? 'true' : undefined}
        className={cn('group flex flex-col items-end gap-1', pinned && 'pb-0.5')}
      >
        <VersionSwitcher
          messageId={message.id}
          versions={versions}
          onSwitch={onSwitchVersion}
          className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
        />
        <div className="max-w-[85%] space-y-2 rounded-xl rounded-br-sm border border-[var(--border-default)] bg-[var(--surface-elevated)] px-3 py-2 text-dense leading-relaxed text-[var(--text-primary)]">
          {message.quotes && message.quotes.length > 0 ? (
            <div className="w-full min-w-[240px] space-y-1.5">
              {message.quotes.map((quote) => (
                <QuoteExcerpt key={quote.id} quote={quote} />
              ))}
            </div>
          ) : null}
          {message.attachments && message.attachments.length > 0 ? (
            <div className="mb-1.5 flex flex-wrap gap-1">
              {message.attachments.map((file) => (
                <span
                  key={file.id}
                  className="inline-flex max-w-[220px] items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-1.5 py-0.5 text-meta text-[var(--text-secondary)]"
                >
                  <FileText className="size-2.5 shrink-0" strokeWidth={1.8} />
                  <span className="truncate">{file.name}</span>
                </span>
              ))}
            </div>
          ) : null}
          {message.content ? <div className="whitespace-pre-wrap">{message.content}</div> : null}
        </div>
        <div className="opacity-0 transition-opacity duration-[var(--dur-fast)] group-hover:opacity-100 group-focus-within:opacity-100">
          <MessageActions message={message} onQuote={onQuote} onEdit={disabled ? undefined : onEdit} />
        </div>
      </div>
    );
  }

  const citations = uniqueCitations(message.citations);
  const parts = partsOf(message);
  const investigations = parts.filter(
    (part): part is Extract<typeof part, { type: 'investigation' }> => part.type === 'investigation',
  );
  const timelineParts = parts.filter((part) => part.type !== 'investigation');
  return (
    <div data-msg-role="assistant" data-message-id={message.id} className="group relative">
      {investigations.map((part) => (
        <InvestigationBlock key={`inv-${part.run_id || part.step}`} part={part} />
      ))}
      <ActivityTimeline
        parts={timelineParts}
        streaming={false}
        stopReason={message.stop_reason}
        onAction={onAction}
        busyAction={busyAction}
      />
      {citations.length ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {citations.slice(0, 4).map((citation) => (
            <UriChip
              key={citation.id}
              uri={citation.source ?? citation.id}
              title={citation.title}
              detail={citation.excerpt}
              kind={citation.kind}
              variant="pill"
            />
          ))}
        </div>
      ) : null}
      <div className="mt-1.5 flex items-center justify-between gap-2">
        <VersionSwitcher
          messageId={message.id}
          versions={versions}
          onSwitch={onSwitchVersion}
          className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
        />
        <MessageActions
          message={message}
          onQuote={onQuote}
          onRegenerate={disabled ? undefined : onRegenerate}
          className="opacity-0 transition-opacity duration-[var(--dur-fast)] group-hover:opacity-100 group-focus-within:opacity-100"
        />
      </div>
    </div>
  );
};

const LiveAssistant: React.FC<{
  slice: ChatSlice;
  onAction: (action: OpenUiAction) => void;
  busyAction: string | null;
}> = ({ slice, onAction, busyAction }) => {
  const investigations = slice.parts.filter(
    (part): part is Extract<typeof part, { type: 'investigation' }> => part.type === 'investigation',
  );
  const timelineParts = slice.parts.filter((part) => part.type !== 'investigation');
  return (
    <div className="space-y-1.5">
      {investigations.map((part) => (
        <InvestigationBlock key={`live-${part.run_id || part.step}`} part={part} live />
      ))}
      <ActivityTimeline
        parts={timelineParts}
        streaming
        statusText={slice.statusText}
        onAction={onAction}
        busyAction={busyAction}
      />
      {slice.retry ? <RetryNotice progress={slice.retry} /> : null}
    </div>
  );
};

export const ConversationView: React.FC<{
  variant: 'dock' | 'stage';
  sessionId: string | null;
  slice: ChatSlice | null;
  empty: React.ReactNode;
  onAction: (action: OpenUiAction) => void;
  busyAction: string | null;
  onQuote: (quote: ChatQuoteInput) => void;
  onEdit: (message: AgentMessage) => void;
  onRegenerate: (message: AgentMessage) => void;
  onSwitchVersion: (messageId: string) => void;
  onResolvePendingAction?: (
    pending: PendingAction,
    decision: 'approve' | 'reject',
    confirmed: boolean,
  ) => void;
  pendingBusy?: boolean;
  resolveEvidence?: (evidenceId: string) => { value: number; unit?: string } | null;
}> = ({
  variant,
  sessionId,
  slice,
  empty,
  onAction,
  busyAction,
  onQuote,
  onEdit,
  onRegenerate,
  onSwitchVersion,
  onResolvePendingAction,
  pendingBusy = false,
  resolveEvidence,
}) => {
  // 自动跟随交给 use-stick-to-bottom；吸顶靠给回答区一个「至少一屏」的最小高度：
  // 发出新提问后回答区撑满剩余视口，把用户消息顶在上方留白处，
  // 回答超过一屏后自然增长，再交由滚动库平滑跟随到底部。
  const { scrollRef, contentRef, scrollToBottom, stopScroll } = useStickToBottom({
    initial: 'smooth',
    resize: 'smooth',
  });
  const restoreRef = useRef<string | null>(null);
  const scrollTimerRef = useRef<number | null>(null);
  const scrollKeyRef = useRef<string | null>(null);
  const lastScrollWriteRef = useRef(0);

  const messages = slice?.messages ?? [];
  const running = slice?.running ?? false;
  const lastUserIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i]?.role === 'user') return i;
    }
    return -1;
  }, [messages]);
  const lastUserId = lastUserIndex >= 0 ? (messages[lastUserIndex]?.id ?? null) : null;
  // 最后一条用户消息之后的那条回答，用来承载钉顶留白。
  const answerIndex = lastUserIndex >= 0 ? lastUserIndex + 1 : -1;

  // 钉顶时在顶部留一点呼吸位，避免消息直接贴住容器上沿（侧舱尤其明显）。
  const pinInset = variant === 'dock' ? 14 : 10;

  // 本轮问答是否钉在顶部：发送/生成时开启，切换会话时释放。
  const [pinHold, setPinHold] = useState(false);
  // 回答区至少占一屏、把用户消息顶到上方所需的最小高度。
  const [reserve, setReserve] = useState(0);
  const pinActive = pinHold && lastUserId != null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: 切换会话时重置钉顶状态。
  useEffect(() => {
    setPinHold(false);
  }, [sessionId]);

  useEffect(() => {
    if (running) setPinHold(true);
  }, [running]);

  // 回答区的最小高度 = 一屏 − 用户消息高 − 间距 − 顶部呼吸位。
  // 只在视口/消息高度变化时重算，流式过程中保持不变；
  // 回答比它矮时由它撑住并顶住用户消息，回答超过它后自然交由滚动库跟随。
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!pinActive || !scroller || !content) {
      setReserve(0);
      return;
    }
    const measure = () => {
      const rows = content.querySelectorAll<HTMLElement>('[data-msg-role="user"]');
      const row = rows[rows.length - 1];
      if (!row) return;
      // 扣除 space-y-4 的 1rem 间距、滚动区底部内边距与顶部呼吸位。
      const paddingBottom = Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
      const next = Math.max(
        0,
        Math.round(scroller.clientHeight - row.offsetHeight - 16 - paddingBottom - pinInset),
      );
      setReserve((prev) => (Math.abs(prev - next) > 1 ? next : prev));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [pinActive, scrollRef, contentRef, pinInset]);

  // 新提问发出后平滑滑到钉顶位置；后续跟随交给滚动库，避免逐帧强制滚动。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 每条新提问都要重新钉一次。
  useEffect(() => {
    if (!pinActive) return;
    const frame = requestAnimationFrame(() => void scrollToBottom('smooth'));
    return () => cancelAnimationFrame(frame);
  }, [pinActive, lastUserId, scrollToBottom]);

  useLayoutEffect(() => {
    if (sessionId) restoreRef.current = sessionId;
  }, [sessionId]);

  // 切会话时先把新内容隐藏，等滚动位置按记忆就位后再整体显影；
  // 800ms 安全兜底，任何情况下都不会长期停在透明。
  const prevSessionRef = useRef<string | null | undefined>(undefined);
  const [revealedSession, setRevealedSession] = useState<string | null>(null);
  const concealed = sessionId != null && revealedSession !== sessionId;

  useLayoutEffect(() => {
    const previous = prevSessionRef.current;
    prevSessionRef.current = sessionId;
    // 从「无会话」新建第一个会话时没有历史位置要还原，直接显影，
    // 否则刚发出的提问会被藏起来等一次无意义的加载。
    if (sessionId && previous === null) setRevealedSession(sessionId);
  }, [sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    const timer = window.setTimeout(() => setRevealedSession(sessionId), 800);
    return () => window.clearTimeout(timer);
  }, [sessionId]);

  // 手动展开过程时暂停自动跟随：展开只是变高，不应把视图带到内容底部。
  const escapeFollow = useCallback(() => {
    stopScroll();
  }, [stopScroll]);

  // 定位放在 layout 阶段：先隐藏新内容、把滚动位置按记忆摆好，再显影，
  // 用户不会看到「先停在顶部再跳到历史位置」的闪跳。
  useLayoutEffect(() => {
    if (!sessionId || !slice?.loaded || restoreRef.current !== sessionId) return;
    restoreRef.current = null;
    const key = makeScrollKey(variant, sessionId);
    const saved = key ? getScrollTop(key) : null;
    if (saved == null) {
      void scrollToBottom('instant');
    } else {
      const el = scrollRef.current;
      if (el) el.scrollTop = saved;
    }
    setRevealedSession(sessionId);
  }, [sessionId, slice?.loaded, scrollToBottom, scrollRef, variant]);

  // 滚动位置按会话记忆。滚动事件每帧触发，直接写全局 store 会带来高频持久化与
  // 外层重渲染；这里合并到滚动停下后再写，并限制写入频率。
  const handleScroll = () => {
    if (!sessionId) return;
    const key = makeScrollKey(variant, sessionId);
    const target = scrollRef.current;
    if (!key || !target) return;
    scrollKeyRef.current = key;
    const now = Date.now();
    if (now - lastScrollWriteRef.current > 200) {
      lastScrollWriteRef.current = now;
      setScrollTop(key, target.scrollTop);
    }
    if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => {
      scrollTimerRef.current = null;
      const el = scrollRef.current;
      if (el && scrollKeyRef.current) setScrollTop(scrollKeyRef.current, el.scrollTop);
    }, 160);
  };

  useEffect(
    () => () => {
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
      const el = scrollRef.current;
      if (el && scrollKeyRef.current) setScrollTop(scrollKeyRef.current, el.scrollTop);
    },
    [scrollRef],
  );

  const disabled = running;
  const showEmpty = messages.length === 0 && !running;

  return (
    <TimelineEscapeContext.Provider value={escapeFollow}>
      <div
        ref={scrollRef as unknown as React.Ref<HTMLDivElement>}
        onScroll={handleScroll}
        data-selectable
        className={`scrollbar-on-hover min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4 transition-opacity duration-[var(--dur-reveal)] ease-[var(--ease-out)] ${
          concealed ? 'opacity-0' : 'opacity-100'
        } ${variant === 'stage' ? 'px-6 pt-5' : 'px-3 pt-3'}`}
      >
        <div ref={contentRef as unknown as React.Ref<HTMLDivElement>}>
          {showEmpty ? (
            empty
          ) : (
            <div className={`space-y-4 ${variant === 'stage' ? 'mx-auto max-w-[760px]' : ''}`}>
              {messages.map((message, index) => (
                <div
                  key={message.id}
                  style={
                    pinActive && index === answerIndex && reserve > 0 ? { minHeight: reserve } : undefined
                  }
                >
                  <MessageErrorBoundary messageId={message.id}>
                    <MessageRow
                      message={message}
                      versions={slice?.versions ?? {}}
                      onSwitchVersion={onSwitchVersion}
                      onQuote={onQuote}
                      onEdit={onEdit}
                      onRegenerate={onRegenerate}
                      onAction={onAction}
                      busyAction={busyAction}
                      disabled={disabled}
                      pinned={running && message.id === lastUserId}
                      resolveEvidence={resolveEvidence}
                    />
                  </MessageErrorBoundary>
                </div>
              ))}
              {running && slice ? (
                <div style={pinActive && reserve > 0 ? { minHeight: reserve } : undefined}>
                  <LiveAssistant slice={slice} onAction={onAction} busyAction={busyAction} />
                </div>
              ) : null}
              {!running && slice?.error ? (
                <div className="rounded-md border border-[var(--danger-border)] bg-[var(--danger-tint)] px-3 py-2 text-meta leading-relaxed text-[var(--danger-ink)]">
                  {slice.error}
                </div>
              ) : null}
              {slice?.pendingAction ? (
                <ActionRequestCard
                  pending={slice.pendingAction}
                  busy={pendingBusy}
                  onResolve={(decision, confirmed) =>
                    onResolvePendingAction?.(slice.pendingAction as PendingAction, decision, confirmed)
                  }
                />
              ) : null}
            </div>
          )}
        </div>
      </div>
      <SelectionActions
        containerRef={scrollRef as unknown as React.RefObject<HTMLElement | null>}
        onQuote={onQuote}
      />
    </TimelineEscapeContext.Provider>
  );
};
