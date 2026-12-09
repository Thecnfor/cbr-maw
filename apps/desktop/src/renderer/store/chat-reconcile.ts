import { dedupeMessages, preserveReasoningAcrossHistory } from '../features/ai/messageParts';
import { orpcClient } from '../lib/orpc';
import type { AgentRunSnapshot } from '../lib/types';
import { invalidateSessionHistory, isStaleRunEpoch } from './chat-history';
import type { ChatSlice } from './chat-types';

type UpdateSlice = (id: string, patch: (slice: ChatSlice) => Partial<ChatSlice>) => void;

export async function reconcileChatRun(
  id: string,
  checkRun: boolean,
  epoch: number,
  update: UpdateSlice,
  adoptRun: (id: string, run: AgentRunSnapshot) => void,
): Promise<void> {
  const stale = () => isStaleRunEpoch(id, epoch);
  // 本次终态对账拥有最终消息；此前仍在途中的普通历史加载不得晚到覆盖。
  invalidateSessionHistory(id);
  // 流可能只是静默失效，而服务端 run 仍在跑：此时切回快照继续，而不是判定为停止。
  if (checkRun) {
    try {
      const { runs: list } = await orpcClient.agent.runsList({ sessionId: id });
      const run = list.find((item) => item.session_id === id);
      if (run) {
        if (!stale()) adoptRun(id, run);
        return;
      }
    } catch {
      /* 查询失败时继续走终态收敛 */
    }
  }
  try {
    const detail = await orpcClient.agent.sessionsGet({ id });
    if (stale()) return;
    update(id, (current) => ({
      messages: preserveReasoningAcrossHistory(
        current.running || current.attached
          ? dedupeMessages([...current.messages, ...detail.messages])
          : detail.messages,
        current.messages,
      ),
      versions: detail.versions,
      loaded: true,
    }));
  } catch {
    /* 拉取失败时保留本地流式内容，下一次进入会话会再同步 */
  }
  if (stale()) return;
  update(id, () => ({
    running: false,
    attached: false,
    parts: [],
    content: '',
    phase: 'idle',
    statusText: '',
    retry: null,
    optimisticUserId: null,
    assistantId: null,
    runId: null,
    stopReason: 'done',
    pendingAction: null,
  }));
}
