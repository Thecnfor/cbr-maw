import { dedupeMessages, preserveReasoningAcrossHistory } from '../features/ai/messageParts';
import { emitFormalTrace } from '../lib/formal-trace';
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
  emitFormalTrace('reconcile_resolve');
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

interface ChatWatchdogStore {
  getState: () => { slices: Record<string, ChatSlice> };
  setState: (
    updater: (state: { slices: Record<string, ChatSlice> }) => { slices: Record<string, ChatSlice> },
  ) => void;
}

/**
 * 静默看门狗：SSE 超过 8s 没有任何真实事件即视为连接失效，切回轮询接管。
 * 服务端 run 与连接解耦，所以「连接静默」不等于「运行停止」：轮询会继续接续，
 * 一旦流重新送来事件，事件回调会把 attached 重新置真并停止轮询。
 */
export function installChatWatchdog(store: ChatWatchdogStore): void {
  if (typeof window === 'undefined') return;
  const IDLE_MS = 8_000;
  const timer = window.setInterval(() => {
    const { slices } = store.getState();
    const now = Date.now();
    const patches: Record<string, ChatSlice> = {};
    let changed = false;
    for (const [id, slice] of Object.entries(slices)) {
      if (slice.running && slice.attached && now - (slice.lastEventAt || 0) > IDLE_MS) {
        patches[id] = { ...slice, attached: false };
        emitFormalTrace('watchdog');
        changed = true;
      }
    }
    if (changed) store.setState((state) => ({ slices: { ...state.slices, ...patches } }));
  }, 1_500);
  const guard = window as unknown as { __cbrChatWatchdog?: number };
  if (guard.__cbrChatWatchdog) window.clearInterval(guard.__cbrChatWatchdog);
  guard.__cbrChatWatchdog = timer;
}
