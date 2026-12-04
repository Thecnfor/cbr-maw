import type React from 'react';
import { useCallback, useRef, useState } from 'react';

/**
 * 侧栏宽度拖拽。面板在右侧，向左拖变大。
 * 宽度写入 localStorage，重启后保持；拖动期间由调用方关掉 width 过渡，
 * 否则过渡会和鼠标位置互相追赶，产生粘滞感。
 *
 * 拖动用 window 级 pointer 事件而非元素级 pointer capture：
 * 手柄很窄，指针稍微移出就会丢事件；挂到 window 才能稳定跟手。
 */

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export interface ResizableWidthOptions {
  defaultWidth: number;
  min: number;
  max: number;
}

export interface ResizableWidth {
  width: number;
  dragging: boolean;
  reset: () => void;
  handleProps: {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => void;
    onDoubleClick: () => void;
  };
}

export function useResizableWidth(key: string, options: ResizableWidthOptions): ResizableWidth {
  const { defaultWidth, min, max } = options;
  const [width, setWidth] = useState<number>(() => {
    try {
      const raw = localStorage.getItem(key);
      const stored = raw === null ? Number.NaN : Number(raw);
      return Number.isFinite(stored) ? clamp(stored, min, max) : defaultWidth;
    } catch {
      return defaultWidth;
    }
  });
  const [dragging, setDragging] = useState(false);
  const widthRef = useRef(width);

  const persist = useCallback(
    (next: number) => {
      widthRef.current = next;
      setWidth(next);
      try {
        localStorage.setItem(key, String(Math.round(next)));
      } catch {
        // 隐私模式等场景写不进去时，至少本次会话内仍然生效。
      }
    },
    [key],
  );

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      event.preventDefault();
      const startX = event.clientX;
      const startWidth = widthRef.current;
      setDragging(true);

      const onMove = (moveEvent: PointerEvent) => {
        const next = clamp(startWidth + (startX - moveEvent.clientX), min, max);
        widthRef.current = next;
        setWidth(next);
      };
      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        persist(widthRef.current);
        setDragging(false);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [min, max, persist],
  );

  const reset = useCallback(() => persist(defaultWidth), [persist, defaultWidth]);

  return {
    width,
    dragging,
    reset,
    handleProps: {
      onPointerDown,
      onDoubleClick: reset,
    },
  };
}
