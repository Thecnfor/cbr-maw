import type { AnalysisMode, DecisionCard, EvidenceItem } from '@cbr-maw/contracts';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { uiRuntimeFlags } from '../lib/desktop';

const DEFAULT_KEY = '__default__';

export interface CaseSlice {
  analysisMode: AnalysisMode;
  asOf: string;
  currentCard: DecisionCard | null;
  inspectedEvidence: EvidenceItem | null;
  focusDims: string[];
}

function defaultSlice(): CaseSlice {
  return {
    analysisMode: 'collaborative',
    asOf: uiRuntimeFlags()?.asOf ?? new Date().toISOString(),
    currentCard: null,
    inspectedEvidence: null,
    focusDims: [],
  };
}

type SliceMap = Record<string, CaseSlice>;

interface CaseState extends CaseSlice {
  activeKey: string;
  byKey: SliceMap;
  bindSession: (key: string | null) => void;
  setAnalysisMode: (m: AnalysisMode) => void;
  setAsOf: (d: string) => void;
  setCurrentCard: (c: DecisionCard | null) => void;
  setInspectedEvidence: (e: EvidenceItem | null) => void;
  toggleFocusDim: (dim: string) => void;
  clearFocusDims: () => void;
}

function snapshotOf(s: CaseState): CaseSlice {
  return {
    analysisMode: s.analysisMode,
    asOf: s.asOf,
    currentCard: s.currentCard,
    inspectedEvidence: s.inspectedEvidence,
    focusDims: s.focusDims,
  };
}

export const useCaseStore = create<CaseState>()(
  persist(
    (set, get) => {
      const commit = (patch: Partial<CaseSlice>) =>
        set((s) => {
          const nextSlice: CaseSlice = { ...snapshotOf(s), ...patch };
          return { ...patch, byKey: { ...s.byKey, [s.activeKey]: nextSlice } };
        });

      return {
        activeKey: DEFAULT_KEY,
        byKey: {},
        ...defaultSlice(),
        bindSession: (key) => {
          const target = key ?? DEFAULT_KEY;
          const state = get();
          if (state.activeKey === target) return;
          const byKey = { ...state.byKey, [state.activeKey]: snapshotOf(state) };
          const slice = byKey[target] ?? defaultSlice();
          set({ activeKey: target, byKey, ...slice });
        },
        setAnalysisMode: (analysisMode) => commit({ analysisMode }),
        setAsOf: (asOf) => commit({ asOf }),
        setCurrentCard: (currentCard) => commit({ currentCard }),
        setInspectedEvidence: (inspectedEvidence) => commit({ inspectedEvidence }),
        toggleFocusDim: (dim) => {
          const cur = get().focusDims;
          const next = cur.includes(dim) ? cur.filter((d) => d !== dim) : [...cur, dim];
          commit({ focusDims: next });
        },
        clearFocusDims: () => commit({ focusDims: [] }),
      };
    },
    {
      name: 'cbr_case_slices_v1',
      partialize: (s) => ({ activeKey: s.activeKey, byKey: s.byKey }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        const slice = state.byKey[state.activeKey];
        if (slice) {
          useCaseStore.setState(slice);
        }
      },
    },
  ),
);
