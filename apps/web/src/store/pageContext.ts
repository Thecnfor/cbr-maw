import type { ViewContext } from '@cbr-maw/contracts';
import { useEffect } from 'react';
import { create } from 'zustand';
import { buildCommandTable } from '../lib/commands';
import { isSpace, SPACE_META, type SpaceId } from '../lib/spaces';

/**
 * 当前主画面的结构化上下文。
 *
 * 只放页面上真实存在的数字与标题；追问建议由服务端根据这些事实动态生成，
 * 不在客户端写死任何问题。
 *
 * 同时承载 Copilot 需要的结构化 `ViewContext`（harness-redesign §10.2）：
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
  /** 结构化视图信息，与 facts 并行维护。 */
  view: ViewContextInput;
  setPageContext: (next: PageContext) => void;
  setViewContext: (next: ViewContextInput) => void;
}

const EMPTY: PageContext = { space: '', title: '', facts: [] };

export const usePageContextStore = create<PageContextState>((set, get) => ({
  ...EMPTY,
  signature: '',
  view: {},
  setPageContext: (next) => {
    const signature = JSON.stringify(next);
    if (get().signature === signature) return;
    set({ ...next, signature });
  },
  setViewContext: (view) => {
    if (JSON.stringify(get().view) === JSON.stringify(view)) return;
    set({ view });
  },
}));

/** 在视图里登记当前页面事实；值不变时不触发重渲染。 */
export function useRegisterPageContext(space: string, title: string, facts: PageFact[]) {
  const signature = JSON.stringify({ space, title, facts });
  // biome-ignore lint/correctness/useExhaustiveDependencies: signature 已覆盖全部字段，逐项依赖会因数组字面量每帧重建。
  useEffect(() => {
    usePageContextStore.getState().setPageContext({ space, title, facts });
  }, [signature]);
}

/** 在视图里登记结构化视图上下文（resources / selection / 可见区间）。 */
export function useRegisterViewContext(input: ViewContextInput) {
  const signature = JSON.stringify(input);
  // biome-ignore lint/correctness/useExhaustiveDependencies: signature 已覆盖全部字段。
  useEffect(() => {
    usePageContextStore.getState().setViewContext(input);
  }, [signature]);
}

/**
 * 组装发给 Copilot 的结构化 `ViewContext`。
 * 动作列表取当前空间的命令表子集，确保「面板能做」与「Copilot 能做」是同一套。
 */
export function composeViewContext(page: PageContext, view: ViewContextInput, asOf: string): ViewContext {
  const spaceId = isSpace(page.space) ? (page.space as SpaceId) : null;
  const actions = buildCommandTable({
    spaces: spaceId ? [{ id: spaceId, label: SPACE_META[spaceId].label }] : [],
  })
    .filter((c) => c.group === '动作' || c.id === `ui.navigate.${spaceId}`)
    .map((c) => c.id);

  return {
    space: page.space,
    route: page.space ? `/${page.space}` : '/',
    title: page.title,
    as_of: asOf,
    resources: view.resources ?? [],
    selection: view.selection ?? null,
    ...(view.visible_range ? { visible_range: view.visible_range } : {}),
    actions,
  };
}
