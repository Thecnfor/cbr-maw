import type { RunEvent } from '@cbr-maw/contracts';
import { create } from 'zustand';

/**
 * 流式运行状态。SSE 每个 token 都会回调，若逐个 setState 会复制整个数组，
 * 长对话下是 O(n²)。这里用 rAF 合并：一帧内只落一次状态。
 *
 * 会话隔离（harness-redesign §5.2）：`chatTurns / runEvents / isRunning` 随会话走。
 * 采用「活动切片 + 按会话键快照」：对外仍是扁平字段，切换会话时换入对应切片，
 * 避免一个会话的流式回答串到另一个会话。为控制内存，切片只保留最近 N 个会话。
 */

export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  surfaceId?: string;
}

const DEFAULT_KEY = '__default__';
const MAX_KEPT_SESSIONS = 8;

export interface RunSlice {
  isRunning: boolean;
  runEvents: RunEvent[];
  chatTurns: ChatTurn[];
}

function emptySlice(): RunSlice {
  return { isRunning: false, runEvents: [], chatTurns: [] };
}

type SliceMap = Record<string, RunSlice>;

const raf: (cb: () => void) => number =
  typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame
    : (cb) => setTimeout(cb, 16) as unknown as number;

interface RunState extends RunSlice {
  activeKey: string;
  byKey: SliceMap;
  /** 切换到某个会话键；null 归入默认切片。 */
  bindSession: (key: string | null) => void;
  setIsRunning: (v: boolean) => void;
  pushRunEvent: (ev: RunEvent) => void;
  setRunEvents: (events: RunEvent[]) => void;
  clearRunEvents: () => void;

  addChatTurn: (t: ChatTurn) => void;
  appendToLastAssistant: (delta: string, surfaceId?: string) => void;
  /** 流结束时调用，确保最后一帧增量已落盘。 */
  flushChat: () => void;
  clearChat: () => void;
}

export const useRunStore = create<RunState>((set, get) => {
  let pendingText = '';
  let pendingSurface: string | undefined;
  let chatRaf = 0;

  let pendingEvents: RunEvent[] = [];
  let eventsRaf = 0;

  /** 把活动字段写回当前键的切片；顺带裁剪过旧会话，避免内存无限增长。 */
  const commit = (patch: Partial<RunSlice>) => set((s) => commitState(s, patch));

  const flushChat = () => {
    chatRaf = 0;
    if (!pendingText && !pendingSurface) return;
    const delta = pendingText;
    const surfaceId = pendingSurface;
    pendingText = '';
    pendingSurface = undefined;
    set((s) => {
      const turns = s.chatTurns;
      const last = turns[turns.length - 1];
      if (!last || last.role !== 'assistant') return s;
      const next = turns.slice();
      next[turns.length - 1] = {
        ...last,
        content: last.content + delta,
        surfaceId: surfaceId ?? last.surfaceId,
      };
      return commitState(s, { chatTurns: next });
    });
  };

  const flushEvents = () => {
    eventsRaf = 0;
    if (pendingEvents.length === 0) return;
    const batch = pendingEvents;
    pendingEvents = [];
    set((s) => commitState(s, { runEvents: s.runEvents.concat(batch) }));
  };

  return {
    activeKey: DEFAULT_KEY,
    byKey: { [DEFAULT_KEY]: emptySlice() },
    ...emptySlice(),

    bindSession: (key) => {
      const target = key ?? DEFAULT_KEY;
      const state = get();
      if (state.activeKey === target) return;
      const byKey: SliceMap = { ...state.byKey, [state.activeKey]: snapshotOf(state) };
      const slice = byKey[target] ?? emptySlice();
      set({ activeKey: target, byKey, ...slice });
    },

    setIsRunning: (isRunning) => commit({ isRunning }),

    pushRunEvent: (ev) => {
      pendingEvents.push(ev);
      if (!eventsRaf) eventsRaf = raf(flushEvents);
    },
    setRunEvents: (events) => {
      pendingEvents = [];
      commit({ runEvents: events });
    },
    clearRunEvents: () => {
      pendingEvents = [];
      commit({ runEvents: [] });
    },

    addChatTurn: (t) => set((s) => commitState(s, { chatTurns: s.chatTurns.concat(t) })),
    appendToLastAssistant: (delta, surfaceId) => {
      pendingText += delta;
      if (surfaceId) pendingSurface = surfaceId;
      if (!chatRaf) chatRaf = raf(flushChat);
    },
    flushChat,
    clearChat: () => {
      pendingText = '';
      pendingSurface = undefined;
      commit({ chatTurns: [] });
    },
  };

  /** 供 set 回调内部复用：基于既有状态产出新状态并写回切片。 */
  function commitState(s: RunState, patch: Partial<RunSlice>): Partial<RunState> {
    const nextSlice: RunSlice = { ...snapshotOf(s), ...patch };
    let byKey: SliceMap = { ...s.byKey, [s.activeKey]: nextSlice };
    const keys = Object.keys(byKey);
    if (keys.length > MAX_KEPT_SESSIONS) {
      // 保留当前会话与最近写入的若干会话（对象插入序近似最近使用）。
      const keep = new Set([s.activeKey, ...keys.slice(-MAX_KEPT_SESSIONS)]);
      byKey = Object.fromEntries(Object.entries(byKey).filter(([k]) => keep.has(k)));
    }
    return { ...patch, byKey };
  }
});

/** 从活动状态里提取切片（避免把 activeKey/byKey/方法带进快照）。 */
function snapshotOf(s: RunState): RunSlice {
  return { isRunning: s.isRunning, runEvents: s.runEvents, chatTurns: s.chatTurns };
}
