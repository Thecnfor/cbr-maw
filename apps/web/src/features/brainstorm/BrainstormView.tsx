import { cn } from '@cbr-maw/design-system';
import { useCallback, useState } from 'react';
import {
  type BrainstormRole,
  type BrainstormThreadView,
  openBrainstormThread,
  postBrainstormMessage,
  promoteBrainstormMessage,
} from '../../lib/api';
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
 * Brainstorm 群聊页（harness-redesign §9.2 / D4b）。
 *
 * 半透膜模型「读共享 · 写沙箱」：发言一律落 `hypothesis` 级沙箱，绝不自动写入
 * 正式黑板 / L2 Wiki；只有人工点击「提为提案」且发言绑定了证据，才进收件箱人审。
 */
export const BrainstormView: React.FC = () => {
  const asOf = useCaseStore((s) => s.asOf);
  const activeSessionId = useAgentSessionStore((s) => s.activeSessionId);

  const [topic, setTopic] = useState('跨境金融压力与传导路径');
  const [thread, setThread] = useState<BrainstormThreadView | null>(null);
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
      const res = await openBrainstormThread({
        session_id: activeSessionId,
        topic: topic.slice(0, 120),
      });
      setThread(res.thread);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [activeSessionId, topic]);

  const send = useCallback(async () => {
    if (!thread) return;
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
      const res = await postBrainstormMessage(thread.id, {
        role,
        source_session: activeSessionId ?? 'unknown',
        content,
        evidence_uris: uris,
      });
      if (!res.ok) {
        setError(res.reason ?? '发言被沙箱拒绝');
        return;
      }
      if (res.message) {
        setThread((prev) =>
          prev
            ? {
                ...prev,
                turns: prev.turns + 1,
                messages: [...prev.messages, res.message as NonNullable<typeof res.message>],
              }
            : prev,
        );
      }
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [thread, draft, evidence, role, activeSessionId]);

  const promote = useCallback(
    async (messageId: string) => {
      if (!thread) return;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const res = await promoteBrainstormMessage(thread.id, { message_id: messageId });
        if (!res.ok) {
          setError(res.reason ?? '晋升被拒绝');
          return;
        }
        setNotice(`已提为提案 ${res.proposal_id ?? ''}，等待本地收件箱人工审批`);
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
          <h1 className="text-subtitle font-semibold tracking-[-0.01em]">群聊 · 头脑风暴沙箱</h1>
          <span className="text-meta text-[var(--text-tertiary)]">读共享 · 写沙箱 · 发言恒为 hypothesis</span>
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
            className="h-9 shrink-0 rounded-md bg-[var(--accent-primary)] px-4 text-body font-medium text-[var(--accent-ink)] transition-opacity duration-[var(--dur-fast)] disabled:opacity-60"
          >
            开启群聊
          </button>
        </div>
        {thread ? (
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-meta text-[var(--text-tertiary)]">
            <span>线程 {thread.id}</span>
            <span>
              轮次 {thread.turns}/{thread.max_turns}
            </span>
            <span>
              token {thread.tokens_used}/{thread.max_tokens}
            </span>
            <span>状态 {thread.status === 'open' ? '进行中' : '已收敛关闭'}</span>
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
                  <span className="text-meta text-[var(--text-tertiary)]">沙箱 · 不自动晋升</span>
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
          <label htmlFor="brainstorm-role" className="text-meta text-[var(--text-tertiary)]">
            发言角色
          </label>
          <select
            id="brainstorm-role"
            value={role}
            onChange={(e) => setRole(e.target.value as BrainstormRole)}
            className="h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 text-dense text-[var(--text-primary)] outline-none"
          >
            {ROLES.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          <input
            value={evidence}
            onChange={(e) => setEvidence(e.target.value)}
            placeholder="证据 URI（空格分隔，晋升前必须绑定）"
            aria-label="证据 URI"
            className="h-8 min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2 text-dense text-[var(--text-primary)] outline-none"
          />
        </div>
        <div className="mt-2 flex gap-2">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="写一条沙箱发言…"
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
};
