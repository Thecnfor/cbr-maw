import { Button, cn, Field } from '@cbr-maw/design-system';
import { Check, MessageSquare, RotateCcw } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { sendAssistant } from '../../lib/askAssistant';
import type { Annotation } from '../../lib/types';

interface AnnotationRailProps {
  annotations: Annotation[];
  busy: boolean;
  onAdd: (input: { text: string; quote?: string; anchorId?: string; parentId?: string }) => Promise<boolean>;
  onToggleStatus: (annotationId: string, nextStatus: 'open' | 'resolved') => Promise<void>;
}

/**
 * 文档边栏批注轨：支持划词摘录批注、线程回复、@研判助手派单核查与标记已解决。
 */
export const AnnotationRail: React.FC<AnnotationRailProps> = ({
  annotations,
  busy,
  onAdd,
  onToggleStatus,
}) => {
  const [newText, setNewText] = useState('');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  const roots = annotations.filter((a) => !a.parent_id);
  const repliesByParent = new Map<string, Annotation[]>();
  for (const a of annotations) {
    if (!a.parent_id) continue;
    const list = repliesByParent.get(a.parent_id) ?? [];
    list.push(a);
    repliesByParent.set(a.parent_id, list);
  }

  const openCount = roots.filter((r) => r.status !== 'resolved').length;

  const submitRoot = async () => {
    const trimmed = newText.trim();
    if (!trimmed) return;
    const ok = await onAdd({ text: trimmed });
    if (ok) {
      setNewText('');
      if (trimmed.includes('@')) {
        void sendAssistant(`针对当前研判案卷批注：${trimmed}`);
      }
    }
  };

  const submitReply = async (parent: Annotation) => {
    const draft = (replyDrafts[parent.id] ?? '').trim();
    if (!draft) return;
    const ok = await onAdd({ text: draft, parentId: parent.id });
    if (ok) {
      setReplyDrafts((prev) => ({ ...prev, [parent.id]: '' }));
      if (draft.includes('@')) {
        void sendAssistant(`针对批注「${parent.quote ?? parent.text}」的回复：${draft}`);
      }
    }
  };

  return (
    <aside aria-label="文档批注" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-dense font-semibold text-[var(--text-primary)]">
          <MessageSquare className="size-3.5 text-[var(--text-tertiary)]" strokeWidth={1.7} />
          <span>文档批注</span>
          <span className="meta">({openCount} 未决)</span>
        </div>
      </div>

      <div className="flex gap-1.5">
        <Field
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void submitRoot();
            }
          }}
          placeholder="添加整卷批注或 @研判助手…"
          aria-label="添加整卷批注"
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={busy || !newText.trim()}
          onClick={() => void submitRoot()}
        >
          记录
        </Button>
      </div>

      {roots.length === 0 ? (
        <p className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-3 py-2.5 text-meta text-[var(--text-tertiary)]">
          在左侧正文划选任意句子即可添加划词批注，或在此直接输入。
        </p>
      ) : (
        <div className="space-y-2.5">
          {roots
            .slice()
            .reverse()
            .map((item) => {
              const resolved = item.status === 'resolved';
              const replies = repliesByParent.get(item.id) ?? [];
              return (
                <div
                  key={item.id}
                  className={cn(
                    'rounded-lg border border-[var(--border-default)] bg-[var(--surface-base)] p-2.5 text-meta transition-opacity duration-[var(--dur-fast)]',
                    resolved && 'opacity-60',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[var(--text-primary)]">
                      {item.author === 'local' ? '分析师' : item.author}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-5 px-1.5 text-meta"
                      onClick={() => void onToggleStatus(item.id, resolved ? 'open' : 'resolved')}
                    >
                      {resolved ? (
                        <>
                          <RotateCcw className="size-2.5" strokeWidth={1.8} />
                          重开
                        </>
                      ) : (
                        <>
                          <Check className="size-2.5" strokeWidth={1.8} />
                          已解决
                        </>
                      )}
                    </Button>
                  </div>

                  {item.quote ? (
                    <blockquote className="mt-1.5 border-l-2 border-[var(--warn-solid)] bg-[var(--surface-inset)] px-2 py-1 text-meta text-[var(--text-secondary)]">
                      {item.quote}
                    </blockquote>
                  ) : null}

                  <p className="mt-1.5 text-dense leading-relaxed text-pretty text-[var(--text-primary)]">
                    {item.text}
                  </p>

                  {replies.length > 0 ? (
                    <ul className="mt-2 space-y-1.5 border-l border-[var(--border-subtle)] pl-2.5">
                      {replies.map((rep) => (
                        <li key={rep.id} className="text-meta leading-relaxed text-[var(--text-secondary)]">
                          <span className="font-medium text-[var(--text-primary)]">
                            {rep.author === 'local' ? '分析师' : rep.author}：
                          </span>
                          {rep.text}
                        </li>
                      ))}
                    </ul>
                  ) : null}

                  <div className="mt-2 flex gap-1">
                    <Field
                      value={replyDrafts[item.id] ?? ''}
                      onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void submitReply(item);
                        }
                      }}
                      placeholder="回复或 @研判助手…"
                      aria-label="回复批注"
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy || !(replyDrafts[item.id] ?? '').trim()}
                      onClick={() => void submitReply(item)}
                    >
                      发送
                    </Button>
                  </div>
                </div>
              );
            })}
        </div>
      )}
    </aside>
  );
};
