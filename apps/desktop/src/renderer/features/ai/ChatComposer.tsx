import { IconButton, Popover, PopoverContent, PopoverTrigger, Select, Tooltip } from '@cbr-maw/design-system';
import { AtSign, Eye, Globe, Loader2, Paperclip, Plus, Send, Sparkles, Square } from 'lucide-react';
import type React from 'react';
import { useRef, useState } from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import { stageAttachmentFiles } from '../../lib/attachments';
import { useChatSlice, useChatStore } from '../../store/chat';
import { type ReasoningEffort, useUiStore } from '../../store/ui';
import { DraftContextChips } from './DraftContextChips';

/**
 * 输入区：草稿、引用与待发送附件按会话保存。
 * 上传只落盘，发送后 agent 才自主解析；引用作为独立上下文块呈现。
 */
export const ChatComposer: React.FC<{
  sessionId: string | null;
  running: boolean;
  onSend: (text: string) => void;
  onInterject?: (text: string) => void;
  onStop: () => void;
  placeholder?: string;
  above?: React.ReactNode;
  className?: string;
}> = ({ sessionId, running, onSend, onInterject, onStop, placeholder, above, className }) => {
  const slice = useChatSlice(sessionId);
  const setDraft = useChatStore((s) => s.setDraft);
  const reasoningEffort = useUiStore((s) => s.reasoningEffort);
  const setReasoningEffort = useUiStore((s) => s.setReasoningEffort);
  const [menuOpen, setMenuOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const draft = slice?.draft ?? '';
  const attachments = slice?.attachments ?? [];
  const quotes = slice?.quotes ?? [];
  const saving = attachments.some((file) => file.status === 'saving');
  const readyAttachments = attachments.filter((file) => file.status === 'ready');
  const hasInput = Boolean(draft.trim() || quotes.length > 0 || readyAttachments.length > 0);
  const blockedByFailure =
    !draft.trim() &&
    quotes.length === 0 &&
    readyAttachments.length === 0 &&
    attachments.some((file) => file.status === 'error');
  const waiting = Boolean(running && slice?.phase === 'waiting' && !slice?.pendingAction);

  const appendToDraft = (snippet: string) => {
    if (!sessionId) return;
    const prefix = draft.trim() ? `${draft.trimEnd()} ` : '';
    setDraft(sessionId, `${prefix}${snippet}`);
    setMenuOpen(false);
  };

  const stageFiles = async (files: FileList | File[]) => {
    if (!files.length || !sessionId) return;
    setMenuOpen(false);
    await stageAttachmentFiles(sessionId, files);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const submit = () => {
    if (!sessionId || saving || !hasInput || blockedByFailure) return;
    if (running) {
      if (!waiting || !onInterject || !draft.trim()) return;
      setDraft(sessionId, '');
      onInterject(draft.trim());
      return;
    }
    const text = draft.trim();
    onSend(text);
  };

  const sendLabel = saving ? '正在保存附件' : blockedByFailure ? '附件保存失败，请重试或移除' : '发送';

  return (
    <div className={className}>
      {above}
      {running && slice?.statusText ? (
        <div
          role="status"
          aria-live="polite"
          className="mb-1.5 flex items-center gap-1.5 px-0.5 text-meta text-[var(--text-tertiary)]"
        >
          <Loader2 className="size-3 shrink-0 animate-spin" strokeWidth={1.9} />
          <span className="truncate">{slice.statusText}</span>
        </div>
      ) : null}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.tsv,.md,.txt,.json,.jsonl,.zip,.epub,.mobi,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tif,.tiff"
        className="hidden"
        onChange={(event) => void stageFiles(event.target.files ?? [])}
      />
      <div className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-inset)]/80 p-1.5 transition-colors focus-within:border-[var(--border-strong)] focus-within:ring-1 focus-within:ring-[var(--focus-ring)]">
        {sessionId ? <DraftContextChips sessionId={sessionId} /> : null}
        <TextareaAutosize
          value={draft}
          minRows={1}
          maxRows={6}
          aria-label="向工作台提问"
          placeholder={placeholder ?? '问当前页面…'}
          onChange={(event) => sessionId && setDraft(sessionId, event.target.value)}
          onPaste={(event) => {
            const files = Array.from(event.clipboardData.files);
            if (files.length > 0) {
              event.preventDefault();
              void stageFiles(files);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          className="min-h-9 w-full resize-none bg-transparent p-1 text-dense leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
        />
        <div className="mt-1 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <Popover open={menuOpen} onOpenChange={setMenuOpen}>
              <PopoverTrigger asChild>
                <IconButton label="添加上下文" disabled={!sessionId}>
                  <Plus className="size-3.5" strokeWidth={1.8} />
                </IconButton>
              </PopoverTrigger>
              <PopoverContent align="start" side="top" className="w-52 p-1.5">
                <div className="px-2 py-1 text-meta font-medium text-[var(--text-tertiary)]">添加上下文</div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-dense text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Paperclip className="size-3.5 text-[var(--text-secondary)]" strokeWidth={1.8} />
                  <span>上传文件，发送后处理</span>
                </button>
                <button
                  type="button"
                  onClick={() => appendToDraft('kb://')}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-dense text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <AtSign className="size-3.5 text-[var(--text-secondary)]" strokeWidth={1.8} />
                  <span>引用知识 / 图谱 Wiki</span>
                </button>
                <button
                  type="button"
                  onClick={() => appendToDraft('view://current ')}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-dense text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Eye className="size-3.5 text-[var(--text-secondary)]" strokeWidth={1.8} />
                  <span>当前页面视图</span>
                </button>
                <button
                  type="button"
                  onClick={() => appendToDraft('https://')}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-dense text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Globe className="size-3.5 text-[var(--text-secondary)]" strokeWidth={1.8} />
                  <span>网页抓取链接</span>
                </button>
              </PopoverContent>
            </Popover>

            <div className="flex items-center gap-1 pl-0.5">
              <Sparkles className="size-3 text-[var(--text-tertiary)]" strokeWidth={1.8} />
              <Select
                ariaLabel="思考强度"
                size="sm"
                value={reasoningEffort}
                onValueChange={(value) => setReasoningEffort(value as ReasoningEffort)}
                options={[
                  { value: 'low', label: '思考：精简' },
                  { value: 'medium', label: '思考：标准' },
                  { value: 'high', label: '思考：深度' },
                ]}
              />
            </div>
          </div>

          {running ? (
            <div className="flex items-center gap-1">
              {waiting ? (
                <IconButton
                  label="发送插话"
                  onClick={submit}
                  disabled={!draft.trim() || !sessionId}
                  className="bg-[var(--accent-primary)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] hover:text-[var(--accent-ink)] disabled:opacity-40"
                >
                  <Send className="size-3.5" strokeWidth={1.8} />
                </IconButton>
              ) : null}
              <Tooltip content="停止生成" side="top">
                <IconButton label="停止生成" tone="danger" onClick={onStop}>
                  <Square className="size-3" strokeWidth={2} />
                </IconButton>
              </Tooltip>
            </div>
          ) : (
            <Tooltip content={sendLabel} side="top">
              <span className="inline-flex">
                <IconButton
                  label={sendLabel}
                  onClick={submit}
                  disabled={!hasInput || saving || blockedByFailure || !sessionId}
                  className="bg-[var(--accent-primary)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] hover:text-[var(--accent-ink)] disabled:opacity-40"
                >
                  {saving ? (
                    <Loader2 className="size-3.5 animate-spin" strokeWidth={1.8} />
                  ) : (
                    <Send className="size-3.5" strokeWidth={1.8} />
                  )}
                </IconButton>
              </span>
            </Tooltip>
          )}
        </div>
      </div>
    </div>
  );
};
