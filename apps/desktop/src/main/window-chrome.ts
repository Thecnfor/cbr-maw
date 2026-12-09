/**
 * Windows 原生标题栏覆盖层（WCO）与窗口底色。
 *
 * 这两块颜色由操作系统绘制，CSS 令牌管不到，必须由渲染进程把当前主题算出的颜色回传。
 * 跨 IPC 的是字符串，进原生 API 前先在这里按 CSS 颜色白名单校验。
 */

export const WINDOW_CHROME_CHANNEL = 'cbr:window:chrome';

export interface WindowChrome {
  /** WCO 底色，对应 --surface-base。 */
  overlayColor: string;
  /** WCO 按钮符号色，对应 --text-primary。 */
  overlaySymbolColor: string;
  /** 窗口底色，对应 --surface-sunken（首帧与窗口边缘可见）。 */
  backgroundColor: string;
}

const CSS_COLOR_RE = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgb|hsl)a?\([\d\s.,%/+]+\))$/i;

function readColor(value: unknown): string | null {
  return typeof value === 'string' && CSS_COLOR_RE.test(value.trim()) ? value.trim() : null;
}

/** 三项颜色任一不合法就整包丢弃，绝不把任意字符串送进原生窗口 API。 */
export function parseWindowChrome(payload: unknown): WindowChrome | null {
  if (!payload || typeof payload !== 'object') return null;
  const raw = payload as Record<string, unknown>;
  const overlayColor = readColor(raw.overlayColor);
  const overlaySymbolColor = readColor(raw.overlaySymbolColor);
  const backgroundColor = readColor(raw.backgroundColor);
  if (!overlayColor || !overlaySymbolColor || !backgroundColor) return null;
  return { overlayColor, overlaySymbolColor, backgroundColor };
}
