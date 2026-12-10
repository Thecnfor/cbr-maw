import { createContext, useContext } from 'react';

/** 被保活但隐藏的空间仍挂载，不应继续登记为当前页面上下文。 */
export const SpaceActiveContext = createContext(true);
export const SpaceIdContext = createContext('');

export function useSpaceActive(): boolean {
  return useContext(SpaceActiveContext);
}

export function useSpaceId(): string {
  return useContext(SpaceIdContext);
}
