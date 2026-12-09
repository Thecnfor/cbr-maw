import type { AgentMessage } from '@cbr-maw/contracts';
import { describe, expect, it } from 'vitest';
import { attachmentReceiptPrompt, latestAttachmentReceipts } from './attachment-receipts.js';

function assistantWithOutput(output: Record<string, unknown>): AgentMessage {
  return {
    id: 'a1',
    session_id: 's1',
    role: 'assistant',
    content: '',
    created_at: '2026-12-08T00:00:00.000Z',
    citations: [],
    tools: [
      {
        id: 't1',
        name: 'attachment_process',
        label: '处理附件',
        status: 'ok',
        latency_ms: 10,
        summary: 'done',
        detail: { input: {}, output },
      },
    ],
    surface_ids: [],
    parts: [],
    parent_id: null,
    stop_reason: 'done',
  };
}

describe('attachment receipts', () => {
  it('recovers real numbers and canonical handles from legacy tool traces', () => {
    const receipts = latestAttachmentReceipts([
      assistantWithOutput({
        ok: true,
        attachment_id: 'att_a',
        file_name: '申报书.docx',
        doc_id: 'doc_real',
        chunks_written: 113,
        tables_written: 4,
        summary: '旧摘要 kb://doc_real',
      }),
    ]);
    const receipt = receipts.get('att_a');
    expect(receipt).toMatchObject({ doc_id: 'doc_real', chunks_written: 113, handle: 'kb://doc/doc_real' });
    const prompt = attachmentReceiptPrompt([receipt!]);
    expect(prompt).toContain('只证明已处理，不代表你已经读过正文');
    expect(prompt).toContain('chunks=113');
    expect(prompt).toContain('read(uri=kb://doc/doc_real)');
    expect(prompt).toContain('不要重复入库');
  });

  it('does not turn failed processing into a receipt', () => {
    const message = assistantWithOutput({ ok: false, attachment_id: 'att_a', error: 'failed' });
    message.tools[0]!.status = 'error';
    expect(latestAttachmentReceipts([message]).size).toBe(0);
  });
});
