import { cn, formatTokenCount, Select } from '@cbr-maw/design-system';
import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useState } from 'react';
import { orpcClient } from '../../lib/orpc';
import type { BrainstormRole, BrainstormThreadView } from '../../lib/types';
import { useAgentSessionStore } from '../../store/agentSession';
import { useCaseStore } from '../../store/case';
import { useRegisterPageContext, useRegisterViewContext } from '../../store/pageContext';

const ROLES: Array<{ id: BrainstormRole; label: string }> = [
  { id: 'proposer', label: '提议者' },
  { id: 'challenger', label: '质询者' },
  { id: 'devils_advocate', label: '反方' },
  { id: 'moderator', label: '主持人' },
];

const ROLE_LABEL: Record<BrainstormRole, string> = {
  proposer: '提议者',
  challenger: '质询者',
  devils_advocate: '反方',
  moderator: '主持人',
};

/**
 * Brainstorm 群聊页。
 *
 * 半透膜模型「读共享 · 写沙箱」：发言一律落 `hypothesis` 级沙箱，绝不自动写入
 * 正式黑板 / L2 Wiki；只有人工点击「提为提案」且发言绑定了证据，才进收件箱人审。
 */
export const BrainstormView: React.FC = () => {
  const activeSessionId = useAgentSessionStore((s) => s.activeSessionId);
  return <SessionBrainstorm key={activeSessionId} activeSessionId={activeSessionId} />;
};

