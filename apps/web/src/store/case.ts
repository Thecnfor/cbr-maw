import type { AnalysisMode, DecisionCard, EvidenceItem } from '@cbr-maw/contracts';
import { create } from 'zustand';

/**
 * 当前研判上下文：正在看哪次研判、哪个档案、哪张卡。
 * 服务端数据（历史列表、数据卡、标注）不在这里，走 React Query。
 *
 * 会话隔离（harness-redesign §5.2）：`analysisMode / asOf / currentCard /
 * inspectedEvidence` 随会话走。这里用「活动切片 + 按会话键的快照」实现：
 * - 对外的 `asOf / setAsOf ...` 仍是活动会话的扁平字段，既有调用点零改动；
 * - 每次 set 同时写回 `byKey[activeKey]`，切换会话时 `bindSession` 换入对应切片；
 * - 切片落 localStorage，刷新后按会话恢复。
 */

const DEFAULT_KEY = '__default__';
const STORAGE_KEY = 'cbr_case_slices_v1';

export interface CaseSlice {
  analysisMode: AnalysisMode;
  asOf: string;
  currentCard: DecisionCard | null;
  inspectedEvidence: EvidenceItem | null;
}

function defaultSlice(): CaseSlice {
  return {
    analysisMode: 'collaborative',
    asOf: new Date().toISOString(),
    currentCard: null,
    inspectedEvidence: null,
  };
}

type SliceMap = Record<string, CaseSlice>;

function readSlices(): SliceMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SliceMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeSlices(map: SliceMap) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* 隐私模式下不可写，当前进程内仍然隔离。 */
  }
}

interface CaseState extends CaseSlice {
  activeKey: string;
  byKey: SliceMap;
  /** 切换到某个会话键；null 归入默认切片。 */
  bindSession: (key: string | null) => void;
  setAnalysisMode: (m: AnalysisMode) => void;
  setAsOf: (d: string) => void;
  setCurrentCard: (c: DecisionCard | null) => void;
  setInspectedEvidence: (e: EvidenceItem | null) => void;
}

export const useCaseStore = create<CaseState>((set, get) => {
  /** 把活动字段的补丁写回当前键的切片，并持久化。 */
  const commit = (patch: Partial<CaseSlice>) =>
    set((s) => {
      const nextSlice: CaseSlice = { ...snapshotOf(s), ...patch };
      const byKey = { ...s.byKey, [s.activeKey]: nextSlice };
      writeSlices(byKey);
      return { ...patch, byKey };
    });

  const initial = readSlices();
  const bootKey = DEFAULT_KEY;
  const bootSlice = initial[bootKey] ?? defaultSlice();

  return {
    activeKey: bootKey,
    byKey: initial,
    ...bootSlice,
    bindSession: (key) => {
      const target = key ?? DEFAULT_KEY;
      const state = get();
      if (state.activeKey === target) return;
      // 先把活动切片落盘，再换入目标切片（无则用默认值，不继承上一个会话的卡）。
      const byKey = { ...state.byKey, [state.activeKey]: snapshotOf(state) };
      writeSlices(byKey);
      const slice = byKey[target] ?? defaultSlice();
      set({ activeKey: target, byKey, ...slice });
    },
    setAnalysisMode: (analysisMode) => commit({ analysisMode }),
    setAsOf: (asOf) => commit({ asOf }),
    setCurrentCard: (currentCard) => commit({ currentCard }),
    setInspectedEvidence: (inspectedEvidence) => commit({ inspectedEvidence }),
  };
});

/** 从活动状态里提取切片（避免把 activeKey/byKey/方法带进快照）。 */
function snapshotOf(s: CaseState): CaseSlice {
  return {
    analysisMode: s.analysisMode,
    asOf: s.asOf,
    currentCard: s.currentCard,
    inspectedEvidence: s.inspectedEvidence,
  };
}
