import { describe, expect, it } from 'vitest';
import {
  blankChatSlice,
  type DraftAttachment,
  composerAfterSend,
  readyAttachmentMeta,
} from './chat-types';

function attachment(localId: string, status: DraftAttachment['status']): DraftAttachment {
  return {
    localId,
    id: `att_${localId}`,
    name: `${localId}.txt`,
    kind: 'text',
    size: 12,
    status,
    file: {} as File,
  };
}

describe('composer attachments', () => {
  it('sends only saved attachment metadata', () => {
    const meta = readyAttachmentMeta([attachment('a', 'saving'), attachment('b', 'ready')]);
    expect(meta).toHaveLength(1);
    expect(meta[0]?.id).toBe('att_b');
    expect(meta[0]).not.toHaveProperty('file');
    expect(meta[0]).not.toHaveProperty('status');
  });

  it('keeps failed and saving files in the composer after sending', () => {
    const current = {
      ...blankChatSlice('s1'),
      draft: '问题',
      quotes: [
        { id: 'q1', message_id: 'm1', role: 'assistant' as const, text: '原文' },
      ],
      attachments: [attachment('a', 'error'), attachment('b', 'ready'), attachment('c', 'saving')],
    };
    const next = composerAfterSend(current);
    expect(next.draft).toBe('');
    expect(next.quotes).toEqual([]);
    expect(next.attachments?.map((file) => file.localId)).toEqual(['a', 'c']);
  });
});
