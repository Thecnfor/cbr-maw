import { pruneMessages, type ModelMessage } from 'ai';
import { describe, expect, it } from 'vitest';
import { pruneExploreMessages } from './explore-context.js';

function toolCall(id: string, name: string) {
  return { type: 'tool-call' as const, toolCallId: id, toolName: name, input: {} };
}

function toolResult(id: string, name: string, value: Record<string, string | number | boolean>) {
  return {
    type: 'tool-result' as const,
    toolCallId: id,
    toolName: name,
    output: { type: 'json' as const, value },
  };
}

const messages: ModelMessage[] = [
  { role: 'user' as const, content: '处理附件' },
  { role: 'assistant' as const, content: [toolCall('a', 'attachment_process')] },
  {
    role: 'tool' as const,
    content: [
      toolResult('a', 'attachment_process', { ok: true, doc_id: 'doc_real', chunks_written: 113 }),
    ],
  },
  { role: 'assistant' as const, content: [toolCall('r', 'read')] },
  { role: 'tool' as const, content: [toolResult('r', 'read', { ok: false, reason: 'E_NOT_FOUND' })] },
  { role: 'user' as const, content: '继续' },
];

describe('explore message context', () => {
  it('SDK baseline demonstrates old pruning removes the attachment receipt', () => {
    const old = JSON.stringify(pruneMessages({ messages, toolCalls: 'before-last-2-messages' }));
    expect(old).not.toContain('doc_real');
  });

  it('keeps attachment processing receipts while pruning other old tools', () => {
    const result = JSON.stringify(pruneExploreMessages(messages));
    expect(result).toContain('doc_real');
    expect(result).toContain('attachment_process');
  });
});
