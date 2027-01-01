import type { AuthSessionState, UiRuntimeFlags } from '@cbr-maw/contracts';

/**
 * 桌面壳能力的唯一判空入口。
 *
 * 浏览器 / 纯 dev 下 `window.cbrDesktop` 不存在，所有桌面专属 UI（自绘窗口按钮、
 * 标题栏拖拽等）都必须显式回退，不能假定 Electron 宿主一定存在。
 */
/** 由 OS 绘制、需要跟随主题的两块颜色（与 design-system 令牌一一对应）。 */
export interface WindowChrome {
  overlayColor: string;
  overlaySymbolColor: string;
  backgroundColor: string;
}

export type UpdatePhase =
  | 'disabled'
  | 'manual'
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'error';

export interface UpdateProgress {
  percent: number;
  transferred: number;
  total: number;
  bytesPerSecond: number;
}

/** 与主进程 `main/updater-core.ts` 的 UpdateState 保持同构。 */
export interface UpdateState {
  phase: UpdatePhase;
  installKind: 'dev' | 'nsis' | 'appimage' | 'deb' | 'pacman' | 'manual';
  currentVersion: string;
  latestVersion: string | null;
  progress: UpdateProgress | null;
  error: string | null;
  releaseUrl: string;
  checkedAt: number | null;
  canInstall: boolean;
}

export interface DesktopUpdater {
  getState: () => Promise<UpdateState | null>;
  check: () => Promise<UpdateState | null>;
  install: () => Promise<boolean>;
  openRelease: () => Promise<boolean>;
}

export interface DesktopBridge {
  platform?: string;
  uiFlags?: UiRuntimeFlags | null;
  minimize: () => void;
  maximize: () => void;
  close: () => void;
  setWindowChrome?: (chrome: WindowChrome) => void;
  /** 复制文本；由主进程 Electron clipboard 执行（渲染层无 Web 剪贴板权限）。 */
  copyText?: (text: string) => Promise<boolean>;
  auth?: {
    getState: () => Promise<AuthSessionState | null>;
    login: () => Promise<AuthSessionState | null>;
    logout: () => Promise<AuthSessionState | null>;
    selectWorkspace: (workspaceId: string) => Promise<AuthSessionState | null>;
    subscribe: (listener: (state: AuthSessionState) => void) => () => void;
  };
  updater?: DesktopUpdater;
}

export function desktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { cbrDesktop?: DesktopBridge }).cbrDesktop ?? null;
}

export function uiRuntimeFlags(): UiRuntimeFlags | null {
  return desktopBridge()?.uiFlags ?? null;
}
