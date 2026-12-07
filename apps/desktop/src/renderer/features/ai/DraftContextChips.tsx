import type { ChatQuote } from '@cbr-maw/contracts';
import { IconButton, Popover, PopoverContent, PopoverTrigger } from '@cbr-maw/design-system';
import { AlertCircle, Check, FileText, Loader2, Quote, RotateCcw, X } from 'lucide-react';
import type React from 'react';
import { retryAttachment } from '../../lib/attachments';
import { type DraftAttachment, useChatStore } from '../../store/chat';

const QUOTE_SOURCE: Record<ChatQuote['role'], string> = {
  assistant: '助手回复',
  user: '你的消息',
  page: '当前页面',
};

export const QuoteExcerpt: React.FC<{
  quote: ChatQuote;
  onRemove?: () => void;
}> = ({ quote, onRemove }) => {
  return (
    <div className="group/quote relative min-w-0 flex-1 basis-56 overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--surface-elevated)]">
      <span aria-hidden className="absolute inset-y-0 left-0 w-0.5 bg-[var(--accent-primary)]/55" />
      <div className="flex items-center gap-1.5 py-1 pl-2.5 pr-1">
        <Quote className="size-3 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.8} />
        <span className="truncate text-meta font-medium text-[var(--text-secondary)]">
          {quote.source_title || QUOTE_SOURCE[quote.role]}
        </span>
        <span className="text-meta text-[var(--text-tertiary)]">引用</span>
        {onRemove ? (
          <IconButton
            label="移除这条引用"
            className="ml-auto size-5 shrink-0 opacity-60 transition-opacity group-hover/quote:opacity-100 focus-visible:opacity-100"
            onClick={onRemove}
          >
            <X className="size-3" strokeWidth={1.9} />
          </IconButton>
        ) : null}
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            title="阅读完整引用"
            className="line-clamp-2 w-full cursor-pointer px-2.5 pb-2 pr-6 text-left text-meta leading-relaxed text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {quote.text}
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          side="top"
          className="max-h-72 w-[min(440px,80vw)] overflow-y-auto whitespace-pre-wrap text-dense leading-relaxed"
        >
          <div className="mb-1.5 text-meta font-medium text-[var(--text-tertiary)]">
            {quote.source_title || QUOTE_SOURCE[quote.role]}
          </div>
          {quote.text}
        </PopoverContent>
      </Popover>
    </div>
  );
};

const AttachmentChip: React.FC<{
  sessionId: string;
  file: DraftAttachment;
  onRemove: () => void;
}> = ({ sessionId, file, onRemove }) => {
  const failed = file.status === 'error';
  const saving = file.status === 'saving';
  return (
    <span
      title={file.error ?? file.hint ?? file.name}
      className={`inline-flex h-7 max-w-[260px] items-center gap-1.5 rounded-md border px-2 text-meta ${
        failed
          ? 'border-[var(--danger-border)] bg-[var(--danger-tint)] text-[var(--danger-ink)]'
          : 'border-[var(--border-default)] bg-[var(--surface-elevated)] text-[var(--text-secondary)]'
      }`}
    >
      {saving ? (
        <Loader2 className="size-3 shrink-0 animate-spin" strokeWidth={1.8} />
      ) : failed ? (
        <AlertCircle className="size-3 shrink-0" strokeWidth={1.8} />
      ) : (
        <FileText className="size-3 shrink-0 text-[var(--text-tertiary)]" strokeWidth={1.7} />
      )}
      <span className="truncate">{file.name}</span>
      {failed ? (
        <button
          type="button"
          onClick={() => void retryAttachment(sessionId, file.localId)}
          className="flex shrink-0 items-center gap-0.5 rounded px-0.5 text-meta font-medium hover:underline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
        >
          <RotateCcw className="size-2.5" strokeWidth={2} />
          重试
        </button>
      ) : file.status === 'ready' ? (
        <Check className="size-2.5 shrink-0 text-[var(--ok-ink)]" strokeWidth={2.2} />
      ) : null}
      <button
        type="button"
        aria-label={`移除附件 ${file.name}`}
        onClick={onRemove}
        className="shrink-0 rounded p-0.5 text-[var(--text-tertiary)] transition-colors hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
      >
        <X className="size-2.5" strokeWidth={2} />
      </button>
    </span>
  );
};

export const DraftContextChips: React.FC<{ sessionId: string }> = ({ sessionId }) => {
  const attachments = useChatStore((state) => state.slices[sessionId]?.attachments ?? []);
  const quotes = useChatStore((state) => state.slices[sessionId]?.quotes ?? []);
  const removeAttachment = useChatStore((state) => state.removeAttachment);
  const removeQuote = useChatStore((state) => state.removeQuote);
  if (attachments.length === 0 && quotes.length === 0) return null;
  return (
    <fieldset className="mb-1.5 min-w-0 space-y-1.5 border-0 p-0" aria-label="待发送上下文">
      {quotes.length > 0 ? (
        <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
          {quotes.map((quote) => (
            <QuoteExcerpt key={quote.id} quote={quote} onRemove={() => removeQuote(sessionId, quote.id)} />
          ))}
        </div>
      ) : null}
      {attachments.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {attachments.map((file) => (
            <AttachmentChip
              key={file.localId}
              sessionId={sessionId}
              file={file}
              onRemove={() => removeAttachment(sessionId, file.localId)}
            />
          ))}
        </div>
      ) : null}
    </fieldset>
  );
};
