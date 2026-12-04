/**
 * 每个会话的滚动位置记忆。
 *
 * 用 localStorage 存一张 `panel:sessionId -> scrollTop` 的表：
 * 会话数不多、数据极小，没必要上 IndexedDB；写入按 rAF 节流。
 * 侧舱（dock）与全屏工作台（stage）各自独立记忆，互不干扰。
 */

const STORAGE_KEY = 'cbr_chat_scroll_positions';

type ScrollMap = Record<string, number>;

function read(): ScrollMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as ScrollMap) : {};
  } catch {
    return {};
  }
}

export function getScrollTop(key: string): number | null {
  const value = read()[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function setScrollTop(key: string, top: number): void {
  if (!Number.isFinite(top)) return;
  const map = read();
  const rounded = Math.max(0, Math.round(top));
  if (map[key] === rounded) return;
  map[key] = rounded;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* 隐私模式不可写，本次会话内仍可跟随。 */
  }
}

export function makeScrollKey(panel: 'dock' | 'stage', sessionId: string | null): string | null {
  return sessionId ? `${panel}:${sessionId}` : null;
}
