import type { MarketColorConvention } from '@cbr-maw/contracts';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { desktopBridge, uiRuntimeFlags } from '../lib/desktop';

export type Theme = 'dark' | 'light';
export type ThemePreference = Theme | 'system';
export type ReasoningEffort = 'low' | 'medium' | 'high';
export type ChecklistTaskId = 'model' | 'data' | 'situation' | 'investigation' | 'shortcuts';

function systemTheme(): Theme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function initialTheme(): Theme {
  if (typeof document === 'undefined') return 'dark';
  const fromDom = document.documentElement.dataset.theme;
  if (fromDom === 'dark' || fromDom === 'light') return fromDom;
  return systemTheme();
}

/**
 * WCO 与窗口底色由 OS 绘制，CSS 令牌管不到；主题一变就把当前令牌算出的颜色回传 Main。
 * 浏览器 / 纯 dev 下没有桌面桥，静默跳过。
 */
function syncWindowChrome() {
  const bridge = desktopBridge();
  if (!bridge?.setWindowChrome || typeof getComputedStyle !== 'function') return;
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue(name).trim();
  const chrome = {
    overlayColor: read('--surface-base'),
    overlaySymbolColor: read('--text-primary'),
    backgroundColor: read('--surface-sunken'),
  };
  // 样式表尚未就绪时读到空值，宁可保留 Main 的深色默认值也不传半截颜色。
  if (chrome.overlayColor && chrome.overlaySymbolColor && chrome.backgroundColor) {
    bridge.setWindowChrome(chrome);
  }
}

export function applyTheme(theme: Theme) {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
    syncWindowChrome();
  }
}

function applyInitialThemeOverride(): Theme {
  const pref = uiRuntimeFlags()?.theme;
  if (pref === 'dark' || pref === 'light') {
    applyTheme(pref);
    return pref;
  }
  if (pref === 'system') {
    const sys = systemTheme();
    applyTheme(sys);
    return sys;
  }
  return initialTheme();
}

const RUNTIME_FLAGS = uiRuntimeFlags();

interface UiState {
  theme: Theme;
  themePreference: ThemePreference;
  setThemePreference: (pref: ThemePreference) => void;
  toggleTheme: () => void;
  colorConvention: MarketColorConvention;
  setColorConvention: (c: MarketColorConvention) => void;
  reasoningEffort: ReasoningEffort;
  setReasoningEffort: (effort: ReasoningEffort) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
  cmdkOpen: boolean;
  setCmdkOpen: (v: boolean) => void;
  aiDockOpen: boolean;
  setAiDockOpen: (v: boolean) => void;
  aiDockOverride: boolean | null;
  /** AI 侧栏拖拽后的分栏比例，跨页面切换/重启保留。 */
  dockLayout: Record<string, number> | null;
  setDockLayout: (layout: Record<string, number>) => void;
  processDrawerOpen: boolean;
  setProcessDrawerOpen: (v: boolean) => void;
  /** 研判队列与批注侧栏的显隐按用户偏好恢复。 */
  investigationQueueOpen: boolean;
  setInvestigationQueueOpen: (v: boolean) => void;
  annotationRailOpen: boolean;
  setAnnotationRailOpen: (v: boolean) => void;
  /** 研判页「本轮洞察」抽屉的分栏比例。 */
  drawerLayout: Record<string, number> | null;
  setDrawerLayout: (layout: Record<string, number>) => void;
  welcomeOpen: boolean;
  welcomeReplay: boolean;
  welcomeOverride: boolean | null;
  setWelcomeOpen: (v: boolean) => void;
  openWelcome: () => void;
  completeOnboarding: (opts: { mode: 'checklist' | 'tutorial' | 'skip' }) => void;
  checklistOpen: boolean;
  checklistOverride: boolean | null;
  checklistCompleted: Partial<Record<ChecklistTaskId, boolean>>;
  checklistDismissed: boolean;
  /** 上手清单是否已经主动摊开过一次；教程只主动引导一次。 */
  checklistIntroSeen: boolean;
  markChecklistIntroSeen: () => void;
  markChecklistDone: (id: ChecklistTaskId) => void;
  dismissChecklist: () => void;
  resetChecklist: () => void;
  spotlightTaskId: ChecklistTaskId | null;
  spotlightStepIndex: number;
  focusChecklistTask: (id: ChecklistTaskId) => void;
  nextSpotlightStep: (totalSteps: number) => void;
  stopSpotlight: () => void;
  startTutorial: () => void;
  stopTutorial: () => void;
  scrollPositions: Record<string, number>;
  setScrollPosition: (key: string, top: number) => void;
}

