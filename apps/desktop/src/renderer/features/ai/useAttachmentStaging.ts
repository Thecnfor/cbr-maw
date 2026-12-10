import { useCallback } from 'react';
import { stageAttachmentFiles } from '../../lib/attachments';
import { orpcClient } from '../../lib/orpc';
import { useAgentSessionStore } from '../../store/agentSession';

/**
 * 把拖入/选择/粘贴的文件暂存为当前会话附件；没有会话时先建一个。
 * 只落盘，不自动发送、不自动解析。失败状态由附件卡片就地呈现。
 */
export function useAttachmentStaging(): (files: FileList | File[]) => Promise<void> {
  const sessionId = useAgentSessionStore((s) => s.activeSessionId);
  const setActiveSessionId = useAgentSessionStore((s) => s.setActiveSessionId);

  return useCallback(
    async (files: FileList | File[]) => {
      if (files.length === 0) return;
      let id = sessionId;
      if (!id) {
        const created = await orpcClient.agent.sessionsCreate();
        setActiveSessionId(created.id);
        id = created.id;
      }
      await stageAttachmentFiles(id, files);
    },
    [sessionId, setActiveSessionId],
  );
}
