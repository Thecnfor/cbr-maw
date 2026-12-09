import { pruneMessages } from 'ai';

type ModelMessage = Parameters<typeof pruneMessages>[0]['messages'];

/**
 * 普通工具只保留最近两步；附件入库回执包含后续读取必需的 doc_id/句柄，
 * 不能在模型继续调用 read 前被裁掉。
 */
export function pruneExploreMessages(messages: ModelMessage): ModelMessage {
  const toolNames = new Set<string>();
  for (const message of messages) {
    if (typeof message.content === 'string') continue;
    for (const part of message.content) {
      if ('toolName' in part && typeof part.toolName === 'string' && part.toolName !== 'attachment_process') {
        toolNames.add(part.toolName);
      }
    }
  }
  return pruneMessages({
    messages,
    // tools 是“要裁剪的工具”，未列出的 attachment_process 会完整保留。
    toolCalls: [{ type: 'before-last-2-messages', tools: [...toolNames] }],
  });
}