function SessionBrainstorm({ activeSessionId }: { activeSessionId: string | null }) {
  const asOf = useCaseStore((s) => s.asOf);
  const client = useQueryClient();
  const threadKey = ['brainstorm', activeSessionId] as const;
  const { data: thread } = useQuery<BrainstormThreadView | null>({
    queryKey: threadKey,
    queryFn: skipToken,
    gcTime: Infinity,
  });
  const [topic, setTopic] = useState(thread?.topic ?? '跨境金融压力与传导路径');
  const [draft, setDraft] = useState('');
  const [role, setRole] = useState<BrainstormRole>('proposer');
  const [evidence, setEvidence] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useRegisterPageContext('brainstorm', '群聊', [
    { label: '线程', value: thread?.topic ?? '未开启' },
    { label: '轮次', value: thread ? `${thread.turns}/${thread.max_turns}` : '—' },
    { label: '时点', value: new Date(asOf).toLocaleDateString('zh-CN') },
  ]);
  // 结构化视图上下文：把当前群聊线程登记为可追溯资源，供 Copilot 按需拉取。
  useRegisterViewContext({
    resources: thread ? [`brainstorm://${thread.id}`] : [],
    selection: null,
  });

  const openThread = useCallback(async () => {
    if (!activeSessionId) {
      setError('请先在工作台选择一个会话');
      return;
    }
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await orpcClient.collab.brainstormOpen({
        session_id: activeSessionId,
        topic: topic.slice(0, 120),
      });
      client.setQueryData(['brainstorm', activeSessionId], res.thread);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [client, activeSessionId, topic]);

  const send = useCallback(async () => {
    if (!thread || !activeSessionId) return;
    const content = draft.trim();
    if (!content) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const uris = evidence
        .split(/[\s,，;；]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await orpcClient.collab.brainstormPost({
        threadId: thread.id,
        role,
        source_session: activeSessionId,
        content,
        evidence_uris: uris,
      });
      client.setQueryData<BrainstormThreadView | null>(['brainstorm', activeSessionId], (current) =>
        current?.id === thread.id ? res.thread : current,
      );
      if (!res.ok) {
        setError(res.reason);
        return;
      }
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [client, thread, draft, evidence, role, activeSessionId]);

  const promote = useCallback(
    async (messageId: string) => {
      if (!thread) return;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const res = await orpcClient.collab.brainstormPromote({ threadId: thread.id, message_id: messageId });
        if (!res.ok) {
          setError(res.reason ?? '提为提案失败');
          return;
        }
        setNotice('已提为提案，等待人工审批');
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [thread],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden p-4">
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-4">
        <div className="flex items-baseline justify-between gap-3">
          <h1 className="text-subtitle font-semibold tracking-[-0.01em]">群聊</h1>
        </div>
        <div className="mt-3 flex gap-2">
          <input
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder="群聊主题"
            aria-label="群聊主题"
            className="h-9 min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-3 text-body text-[var(--text-primary)] outline-none focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
          />
          <button
            type="button"
            onClick={openThread}
            disabled={busy}
            className={cn(
              'h-9 shrink-0 rounded-md px-4 text-body font-medium transition-colors duration-[var(--dur-fast)] disabled:opacity-60',
              // 同一屏只留一个主操作：没有线程时「开启群聊」是唯一动作，有线程后让位给「发送」。
              thread
                ? 'border border-[var(--border-default)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                : 'bg-[var(--accent-primary)] text-[var(--accent-ink)]',
            )}
          >
            开启群聊
          </button>
        </div>
        {thread ? (
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-meta text-[var(--text-tertiary)]">
            <span>编号 {thread.id}</span>
            <span>
              轮次 {thread.turns}/{thread.max_turns}
            </span>
            <span>
              token {formatTokenCount(thread.tokens_used)}/{formatTokenCount(thread.max_tokens)}
            </span>

            <span>状态 {thread.status === 'open' ? '进行中' : '已结束'}</span>
          </div>
        ) : null}
      </section>

      {error ? <p className="text-dense text-[var(--danger-ink)]">{error}</p> : null}
      {notice ? <p className="text-dense text-[var(--ok-ink)]">{notice}</p> : null}

      <section
        aria-label="群聊消息"
        className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3"
      >
        {thread && thread.messages.length > 0 ? (
          <ul className="flex flex-col gap-2.5">
            {thread.messages.map((m) => (
              <li
                key={m.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-inset)] p-3"
              >
                <div className="flex items-center gap-2 text-meta text-[var(--text-tertiary)]">
                  <span className="rounded-full bg-[var(--surface-elevated)] px-2 py-0.5 text-[var(--text-secondary)]">
                    {ROLE_LABEL[m.role]}
                  </span>
                  <span>{m.source_session}</span>
                  <span className="ml-auto">{m.evidence_uris.length} 条证据</span>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-body text-[var(--text-primary)]">{m.content}</p>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => promote(m.id)}
                    disabled={busy || m.evidence_uris.length === 0}
                    title={m.evidence_uris.length === 0 ? '需先绑定证据' : undefined}
                    className="ml-auto h-7 rounded-md border border-[var(--border-subtle)] px-2.5 text-dense text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] disabled:opacity-50"
                  >
                    提为提案
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-2 text-dense text-[var(--text-tertiary)]">
            {thread ? '还没有发言。' : '先开启一个群聊线程。'}
          </p>
        )}
      </section>

      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-base)] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-meta text-[var(--text-tertiary)]">发言角色</span>
          <Select
            value={role}
            onValueChange={(value) => setRole(value as BrainstormRole)}
            options={ROLES.map((r) => ({ value: r.id, label: r.label }))}
            ariaLabel="发言角色"
            size="sm"
            className="w-auto"
          />
          <input
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            placeholder="证据链接，空格分隔"
            aria-label="证据 URI"
            className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 text-dense text-[var(--text-primary)] outline-none"
          />
        </div>
        <div className="mt-2 flex gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="写一条发言…"
            aria-label="发言内容"
            rows={3}
            className={cn(
              'min-h-0 min-w-0 flex-1 resize-none rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] p-2.5 text-body text-[var(--text-primary)] outline-none',
              'focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]',
            )}
          />
          <button
            type="button"
            onClick={send}
            disabled={busy || !thread || !draft.trim()}
            className="h-9 shrink-0 self-end rounded-md bg-[var(--accent-primary)] px-4 text-body font-medium text-[var(--accent-ink)] transition-opacity duration-[var(--dur-fast)] disabled:opacity-60"
          >
            发送
          </button>
        </div>
      </section>
    </div>
  );
}
