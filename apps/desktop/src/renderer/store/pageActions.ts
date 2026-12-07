import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import { useSpaceActive, useSpaceId } from '../lib/spaceActivity';

/** 页面真实动作：agent 只能提议，L1/L2 必须由人点击执行。 */
export type PageActionRisk = 'L0' | 'L1' | 'L2';

export interface PageAction {
  id: string;
  label: string;
  risk: PageActionRisk;
  enabled?: boolean;
  /** 返回一句结果摘要，回传给 agent 继续对话。 */
  run: () => string | Promise<string>;
}

interface PageActionState {
  actions: PageAction[];
  actionOwner: string;
  setActions: (actions: PageAction[], owner?: string) => void;
}

export const usePageActionStore = create<PageActionState>((set) => ({
  actions: [],
  actionOwner: '',
  setActions: (actions, owner = '') => set({ actions, actionOwner: owner }),
}));

function clearOwnedActions(owner: string) {
  const store = usePageActionStore.getState();
  if (store.actionOwner === owner) store.setActions([], '');
}

/** 页面挂载时注册、卸载时清理；按 action id + enabled 去重，避免每帧重注册。 */
export function useRegisterPageActions(actions: PageAction[]) {
  const active = useSpaceActive();
  const registeredSpace = useSpaceId();
  const latest = useRef(actions);
  latest.current = actions;
  const signature = actions.map((action) => `${action.id}:${action.enabled !== false}`).join('|');
  // biome-ignore lint/correctness/useExhaustiveDependencies: signature 已覆盖 action 集合，run 回调由 ref 保持最新。
  useEffect(() => {
    if (!active) {
      clearOwnedActions(registeredSpace);
      return;
    }
    usePageActionStore.getState().setActions(latest.current, registeredSpace);
    return () => clearOwnedActions(registeredSpace);
  }, [signature, active, registeredSpace]);
}

/** 执行页面动作；没有注册或已禁用时返回 null。 */
export async function runPageAction(
  id: string,
): Promise<{ found: boolean; result?: string; risk?: PageActionRisk }> {
  const action = usePageActionStore.getState().actions.find((item) => item.id === id);
  if (!action || action.enabled === false) return { found: false };
  try {
    const result = await action.run();
    return { found: true, risk: action.risk, result: typeof result === 'string' ? result : undefined };
  } catch (err) {
    return {
      found: true,
      risk: action.risk,
      result: err instanceof Error ? err.message : String(err),
    };
  }
}
