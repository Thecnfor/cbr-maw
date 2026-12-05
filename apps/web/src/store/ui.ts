import type { MarketColorConvention } from '@cbr-maw/contracts';
import { create } from 'zustand';

/**
 * UI 偏好与一次性仪式状态。这里**不放**任何服务端数据，也不放当前研判内容——
 * 那些分别归 React Query 与 case / run 两个 store。
 */

export type Theme = 'dark' | 'light';
export type ThemePreference = 'dark' | 'light' | 'system';

/** 新手引导步骤数：与 TutorialSpotlight 的步骤表保持一致。 */
export const TUTORIAL_STEP_COUNT = 6;

/** 首帧主题由 index.html 的内联脚本决定；这里只读取它，避免二次闪白。 */
function initialTheme(): Theme {
  const fromDom = document.documentElement.dataset.theme;
  if (fromDom === 'dark' || fromDom === 'light') return fromDom;
  return 'dark';
}

function initialThemePreference(): ThemePreference {
  try {
    const saved = localStorage.getItem('cbr_theme');
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    /* 隐私模式下回退为跟随系统。 */
  }
  return 'system';
}

function initialColorConvention(): MarketColorConvention {
  try {
    const saved = localStorage.getItem('cbr_color_convention');
    if (saved === 'cn' || saved === 'intl' || saved === 'mono') return saved;
  } catch {
    /* 隐私模式下使用默认约定。 */
  }
  return 'cn';
}

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem('cbr_theme', theme);
  } catch {
    /* 隐私模式下 localStorage 可能不可写，主题仍然生效。 */
  }
}

interface UiState {
  theme: Theme;
  themePreference: ThemePreference;
  setThemePreference: (pref: ThemePreference) => void;
  toggleTheme: () => void;
  colorConvention: MarketColorConvention;
  setColorConvention: (c: MarketColorConvention) => void;
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (v: boolean) => void;
  cmdkOpen: boolean;
  setCmdkOpen: (v: boolean) => void;
  /** 右侧 AI 侧舱。SPA 三栏里的第三栏，默认展开，开合状态跨会话保留。 */
  aiDockOpen: boolean;
  setAiDockOpen: (v: boolean) => void;
  /** 全屏工作台右侧「过程」抽屉。默认打开，跨页面与重启保留。 */
  processDrawerOpen: boolean;
  setProcessDrawerOpen: (v: boolean) => void;

  welcomeOpen: boolean;
  setWelcomeOpen: (v: boolean) => void;
  /** 完成首次引导：mode=tutorial 表示走了全仿真，skip 表示直接开始。 */
  completeOnboarding: (opts: { mode: 'tutorial' | 'skip' }) => void;
  tutorialMode: 'full' | 'light';
  onboardingOpen: boolean;
  setOnboardingOpen: (v: boolean) => void;
  tutorialActive: boolean;
  tutorialStep: number;
  startTutorial: () => void;
  nextTutorialStep: () => void;
  stopTutorial: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  theme: initialTheme(),
  themePreference: initialThemePreference(),
  setThemePreference: (pref) => {
    if (pref === 'system') {
      try {
        localStorage.removeItem('cbr_theme');
      } catch {
        /* 隐私模式不可写时仅更新当前会话主题。 */
      }
      const resolved: Theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      document.documentElement.dataset.theme = resolved;
      set({ theme: resolved, themePreference: 'system' });
      return;
    }
    applyTheme(pref);
    set({ theme: pref, themePreference: pref });
  },
  toggleTheme: () =>
    set((s) => {
      const next: Theme = s.theme === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      return { theme: next, themePreference: next };
    }),
  colorConvention: initialColorConvention(),
  setColorConvention: (colorConvention) => {
    try {
      localStorage.setItem('cbr_color_convention', colorConvention);
    } catch {
      /* 隐私模式不可写时当前会话内仍然生效。 */
    }
    set({ colorConvention });
  },
  sidebarCollapsed: false,
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  cmdkOpen: false,
  setCmdkOpen: (cmdkOpen) => set({ cmdkOpen }),
  aiDockOpen: (() => {
    try {
      return localStorage.getItem('cbr_ai_dock_open') !== '0';
    } catch {
      return true;
    }
  })(),
  setAiDockOpen: (aiDockOpen) => {
    try {
      localStorage.setItem('cbr_ai_dock_open', aiDockOpen ? '1' : '0');
    } catch {
      /* 隐私模式不可写，当前会话内仍然生效。 */
    }
    set({ aiDockOpen });
  },
  processDrawerOpen: (() => {
    try {
      return localStorage.getItem('cbr_process_drawer_open') !== '0';
    } catch {
      return true;
    }
  })(),
  setProcessDrawerOpen: (processDrawerOpen) => {
    try {
      localStorage.setItem('cbr_process_drawer_open', processDrawerOpen ? '1' : '0');
    } catch {
      /* 隐私模式不可写，当前会话内仍然生效。 */
    }
    set({ processDrawerOpen });
  },

  welcomeOpen: !localStorage.getItem('cbr_onboarded'),
  setWelcomeOpen: (welcomeOpen) => set({ welcomeOpen }),
  completeOnboarding: () => {
    localStorage.setItem('cbr_onboarded', '1');
    // 教程始终在真实数据上运行，不再装载演示库。
    localStorage.setItem('cbr_tutorial_mode', 'light');
    set({ welcomeOpen: false, onboardingOpen: false, tutorialMode: 'light' });
  },
  tutorialMode: 'light',
  onboardingOpen: false,
  setOnboardingOpen: (onboardingOpen) => {
    if (!onboardingOpen) localStorage.setItem('cbr_onboarded', '1');
    set({ onboardingOpen });
  },
  tutorialActive: false,
  tutorialStep: (() => {
    const raw = Number(localStorage.getItem('cbr_tutorial_step') ?? '0');
    return Number.isFinite(raw) ? Math.min(Math.max(raw, 0), TUTORIAL_STEP_COUNT - 1) : 0;
  })(),
  // 导航由调用方负责（路由是唯一真源），store 只改自身状态。
  startTutorial: () => {
    localStorage.setItem('cbr_tutorial_step', '0');
    set({ tutorialActive: true, tutorialStep: 0 });
  },
  nextTutorialStep: () =>
    set((s) => {
      const next = s.tutorialStep + 1;
      if (next >= TUTORIAL_STEP_COUNT) {
        localStorage.setItem('cbr_tutorial_step', '0');
        localStorage.setItem('cbr_tutorial_done', '1');
        return { tutorialActive: false, tutorialStep: 0 };
      }
      localStorage.setItem('cbr_tutorial_step', String(next));
      return { tutorialStep: next };
    }),
  stopTutorial: () => set({ tutorialActive: false }),
}));
