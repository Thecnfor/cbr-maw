import type { ChatQuoteInput } from '@cbr-maw/contracts';
import { Button, Surface, Tooltip } from '@cbr-maw/design-system';
import { Copy, Quote } from 'lucide-react';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { copyText } from '../../lib/clipboard';

interface SelectionState {
  text: string;
  messageId: string | null;
  role: 'user' | 'assistant' | 'page';
  left: number;
  top: number;
}

/**
 * 对话区选中文字后的就地操作。
 *
 * 只作用于单个对话容器；复制与「引用到输入」都是本地动作，不触发 Agent。
 * 其他区域保持桌面应用的不可选中策略。
 */
export const SelectionActions: React.FC<{
  containerRef: React.RefObject<HTMLElement | null>;
  onQuote: (quote: ChatQuoteInput) => void;
  messageId?: string | null;
}> = ({ containerRef, onQuote, messageId = null }) => {
  const [selection, setSelection] = useState<SelectionState | null>(null);
  const [copied, setCopied] = useState(false);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    const hide = () => setSelection(null);

    const evaluate = () => {
      const container = containerRef.current;
      const sel = window.getSelection();
      if (!container || !sel || sel.rangeCount === 0 || sel.isCollapsed) {
        hide();
        return;
      }
      const text = sel.toString().trim();
      if (text.length < 2) {
        hide();
        return;
      }
      const range = sel.getRangeAt(0);
      if (!container.contains(range.commonAncestorContainer)) {
        hide();
        return;
      }
      const anchor =
        range.commonAncestorContainer instanceof Element
          ? range.commonAncestorContainer
          : range.commonAncestorContainer.parentElement;
      const messageEl = anchor?.closest<HTMLElement>('[data-message-id]');
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      setCopied(false);
      const role = messageEl?.dataset.msgRole;
      setSelection({
        text,
        messageId: messageEl?.dataset.messageId ?? messageId,
        role: role === 'user' || role === 'assistant' ? role : 'page',
        left: Math.min(window.innerWidth - 24, Math.max(24, rect.left + rect.width / 2)),
        top: Math.max(48, rect.top - 8),
      });
    };

    const onMouseUp = () => {
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
      // 等浏览器把选区落定后再读取。
      hideTimer.current = window.setTimeout(evaluate, 0);
    };

    document.addEventListener('mouseup', onMouseUp);
    containerRef.current?.addEventListener('scroll', hide, { passive: true });
    window.addEventListener('resize', hide);
    return () => {
      document.removeEventListener('mouseup', onMouseUp);
      containerRef.current?.removeEventListener('scroll', hide);
      window.removeEventListener('resize', hide);
      if (hideTimer.current) window.clearTimeout(hideTimer.current);
    };
  }, [containerRef, messageId]);

  if (!selection) return null;

  return createPortal(
    <Surface
      padding="sm"
      className="fixed z-[var(--z-modal)] flex -translate-x-1/2 -translate-y-full items-center gap-0.5 p-1 shadow-[var(--shadow-e3)]"
      style={{ left: selection.left, top: selection.top }}
      role="toolbar"
      aria-label="选中文字操作"
    >
      <Tooltip content="复制">
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-meta"
          onClick={() => {
            void copyText(selection.text);
            setCopied(true);
            window.setTimeout(() => setSelection(null), 300);
          }}
        >
          <Copy className="size-3" strokeWidth={1.8} />
          {copied ? '已复制' : '复制'}
        </Button>
      </Tooltip>
      <Tooltip content="引用到输入框">
        <Button
          variant="ghost"
          size="sm"
          className="h-6 px-1.5 text-meta"
          onClick={() => {
            onQuote({
              text: selection.text,
              message_id: selection.messageId,
              role: selection.role,
            });
            setSelection(null);
          }}
        >
          <Quote className="size-3" strokeWidth={1.8} />
          引用
        </Button>
      </Tooltip>
    </Surface>,
    document.body,
  );
};
