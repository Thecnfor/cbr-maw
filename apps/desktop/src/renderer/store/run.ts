import type {
  AblationFlags,
  DecisionCard,
  InterruptPayload,
  RoleId,
  RoleStreamEvent,
  RunEvent,
  StageSnapshot,
  TopologyEdge,
  TopologyNode,
  TopologyPatchEvent,
} from '@cbr-maw/contracts';
import { create } from 'zustand';

/**
 * 流式运行状态。SSE 每个 token 都会回调，若逐个 setState 会复制整个数组，
 * 长对话下是 O(n²)。这里用 rAF 合并：一帧内只落一次状态。
 *
 * 会话隔离：`runEvents / snapshots / isRunning` 随会话走。
 * 采用「活动切片 + 按会话键快照」：对外仍是扁平字段，切换会话时换入对应切片，
 * 避免一个会话的流式过程串到另一个会话。为控制内存，切片只保留最近 N 个会话。
 */

const DEFAULT_KEY = '__default__';
const MAX_KEPT_SESSIONS = 8;

/** 画布与对话共享的高亮：hover 泳道 / 点选主体。 */
export interface RoleStreamText {
  role: RoleId;
  field: 'headline' | 'rationale' | 'claim';
  text: string;
}

export interface RunSlice {
  isRunning: boolean;
  interrupted: boolean;
  runEvents: RunEvent[];
  /** 各阶段最新快照；同阶段后到覆盖先到。 */
  snapshots: StageSnapshot[];
  /** R0 三角色自然语言思考增量（已按角色+字段拼接）。 */
  roleStreams: RoleStreamText[];
  topologyNodes: TopologyNode[];
  topologyEdges: TopologyEdge[];
  activeThreadId: string | null;
  activeRunId: string | null;
  pendingInterrupt: InterruptPayload | null;
  ablationFlags: Partial<AblationFlags>;
  comparisonCard: DecisionCard | null;
  hoverRole: RoleId | null;
  focusRole: RoleId | null;
}

function emptySlice(): RunSlice {
  return {
    isRunning: false,
    interrupted: false,
    runEvents: [],
    snapshots: [],
    roleStreams: [],
    topologyNodes: [],
    topologyEdges: [],
    activeThreadId: null,
    activeRunId: null,
    pendingInterrupt: null,
    ablationFlags: {},
    comparisonCard: null,
    hoverRole: null,
    focusRole: null,
  };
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
  setIsRunning: (v: boolean, completed?: boolean) => void;
  dismissInterruption: () => void;
  pushRunEvent: (ev: RunEvent) => void;
  setRunEvents: (events: RunEvent[]) => void;
  clearRunEvents: () => void;
  pushSnapshot: (snap: StageSnapshot) => void;
  setSnapshots: (snaps: StageSnapshot[]) => void;
  pushRoleStream: (ev: RoleStreamEvent) => void;
  clearStreams: () => void;
  applyTopologyPatch: (patch: TopologyPatchEvent) => void;
  setTopology: (nodes: TopologyNode[], edges: TopologyEdge[]) => void;
  setPendingInterrupt: (intr: InterruptPayload | null) => void;
  setActiveThread: (threadId: string | null, runId?: string | null) => void;
  setAblationFlags: (flags: Partial<AblationFlags>) => void;
  setComparisonCard: (card: DecisionCard | null) => void;
  setHoverRole: (role: RoleId | null) => void;
  setFocusRole: (role: RoleId | null) => void;
}

