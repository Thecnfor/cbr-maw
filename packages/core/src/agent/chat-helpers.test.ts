import { describe, expect, it } from 'vitest';
import type { AgentMessage, ChatAttachment } from '@cbr-maw/contracts';
import { attachmentPromptLines, recentSessionAttachments, turnQuestion } from './chat-helpers.js';

function file(id: string): ChatAttachment {
  return { id, name: `${id}.txt`, kind: 'text', size: 1, hint: '文本' };
}

function user(id: string, attachments: ChatAttachment[]): AgentMessage {
  return {
    id,
    session_id: 's1',
    role: 'user',
    content: '',
    created_at: new Date().toISOString(),
    citations: [],
    tools: [],
    surface_ids: [],
    parts: [],
    parent_id: null,
    stop_reason: 'done',
    attachments,
  };
}

describe('turn context helpers', () => {
  it('keeps quote-only turns valid and gives an explicit model task', () => {
    expect(turnQuestion('', [{ id: 'q1', message_id: null, role: 'page', text: '原文' }], [])).toContain(
      '结合上述引用原文',
    );
    expect(turnQuestion('', [], [file('a')])).toContain('读取并处理本轮附件');
  });

  it('reuses recent session attachments without duplicating current turn files', () => {
    const messages = [user('u1', [file('a'), file('b')]), user('u2', [file('b')]), user('u3', [])];
    const recent = recentSessionAttachments(messages, 'u3', [file('a')]);
    expect(recent.map((item) => item.id)).toEqual(['b']);
    const prompt = attachmentPromptLines([file('a')], recent);
    expect(prompt).toContain('本轮附件');
    expect(prompt).toContain('本会话近期附件');
    expect(prompt).toContain('不要重复入库');
  });
});
