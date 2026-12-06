import { IconButton, Popover, PopoverContent, PopoverTrigger, Select, Tooltip } from '@cbr-maw/design-system';
import { useQueryClient } from '@tanstack/react-query';
import { AtSign, Eye, Globe, Loader2, Paperclip, Plus, Send, Sparkles, Square } from 'lucide-react';
import type React from 'react';
import { useRef, useState } from 'react';
import TextareaAutosize from 'react-textarea-autosize';
import { orpcClient } from '../../lib/orpc';
import { useChatSlice, useChatStore } from '../../store/chat';
import { type ReasoningEffort, useUiStore } from '../../store/ui';

/**
 * 输入区：草稿按会话保存在运行时切片里，切会话不丢；
 * 左侧 `+` 提供与主流 AI 工作台一致的 Add Context 菜单（自动入库上传、@ 引用、当前视图、网页抓取），
 * 并提供思考强度（低 / 中 / 高）实时切换。
 */
export const ChatComposer: React.FC<{
  sessionId: string | null;
  running: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
  placeholder?: string;
  above?: React.ReactNode;
  className?: string;
}> = ({ sessionId, running, onSend, onStop, placeholder, above, className }) => {
  const queryClient = useQueryClient();
  const slice = useChatSlice(sessionId);
  const setDraft = useChatStore((s) => s.setDraft);
  const reasoningEffort = useUiStore((s) => s.reasoningEffort);
  const setReasoningEffort = useUiStore((s) => s.setReasoningEffort);
  const [menuOpen, setMenuOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const draft = slice?.draft ?? '';

  const appendToDraft = (snippet: string) => {
    if (!sessionId) return;
    const prefix = draft.trim() ? `${draft.trimEnd()} ` : '';
    setDraft(sessionId, `${prefix}${snippet}`);
    setMenuOpen(false);
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files?.length || !sessionId) return;
    setMenuOpen(false);
    setUploading(true);
    try {
      const notes: string[] = [];
      for (const file of Array.from(files)) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const res = await orpcClient.knowledge.uploadDrop({ name: file.name, bytes });
        useChatStore.getState().appendNote(sessionId, `已自动入库 ${file.name}：${res.summary ?? '完成'}`);
        notes.push(file.name);
      }
      if (notes.length > 0) {
        appendToDraft(`[已入库文件: ${notes.join(', ')}] `);
      }
      void queryClient.invalidateQueries({ queryKey: ['library-sources'] });
    } catch (err) {
      useChatStore
        .getState()
        .appendNote(sessionId, `文件自动入库失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const submit = () => {
    const text = draft.trim();
    if (!text || running || !sessionId) return;
    setDraft(sessionId, '');
    onSend(text);
  };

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
        accept=".pdf,.docx,.csv,.xlsx,.xls,.md,.txt,.png,.jpg,.jpeg,.webp"
        className="hidden"
        onChange={(e) => void handleUploadFiles(e.target.files)}
      />
      <div className="rounded-xl border border-[var(--border-default)] bg-[var(--surface-inset)]/80 p-1.5 transition-colors focus-within:border-[var(--border-strong)] focus-within:ring-1 focus-within:ring-[var(--focus-ring)]">
        <TextareaAutosize
          value={draft}
          minRows={1}
          maxRows={6}
          aria-label="向工作台提问"
          placeholder={placeholder ?? '问当前页面…'}
          onChange={(event) => {
            if (sessionId) setDraft(sessionId, event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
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
                <IconButton label="添加上下文" disabled={!sessionId || uploading}>
                  {uploading ? (
                    <Loader2 className="size-3.5 animate-spin" strokeWidth={1.8} />
                  ) : (
                    <Plus className="size-3.5" strokeWidth={1.8} />
                  )}
                </IconButton>
              </PopoverTrigger>
              <PopoverContent align="start" side="top" className="w-52 p-1.5">
                <div className="px-2 py-1 text-meta font-medium text-[var(--text-tertiary)]">添加上下文</div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-dense text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <Paperclip className="size-3.5 text-[var(--text-secondary)]" strokeWidth={1.8} />
                  <span>上传文件并自动入库</span>
                </button>
                <button
                  type="button"
                  onClick={() => appendToDraft('kb://')}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-dense text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <AtSign className="size-3.5 text-[var(--text-secondary)]" strokeWidth={1.8} />
                  <span>引用知识 / 图谱 Wiki</span>
                </button>
                <button
                  type="button"
                  onClick={() => appendToDraft('view://current ')}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-dense text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
                >
                  <Eye className="size-3.5 text-[var(--text-secondary)]" strokeWidth={1.8} />
                  <span>当前页面视图</span>
                </button>
                <button
                  type="button"
                  onClick={() => appendToDraft('https://')}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-dense text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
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
                onValueChange={(v) => setReasoningEffort(v as ReasoningEffort)}
                options={[
                  { value: 'low', label: '思考：精简' },
                  { value: 'medium', label: '思考：标准' },
                  { value: 'high', label: '思考：深度' },
                ]}
              />
            </div>
          </div>

          {running ? (
            <Tooltip content="停止生成" side="top">
              <IconButton label="停止生成" tone="danger" onClick={onStop}>
                <Square className="size-3" strokeWidth={2} />
              </IconButton>
            </Tooltip>
          ) : (
            <IconButton
              label="发送"
              onClick={submit}
              disabled={!draft.trim() || !sessionId}
              className="bg-[var(--accent-primary)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] hover:text-[var(--accent-ink)] disabled:opacity-40"
            >
              <Send className="size-3.5" strokeWidth={1.8} />
            </IconButton>
          )}
        </div>
      </div>
    </div>
  );
};
