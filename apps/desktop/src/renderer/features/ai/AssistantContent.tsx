import { Button, OpenUiBlock } from '@cbr-maw/design-system';
import { ChevronDown } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useMemo, useState } from 'react';
import { Streamdown } from 'streamdown';
export type OpenUiAction = string;

import { makeEvidenceResolver } from '../../lib/evidenceResolver';
import { useCaseStore } from '../../store/case';
import { useResourceDetail } from './ResourceDetail';
import { UriChip } from './UriChip';
import { humanizeUri, linkifyUrisInMarkdown, parseUri } from './uri';

/**
 * 助手消息的统一渲染：正文走 Streamdown，结构化块走 OpenUI。
 *
 * 模型可以把 openui-lang 放在 ```openui-lang 围栏里；围栏外的文字仍然按
 * Markdown 渲染。流式阶段允许不完整的代码块，结束后解析失败则退回代码块，
 * 不让用户看到空白。
 */

interface Segment {
  kind: 'prose' | 'openui';
  text: string;
  streaming: boolean;
}

const FENCE = /```(?:openui-lang|openui|a2ui)[^\n]*\n?([\s\S]*?)(?:```|$)/gi;

function splitSegments(text: string, streaming: boolean): Segment[] {
  const segments: Segment[] = [];
  let lastIndex = 0;
  // 每次调用都新建正则：共享带 g 标志的实例会把 lastIndex 泄漏到并发渲染。
  const fence = new RegExp(FENCE.source, FENCE.flags);
  for (;;) {
    const match = fence.exec(text);
    if (!match) break;
    const prose = text.slice(lastIndex, match.index);
    if (prose.trim()) segments.push({ kind: 'prose', text: prose, streaming: false });
    const closed = match[0].trimEnd().endsWith('```');
    const code = match[1] ?? '';
    if (code.trim()) segments.push({ kind: 'openui', text: code, streaming: streaming && !closed });
    lastIndex = match.index + match[0].length;
  }
  const tail = text.slice(lastIndex);
  if (tail.trim()) segments.push({ kind: 'prose', text: tail, streaming: false });
  return segments;
}

