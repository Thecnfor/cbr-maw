import type { AgentMessage, AgentMessagePart, AgentToolTrace } from '@cbr-maw/contracts';

/** 历史中的空正文消息可能仍携带引用或附件，不能因 content 为空而丢弃。 */
export function messagePromptContent(message: AgentMessage): string {
  const quotes = (message.quotes ?? [])
    .map((quote) => `[引用原文｜${quote.source_title ?? quote.role}]\n${quote.text.slice(0, 6000)}`)
    .join('\n\n');
  const attachments = (message.attachments ?? []).map((file) => `[附件：${file.name}]`).join('\n');
  return [message.content, quotes, attachments].filter(Boolean).join('\n\n');
}

export function optimisticUserMessage(input: {
  id: string;
  sessionId: string;
  content: string;
  attachments: AgentMessage['attachments'];
  quotes: AgentMessage['quotes'];
}): AgentMessage {
  return {
    id: input.id,
    session_id: input.sessionId,
    role: 'user',
    content: input.content,
    created_at: new Date().toISOString(),
    citations: [],
    tools: [],
    surface_ids: [],
    parts: [],
    parent_id: null,
    stop_reason: 'done',
    attachments: input.attachments,
    quotes: input.quotes,
  };
}

export function dedupeMessages(list: AgentMessage[]): AgentMessage[] {
  const seen = new Set<string>();
  return list.filter((message) => {
    if (seen.has(message.id)) return false;
    seen.add(message.id);
    return true;
  });
}

/** parts 为空时从旧结构派生，保证历史消息也能按新 UI 渲染。 */
export function partsOf(message: AgentMessage): AgentMessagePart[] {
  const existing = message.parts ?? [];
  if (existing.length > 0) return existing;
  if (message.role === 'user') {
    return message.content ? [{ type: 'text', step: 0, text: message.content }] : [];
  }
  const parts: AgentMessagePart[] = [];
  parts.push({ type: 'step-start', step: 0 });
  if (message.content) parts.push({ type: 'text', step: 0, text: message.content });
  for (const trace of message.tools ?? []) parts.push({ type: 'tool', step: 0, trace });
  return parts;
}

export function appendDelta(
  parts: AgentMessagePart[],
  type: 'text' | 'reasoning',
  delta: string,
  step: number,
): AgentMessagePart[] {
  const last = parts[parts.length - 1];
  if (last?.type === type && last.step === step) {
    const next = [...parts];
    next[next.length - 1] = { ...last, text: last.text + delta };
    return next;
  }
  return [...parts, { type, step, text: delta }];
}

export function upsertToolPart(
  parts: AgentMessagePart[],
  trace: AgentToolTrace,
  step: number,
): AgentMessagePart[] {
  const index = parts.findIndex((part) => part.type === 'tool' && part.trace.id === trace.id);
  if (index < 0) return [...parts, { type: 'tool', step, trace }];
  const next = [...parts];
  next[index] = { type: 'tool', step, trace };
  return next;
}

export function setStepDuration(
  parts: AgentMessagePart[],
  step: number,
  durationMs: number,
): AgentMessagePart[] {
  return parts.map((part) =>
    part.type === 'step-start' && part.step === step ? { ...part, duration_ms: durationMs } : part,
  );
}