export const useRunStore = create<RunState>((set, get) => {
  let pendingEvents: RunEvent[] = [];
  let eventsRaf = 0;
  let pendingStreams: RoleStreamEvent[] = [];
  let streamsRaf = 0;

  /** 把活动字段写回当前键的切片；顺带裁剪过旧会话，避免内存无限增长。 */
  const commit = (patch: Partial<RunSlice>) => set((s) => commitState(s, patch));

  const flushEvents = () => {
    eventsRaf = 0;
    if (pendingEvents.length === 0) return;
    const batch = pendingEvents;
    pendingEvents = [];
    set((s) => commitState(s, { runEvents: s.runEvents.concat(batch) }));
  };

  const flushStreams = () => {
    streamsRaf = 0;
    if (pendingStreams.length === 0) return;
    const batch = pendingStreams;
    pendingStreams = [];
    set((s) => {
      const next = s.roleStreams.map((item) => ({ ...item }));
      for (const ev of batch) {
        if (!ev.delta) continue;
        const index = next.findIndex((item) => item.role === ev.role && item.field === ev.field);
        if (index >= 0) next[index].text += ev.delta;
        else next.push({ role: ev.role, field: ev.field, text: ev.delta });
      }
      return commitState(s, { roleStreams: next });
    });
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

    setIsRunning: (isRunning, completed) => {
      if (!isRunning && !get().isRunning) return;
      if (!isRunning) flushEvents();
      const done = completed ?? get().runEvents.at(-1)?.kind === 'done';
      commit({ isRunning, interrupted: !isRunning && !done && !get().pendingInterrupt });
    },

    dismissInterruption: () => commit({ interrupted: false }),
    pushRunEvent: (ev) => {
      pendingEvents.push(ev);
      if (!eventsRaf) eventsRaf = raf(flushEvents);
    },
    setRunEvents: (events) => {
      pendingEvents = [];
      commit({ runEvents: events, interrupted: false });
    },
    clearRunEvents: () => {
      pendingEvents = [];
      pendingStreams = [];
      commit({
        interrupted: false,
        runEvents: [],
        snapshots: [],
        roleStreams: [],
        topologyNodes: [],
        topologyEdges: [],
        pendingInterrupt: null,
        focusRole: null,
        hoverRole: null,
      });
    },
    pushSnapshot: (snap) =>
      set((s) => {
        const snapshots = [...s.snapshots];
        const index = snapshots.findIndex((item) => item.stage === snap.stage);
        if (index >= 0) snapshots[index] = snap;
        else snapshots.push(snap);
        return commitState(s, { snapshots });
      }),
    setSnapshots: (snapshots) => commit({ snapshots }),
    pushRoleStream: (ev) => {
      pendingStreams.push(ev);
      if (!streamsRaf) streamsRaf = raf(flushStreams);
    },
    clearStreams: () => {
      pendingStreams = [];
      commit({ roleStreams: [] });
    },
    applyTopologyPatch: (patch) =>
      set((s) => {
        const nodeMap = new Map(s.topologyNodes.map((n) => [n.id, n]));
        for (const n of patch.upsert_nodes) nodeMap.set(n.id, n);
        const edgeMap = new Map(s.topologyEdges.map((e) => [e.id, e]));
        for (const e of patch.upsert_edges) edgeMap.set(e.id, e);
        return commitState(s, {
          activeRunId: patch.run_id || s.activeRunId,
          topologyNodes: [...nodeMap.values()],
          topologyEdges: [...edgeMap.values()],
        });
      }),
    setTopology: (topologyNodes, topologyEdges) => commit({ topologyNodes, topologyEdges }),
    setPendingInterrupt: (pendingInterrupt) => commit({ pendingInterrupt }),
    setActiveThread: (activeThreadId, activeRunId) =>
      commit({
        activeThreadId,
        ...(activeRunId !== undefined ? { activeRunId } : {}),
      }),
    setAblationFlags: (flags) =>
      set((s) => commitState(s, { ablationFlags: { ...s.ablationFlags, ...flags } })),
    setComparisonCard: (comparisonCard) => commit({ comparisonCard }),
    setHoverRole: (hoverRole) => commit({ hoverRole }),
    setFocusRole: (focusRole) => commit({ focusRole }),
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
  return {
    isRunning: s.isRunning,
    interrupted: s.interrupted,
    runEvents: s.runEvents,
    snapshots: s.snapshots,
    roleStreams: s.roleStreams,
    topologyNodes: s.topologyNodes,
    topologyEdges: s.topologyEdges,
    activeThreadId: s.activeThreadId,
    activeRunId: s.activeRunId,
    pendingInterrupt: s.pendingInterrupt,
    ablationFlags: s.ablationFlags,
    comparisonCard: s.comparisonCard,
    hoverRole: s.hoverRole,
    focusRole: s.focusRole,
  };
}
