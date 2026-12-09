import type { ChatAttachment } from '@cbr-maw/contracts';
import { useChatStore } from '../store/chat';
import type { DraftAttachment } from '../store/chat-types';
import { orpcClient } from './orpc';

function localId(): string {
  return `local_file_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/Input validation failed|BAD_REQUEST/i.test(message)) {
    return '文件传输失败，请重启应用后重试';
  }
  return message || '文件未能保存';
}

async function persist(sessionId: string, draft: DraftAttachment): Promise<void> {
  const file = draft.file;
  if (!file) {
    useChatStore.getState().updateAttachment(sessionId, draft.localId, {
      status: 'error',
      error: '请重新选择文件',
    });
    return;
  }
  useChatStore.getState().updateAttachment(sessionId, draft.localId, {
    status: 'saving',
    error: undefined,
  });
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const response = await orpcClient.knowledge.attachmentSave({ name: file.name, bytes });
    const saved: ChatAttachment = response.attachment;
    useChatStore.getState().updateAttachment(sessionId, draft.localId, {
      ...saved,
      status: 'ready',
      error: undefined,
      file: undefined,
    });
  } catch (error) {
    useChatStore.getState().updateAttachment(sessionId, draft.localId, {
      status: 'error',
      error: errorMessage(error),
    });
  }
}

/** 文件先进入输入框，再逐个保存；单个失败不影响其他文件。 */
export async function stageAttachmentFiles(sessionId: string, files: FileList | File[]): Promise<void> {
  const list = Array.from(files);
  if (list.length === 0) return;
  const drafts: DraftAttachment[] = list.map((file) => ({
    localId: localId(),
    id: '',
    name: file.name || '未命名文件',
    kind: 'unknown',
    size: file.size,
    hint: '正在保存到本机',
    status: 'saving',
    file,
  }));
  useChatStore.getState().addAttachments(sessionId, drafts);
  for (const draft of drafts) {
    await persist(sessionId, draft);
  }
}

export async function retryAttachment(sessionId: string, localId: string): Promise<void> {
  const draft = useChatStore
    .getState()
    .slices[sessionId]?.attachments.find((file) => file.localId === localId);
  if (!draft) return;
  await persist(sessionId, draft);
}
