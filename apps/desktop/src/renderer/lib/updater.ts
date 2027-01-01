import { useEffect, useState } from 'react';
import { desktopBridge, type UpdateState } from './desktop';

/** 订阅主进程更新状态：挂载时拉一次快照，之后跟随 `cbr:update:state` 事件刷新。 */
export function useUpdaterState(): UpdateState | null {
  const [state, setState] = useState<UpdateState | null>(null);

  useEffect(() => {
    const updater = desktopBridge()?.updater;
    if (!updater) return;
    let cancelled = false;
    const onState = (event: Event) => {
      const next = (event as CustomEvent<UpdateState>).detail;
      if (next && typeof next === 'object') setState(next);
    };
    window.addEventListener('cbr:update:state', onState);
    void updater
      .getState()
      .then((next) => {
        if (!cancelled && next) setState(next);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      window.removeEventListener('cbr:update:state', onState);
    };
  }, []);

  return state;
}
