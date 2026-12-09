import type { ViewContext } from '@cbr-maw/contracts';
import { useEffect } from 'react';
import { create } from 'zustand';
import { buildCommandTable } from '../lib/commands';
import { useSpaceActive, useSpaceId } from '../lib/spaceActivity';
import { SPACE_META } from '../lib/spaces';

/**
 * 当前主画面的结构化上下文。
 *
 * 只放页面上真实存在的数字与标题；追问建议由服务端根据这些事实动态生成，
 * 不在客户端写死任何问题。
 *
 * 同时承载 Copilot 需要的结构化 `ViewContext`：
 * - `resources`：屏幕上正在展示的对象 URI（run:// ev:// series:// …）；
 * - `selection`：当前选中对象（行/区间/证据/维度/文本）；
 * - `actions`：当前视图可触发的命令 ID（与 Cmd+K 共用同一张命令表）。
 */

export interface PageFact {
  label: string;
  value: string;
}

export interface PageContext {
  space: string;
  title: string;
  facts: PageFact[];
}

/** 页面可登记的结构化视图信息（resources / selection / visible_range）。 */
export interface ViewContextInput {
  resources?: string[];
  selection?: ViewContext['selection'];
  visible_range?: { start: string; end: string };
}

interface PageContextState extends PageContext {
  signature: string;
  pageOwner: string;
  /** 结构化视图信息，与 facts 并行维护。 */
  view: ViewContextInput;
  viewOwner: string;
  setPageContext: (next: PageContext, owner?: string) => void;
  setViewContext: (next: ViewContextInput, owner?: string) => void;
}

const EMPTY: PageContext = { space: '', title: '', facts: [] };

export const usePageContextStore = create<PageContextState>((set, get) => ({
  ...EMPTY,
  signature: '',
  pageOwner: '',
  view: {},
  viewOwner: '',
  setPageContext: (next, owner = next.space) => {
    const signature = JSON.stringify(next);
    if (get().signature === signature && get().pageOwner === owner) return;
    set({ ...next, signature, pageOwner: owner });
  },
  setViewContext: (view, owner = '') => {
    if (JSON.stringify(get().view) === JSON.stringify(view) && get().viewOwner === owner) return;
    set({ view, viewOwner: owner });
  },
}));

/** 在视图里登记当前页面事实；值不变时不触发重渲染。 */
export function useRegisterPageContext(space: string, title: string, facts: PageFact[]) {
  const active = useSpaceActive();
  const registeredSpace = useSpaceId();
  const signature = JSON.stringify({ space, title, facts });
  // biome-ignore lint/correctness/useExhaustiveDependencies: signature 已覆盖全部字段，逐项依赖会因数组字面量每帧重建。
  useEffect(() => {
    if (!active) return;
    usePageContextStore.getState().setPageContext({ space, title, facts }, registeredSpace);
  }, [signature, active, registeredSpace]);
}

/** 在视图里登记结构化视图上下文（resources / selection / 可见区间）。 */
export function useRegisterViewContext(input: ViewContextInput) {
  const active = useSpaceActive();
  const registeredSpace = useSpaceId();
  const signature = JSON.stringify(input);
  // biome-ignore lint/correctness/useExhaustiveDependencies: signature 已覆盖全部字段。
  useEffect(() => {
    if (!active) return;
    usePageContextStore.getState().setViewContext(input, registeredSpace);
  }, [signature, active, registeredSpace]);
}

/**
 * 组装发给 Copilot 的结构化 `ViewContext`。
 * 导航覆盖全部空间；动作来自命令表与当前页面注册的真实动作，
 * 确保「页面能做」与「Copilot 能看到」是同一套。
 */
export function composeViewContext(
  page: PageContext,
  view: ViewContextInput,
  asOf: string,
  pageActions: Array<{ id: string; label: string; risk: 'L0' | 'L1' | 'L2'; enabled?: boolean }> = [],
): ViewContext {
  const commands = buildCommandTable({
    spaces: Object.values(SPACE_META).map((space) => ({ id: space.id, label: space.label })),
  }).filter((command) => command.group === '动作' || command.id.startsWith('ui.navigate.'));

  const catalog = [
    ...commands.map((command) => ({
      id: command.id,
      label: command.label,
      risk: command.risk,
      enabled: command.enabled ?? true,
    })),
    ...pageActions.map((action) => ({
      id: action.id,
      label: action.label,
      risk: action.risk,
      enabled: action.enabled ?? true,
    })),
  ].filter((action, index, list) => list.findIndex((item) => item.id === action.id) === index);

  return {
    space: page.space,
    route: page.space ? `/${page.space}` : '/',
    title: page.title,
    as_of: asOf,
    resources: view.resources ?? [],
    selection: view.selection ?? null,
    ...(view.visible_range ? { visible_range: view.visible_range } : {}),
    actions: catalog.map((action) => action.id),
    action_catalog: catalog,
  };
}