export function isWelcomeVisible(s: Pick<UiState, 'welcomeOpen' | 'welcomeOverride'>): boolean {
  return s.welcomeOverride ?? s.welcomeOpen;
}

export function shouldReplayTutorial(s: Pick<UiState, 'welcomeReplay' | 'checklistOverride'>): boolean {
  return s.welcomeReplay && s.checklistOverride !== false;
}

export function isChecklistVisible(s: Pick<UiState, 'checklistOpen' | 'checklistOverride'>): boolean {
  return s.checklistOverride ?? s.checklistOpen;
}

export function isAiDockVisible(s: Pick<UiState, 'aiDockOpen' | 'aiDockOverride'>): boolean {
  return s.aiDockOverride ?? s.aiDockOpen;
}

export const useUiStore = create<UiState>()(
  persist(
    (set, get) => ({
      theme: applyInitialThemeOverride(),
      themePreference: RUNTIME_FLAGS?.theme ?? 'system',
      setThemePreference: (pref) => {
        const theme = pref === 'system' ? systemTheme() : pref;
        applyTheme(theme);
        set({ theme, themePreference: pref });
      },
      toggleTheme: () =>
        set((s) => {
          const next: Theme = s.theme === 'dark' ? 'light' : 'dark';
          applyTheme(next);
          return { theme: next, themePreference: next };
        }),
      colorConvention: 'cn',
      setColorConvention: (colorConvention) => set({ colorConvention }),
      sidebarCollapsed: false,
      setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
      cmdkOpen: false,
      setCmdkOpen: (cmdkOpen) => set({ cmdkOpen }),
      aiDockOpen: true,
      aiDockOverride:
        RUNTIME_FLAGS?.agentDock === 'open' ? true : RUNTIME_FLAGS?.agentDock === 'closed' ? false : null,
      setAiDockOpen: (aiDockOpen) => set({ aiDockOpen, aiDockOverride: null }),
      dockLayout: null,
      setDockLayout: (dockLayout) => {
        if (JSON.stringify(get().dockLayout) === JSON.stringify(dockLayout)) return;
        set({ dockLayout });
      },
      processDrawerOpen: true,
      setProcessDrawerOpen: (processDrawerOpen) => set({ processDrawerOpen }),
      investigationQueueOpen: true,
      setInvestigationQueueOpen: (investigationQueueOpen) => set({ investigationQueueOpen }),
      annotationRailOpen: false,
      setAnnotationRailOpen: (annotationRailOpen) => set({ annotationRailOpen }),
      drawerLayout: null,
      setDrawerLayout: (drawerLayout) => {
        if (JSON.stringify(get().drawerLayout) === JSON.stringify(drawerLayout)) return;
        set({ drawerLayout });
      },
      welcomeOpen: true,
      welcomeReplay: false,
      welcomeOverride:
        RUNTIME_FLAGS?.welcome === 'force' ? true : RUNTIME_FLAGS?.welcome === 'skip' ? false : null,
      setWelcomeOpen: (welcomeOpen) =>
        set({ welcomeOpen, welcomeReplay: welcomeOpen, welcomeOverride: null }),
      openWelcome: () =>
        set({
          welcomeOpen: true,
          welcomeReplay: true,
          welcomeOverride: null,
          spotlightTaskId: null,
          spotlightStepIndex: 0,
        }),
      completeOnboarding: ({ mode }) =>
        set((state) => ({
          welcomeOpen: false,
          welcomeReplay: false,
          welcomeOverride: null,
          checklistOpen: mode !== 'skip',
          checklistDismissed: mode === 'skip',
          spotlightTaskId: mode === 'tutorial' && state.checklistOverride !== false ? 'situation' : null,
          spotlightStepIndex: 0,
        })),
      checklistOpen: false,
      checklistOverride:
        RUNTIME_FLAGS?.tutorial === 'force' ? true : RUNTIME_FLAGS?.tutorial === 'skip' ? false : null,
      checklistCompleted: {},
      checklistDismissed: false,
      checklistIntroSeen: false,
      markChecklistIntroSeen: () => set({ checklistIntroSeen: true }),
      markChecklistDone: (id) =>
        set((s) => {
          if (s.checklistCompleted[id]) return s;
          return { checklistCompleted: { ...s.checklistCompleted, [id]: true } };
        }),
      dismissChecklist: () =>
        set({
          checklistOpen: false,
          checklistDismissed: true,
          spotlightTaskId: null,
          spotlightStepIndex: 0,
        }),
      resetChecklist: () =>
        set({
          checklistOpen: true,
          checklistDismissed: false,
          checklistIntroSeen: false,
          checklistCompleted: {},
          spotlightTaskId: null,
          spotlightStepIndex: 0,
        }),
      spotlightTaskId: null,
      spotlightStepIndex: 0,
      focusChecklistTask: (id) => set({ spotlightTaskId: id, spotlightStepIndex: 0 }),
      nextSpotlightStep: (totalSteps) =>
        set((s) => {
          const next = s.spotlightStepIndex + 1;
          if (next >= totalSteps) {
            return { spotlightTaskId: null, spotlightStepIndex: 0 };
          }
          return { spotlightStepIndex: next };
        }),
      stopSpotlight: () => set({ spotlightTaskId: null, spotlightStepIndex: 0 }),
      startTutorial: () =>
        set({
          checklistOpen: true,
          checklistDismissed: false,
          checklistIntroSeen: false,
          checklistCompleted: {},
          spotlightTaskId: null,
          spotlightStepIndex: 0,
        }),
      stopTutorial: () => set({ spotlightTaskId: null, spotlightStepIndex: 0 }),
      scrollPositions: {},
      reasoningEffort: 'medium',
      setReasoningEffort: (effort) => set({ reasoningEffort: effort }),
      setScrollPosition: (key, top) =>
        set((s) => {
          if (!Number.isFinite(top)) return s;
          const rounded = Math.max(0, Math.round(top));
          if (s.scrollPositions[key] === rounded) return s;
          return { scrollPositions: { ...s.scrollPositions, [key]: rounded } };
        }),
    }),
    {
      name: 'cbr_ui_prefs_v1',
      partialize: (s) => ({
        theme: s.theme,
        themePreference: s.themePreference,
        colorConvention: s.colorConvention,
        sidebarCollapsed: s.sidebarCollapsed,
        aiDockOpen: s.aiDockOpen,
        dockLayout: s.dockLayout,
        processDrawerOpen: s.processDrawerOpen,
        investigationQueueOpen: s.investigationQueueOpen,
        annotationRailOpen: s.annotationRailOpen,
        drawerLayout: s.drawerLayout,
        welcomeOpen: s.welcomeOpen,
        checklistOpen: s.checklistOpen,
        checklistCompleted: s.checklistCompleted,
        checklistDismissed: s.checklistDismissed,
        checklistIntroSeen: s.checklistIntroSeen,
        scrollPositions: s.scrollPositions,
        reasoningEffort: s.reasoningEffort,
      }),
      onRehydrateStorage: () => (state) => {
        const overrideTheme = RUNTIME_FLAGS?.theme;
        if (overrideTheme === 'dark' || overrideTheme === 'light') {
          applyTheme(overrideTheme);
          return;
        }
        if (overrideTheme === 'system') {
          applyTheme(systemTheme());
          return;
        }
        if (state?.theme) applyTheme(state.theme);
      },
    },
  ),
);