/** openui-lang 以 `root = Answer(...)` 为入口；模型偶尔省略 root，这里补齐。 */
function normalizeOpenUi(code: string): string {
  const trimmed = code.trim();
  if (!trimmed) return trimmed;
  if (/^root\s*=/m.test(trimmed)) return trimmed;
  if (/^Answer\s*\(/i.test(trimmed)) return `root = ${trimmed}`;
  // 模型只给了若干变量定义：把顶层变量收进 Answer，避免整段无法渲染。
  const names = [...trimmed.matchAll(/^([A-Za-z_]\w*)\s*=/gm)]
    .map((match) => match[1])
    .filter((name): name is string => Boolean(name) && name !== 'root');
  if (names.length > 0) return `${trimmed}\nroot = Answer([${names.join(', ')}])`;
  return `root = Answer([${trimmed}])`;
}

const OpenUiPart: React.FC<{
  code: string;
  streaming: boolean;
  onAction: (action: OpenUiAction) => void;
  busyAction: string | null;
}> = ({ code, streaming, onAction, busyAction }) => {
  const [invalid, setInvalid] = useState(false);
  const currentCard = useCaseStore((s) => s.currentCard);
  const openDetail = useResourceDetail().open;
  const resolveEvidence = useMemo(() => makeEvidenceResolver(currentCard), [currentCard]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 需要随代码片段或流式状态变化重置校验结果。
  useEffect(() => {
    // 代码变化或流结束时重新解析，避免一次瞬时错误把最终结果锁在回退态。
    setInvalid(false);
  }, [code, streaming]);

  if (invalid) {
    if (streaming) {
      return (
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] px-2.5 py-2 text-meta text-[var(--text-tertiary)]">
          生成中…
        </div>
      );
    }
    return (
      <pre className="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--surface-inset)] p-2.5 font-mono-code text-meta leading-relaxed text-[var(--text-secondary)]">
        {code}
      </pre>
    );
  }

  return (
    <OpenUiBlock
      code={normalizeOpenUi(code)}
      streaming={streaming}
      onAction={onAction}
      busyAction={busyAction}
      resolveEvidence={resolveEvidence}
      onInspectEvidence={(evidenceId) => {
        const uri = evidenceId.includes('://') ? evidenceId : `ev://${evidenceId}`;
        openDetail({ title: humanizeUri(uri), uri });
      }}
      // 流式阶段的半截语法很常见，不把它当成最终失败，免得整块闪烁。
      // Renderer 可能在渲染期同步回调，setState 必须推迟到渲染之后，
      // 否则会形成「渲染 → 父组件 setState → 再渲染」的嵌套更新。
      onValidate={(bad: boolean) => {
        if (streaming || !bad || invalid) return;
        queueMicrotask(() => setInvalid(true));
      }}
    />
  );
};

/** 超长正文默认折叠，避免一轮长回答把对话滚成论文；流式期间保持展开。 */
const LongProse: React.FC<{ text: string; streaming: boolean }> = ({ text, streaming }) => {
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const collapsible = !streaming && text.length > 1_200;
  const expanded = !collapsible || open;

  return (
    <div>
      <motion.div
        initial={streaming && !reduce ? { opacity: 0.65 } : false}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.18 }}
        className={expanded ? '' : 'relative max-h-72 overflow-hidden'}
      >
        <Streamdown
          mode={streaming ? 'streaming' : 'static'}
          className="ai-prose"
          components={{
            a: ({ href, children, ...rest }) => {
              if (href && parseUri(href)) {
                return (
                  <UriChip
                    uri={href}
                    title={typeof children === 'string' ? children : undefined}
                    variant="inline"
                    className="mx-0.5 align-baseline"
                  />
                );
              }
              return (
                <a href={href} {...rest}>
                  {children}
                </a>
              );
            },
          }}
        >
          {linkifyUrisInMarkdown(text)}
        </Streamdown>
      </motion.div>
      {collapsible ? (
        <Button
          variant="ghost"
          size="sm"
          className="mt-1 h-6 gap-1 px-1.5 text-meta text-[var(--text-tertiary)]"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <ChevronDown
            className={`size-3 transition-transform duration-[var(--dur-fast)] ${open ? 'rotate-180' : ''}`}
            strokeWidth={1.8}
          />
          {open ? '收起' : '展开全文'}
        </Button>
      ) : null}
    </div>
  );
};

export const AssistantContent: React.FC<{
  text: string;
  streaming: boolean;
  onAction: (action: OpenUiAction) => void;
  busyAction: string | null;
}> = ({ text, streaming, onAction, busyAction }) => {
  const segments = useMemo(() => splitSegments(text, streaming), [text, streaming]);

  if (!text.trim()) {
    // 空正文不给占位文案：宁可什么都不渲染，也不要往对话里塞噪声。
    return streaming ? (
      <div className="flex items-center gap-1 py-1" role="status" aria-label="正在生成">
        <span className="size-1 animate-pulse rounded-full bg-[var(--text-tertiary)]" />
        <span className="size-1 animate-pulse rounded-full bg-[var(--text-tertiary)] [animation-delay:120ms]" />
        <span className="size-1 animate-pulse rounded-full bg-[var(--text-tertiary)] [animation-delay:240ms]" />
      </div>
    ) : null;
  }

  return (
    <div className="space-y-2.5" data-assistant-answer-text>
      {segments.map((segment, index) =>
        segment.kind === 'prose' ? (
          <LongProse
            key={index}
            text={segment.text}
            streaming={segment.streaming || (streaming && index === segments.length - 1)}
          />
        ) : (
          <OpenUiPart
            key={index}
            code={segment.text}
            streaming={segment.streaming}
            onAction={onAction}
            busyAction={busyAction}
          />
        ),
      )}
    </div>
  );
};
