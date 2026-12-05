import { create } from 'zustand';
import { readActiveAgentSession, writeActiveAgentSession } from '../lib/agentSession';
import { useCaseStore } from './case';
import { useRunStore } from './run';

/**
 * 当前会话的唯一真源。
 *
 * 左侧会话栏、侧舱与全屏工作台都从这里读写：任一处切换会话，其余两处立即跟随，
 * localStorage 只作为刷新后的恢复点。
 *
 * 会话隔离（harness-redesign §5.2）：切换会话时，把 case / run 两个 store 的
 * 活动切片同步换到该会话，避免研判卡、对话、草稿、选区跨会话串台。
 */
interface AgentSessionState {
  activeSessionId: string | null;
  setActiveSessionId: (id: string | null) => void;
}

/** 切换会话时同步隔离各会话态 store。 */
function bindSessionScopedStores(id: string | null) {
  useCaseStore.getState().bindSession(id);
  useRunStore.getState().bindSession(id);
}

const initialSession = readActiveAgentSession();
// 启动时先让两个 store 绑定到持久化的会话，刷新后恢复的是该会话自己的切片。
bindSessionScopedStores(initialSession);

export const useAgentSessionStore = create<AgentSessionState>((set) => ({
  activeSessionId: initialSession,
  setActiveSessionId: (id) => {
    writeActiveAgentSession(id);
    bindSessionScopedStores(id);
    set({ activeSessionId: id });
  },
}));
