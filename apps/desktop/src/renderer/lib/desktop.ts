import type { UiRuntimeFlags } from '@cbr-maw/contracts';

/**
 * 桌面壳能力的唯一判空入口。
 *
 * 浏览器 / 纯 dev 下 `window.cbrDesktop` 不存在，所有桌面专属 UI（自绘窗口按钮、
 * 标题栏拖拽等）都必须显式回退，不能假定 Electron 宿主一定存在。
 */
export interface DesktopBridge {
  platform?: string;
  uiFlags?: UiRuntimeFlags | null;
  minimize: () => void;
  maximize: () => void;
  close: () => void;
  /** 复制文本；由主进程 Electron clipboard 执行（渲染层无 Web 剪贴板权限）。 */
  copyText?: (text: string) => Promise<boolean>;
}

export function desktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { cbrDesktop?: DesktopBridge }).cbrDesktop ?? null;
}

export function uiRuntimeFlags(): UiRuntimeFlags | null {
  return desktopBridge()?.uiFlags ?? null;
}
