import type { AgentMessage } from '@cbr-maw/contracts';

export interface AttachmentReceipt {
  attachment_id: string;
  file_name: string;
  doc_id: string;
  handle: string;
  chunks_written: number | null;
  tables_written: number | null;
  parser: string | null;
  processed_at: string;
}

function canonicalHandle(output: Record<string, unknown>, docId: string): string {
  const explicit = output.handle;
  if (
    typeof explicit === 'string' &&
    (/^kb:\/\/doc\/[A-Za-z0-9._:/@-]+$/.test(explicit) || /^mem:\/\/[A-Za-z0-9._:/@-]+$/.test(explicit))
  ) {
    return explicit;
  }
  const structured =
    typeof output.chunks_written === 'number' ||
    typeof output.tables_written === 'number' ||
    typeof output.dedup_action === 'string';
  return structured ? `kb://doc/${docId}` : `mem://${docId}`;
}

/** 从已持久化的工具轨迹恢复每个附件最近一次成功入库回执。 */
export function latestAttachmentReceipts(messages: AgentMessage[]): Map<string, AttachmentReceipt> {
  const receipts = new Map<string, AttachmentReceipt>();
  for (const message of messages) {
    if (message.role !== 'assistant') continue;
    for (const trace of message.tools ?? []) {
      if (trace.name !== 'attachment_process' || trace.status !== 'ok') continue;
      const output = trace.detail?.output;
      if (!output || typeof output !== 'object') continue;
      const record = output as Record<string, unknown>;
      const attachmentId = record.attachment_id;
      const docId = record.doc_id;
      if (record.ok !== true || typeof attachmentId !== 'string' || typeof docId !== 'string') continue;
      const fileName = typeof record.file_name === 'string' ? record.file_name : attachmentId;
      receipts.set(attachmentId, {
        attachment_id: attachmentId,
        file_name: fileName,
        doc_id: docId,
        handle: canonicalHandle(record, docId),
        chunks_written: typeof record.chunks_written === 'number' ? record.chunks_written : null,
        tables_written: typeof record.tables_written === 'number' ? record.tables_written : null,
        parser: typeof record.parser === 'string' ? record.parser : null,
        processed_at: message.created_at,
      });
    }
  }
  return receipts;
}

export function attachmentReceiptPrompt(receipts: AttachmentReceipt[]): string {
  if (receipts.length === 0) return '';
  return [
    '这些附件已有真实入库回执（只证明已处理，不代表你已经读过正文）：',
    'chunks 是分片数，不是抽取字数；没有 chars 字段就不得报告字数。只有 read/find 实际返回正文后才能声称已阅读或核验；读取失败时必须明确说明，不得说“核验完成”。',
    ...receipts.slice(-12).map((receipt) => {
      const chunks = receipt.chunks_written === null ? '未知' : String(receipt.chunks_written);
      const readAction = receipt.handle.startsWith('kb://doc/')
        ? `阅读原文调用 read(uri=${receipt.handle})，检索分片调用 find(kb, query)`
        : `检索记忆调用 read(uri=${receipt.handle}) 或 find(memory, query)`;
      return `- ${receipt.file_name} [${receipt.attachment_id}]：doc_id=${receipt.doc_id}，chunks=${chunks}，handle=${receipt.handle}；${readAction}。不要重复入库，不要编造其他句柄。`;
    }),
  ].join('\n');
}
