import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { PanelImperativeHandle } from 'react-resizable-panels';

/**
 * 可折叠分栏的展开/收起动画与开关状态同步。
 *
 * - 首次挂载直接按 `open` 就位，不播放动画，避免沿用旧布局先缩回再展开；
 * - 之后再切换用 rAF 让过渡类先落进 DOM，宽度变化才有过渡；
 * - `onResize` 把「窗口太窄/手动拖到收起」的结果写回开关，按钮状态不会和实际宽度脱节。
 */
export function usePanelDisclosure({
  panelRef,
  open,
  setOpen,
  enabled = true,
}: {
  panelRef: React.RefObject<PanelImperativeHandle | null>;
  open: boolean;
  setOpen: (open: boolean) => void;
  enabled?: boolean;
}) {
  const ready = useRef(false);
  const [animating, setAnimating] = useState(false);

  useLayoutEffect(() => {
    if (!enabled) {
      ready.current = false;
      setAnimating(false);
      return;
    }
    const panel = panelRef.current;
    if (!panel) return;
    if (!ready.current) {
      ready.current = true;
      if (open) panel.expand();
      else panel.collapse();
      return;
    }
    setAnimating(true);
    const frame = requestAnimationFrame(() => (open ? panel.expand() : panel.collapse()));
    const timer = window.setTimeout(() => setAnimating(false), 360);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [open, enabled, panelRef]);

  const onResize = useCallback(
    (size: { inPixels: number }) => {
      if (animating) return;
      const next = size.inPixels > 1;
      if (next !== open) setOpen(next);
    },
    [animating, open, setOpen],
  );

  return { animating, onResize };
}
