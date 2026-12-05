/**
 * 桌面壳能力的唯一判空入口。
 *
 * 浏览器 / 纯 dev 下 `window.cbrDesktop` 不存在，所有桌面专属 UI（自绘窗口按钮、
 * 标题栏拖拽等）都必须显式回退，不能假定 Electron 宿主一定存在。
 */
export interface DesktopBridge {
  platform?: string;
  minimize: () => void;
  maximize: () => void;
  close: () => void;
}

export function desktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { cbrDesktop?: DesktopBridge }).cbrDesktop ?? null;
}

/** 是否运行在 Electron 桌面壳内（业务桥存在与否由 `lib/bridge.ts` 单独判断）。 */
export function isDesktopHost(): boolean {
  return desktopBridge() !== null;
}
