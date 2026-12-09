import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { orpcClient } from './orpc';
import type { ResearchValidation, SituationOverview } from './types';

const RESEARCH_GC_TIME_MS = 30 * 60_000;

export function researchValidationOptions(asOf: string) {
  return queryOptions({
    queryKey: ['research-validation', asOf],
    queryFn: () => orpcClient.research.validation({ asOf }) as unknown as Promise<ResearchValidation>,
    staleTime: 60_000,
    gcTime: RESEARCH_GC_TIME_MS,
    retry: 1,
  });
}

/** 首屏空闲时预热各空间首屏数据，避免首次切页等待完整聚合。 */
export function useWorkspacePrefetch(asOf: string) {
  const queryClient = useQueryClient();

  useEffect(() => {
    // 研究聚合要读取内核与最近决策卡，优先发起；其余首屏查询在空闲时预热。
    void queryClient.prefetchQuery(researchValidationOptions(asOf));

    const prefetch = () => {
      void queryClient.prefetchQuery({
        queryKey: ['situation-overview', asOf],
        queryFn: () => orpcClient.situation.overview({ asOf }) as Promise<SituationOverview>,
      });
      void queryClient.prefetchQuery({
        queryKey: ['investigations'],
        queryFn: () => orpcClient.investigations.list(),
      });
      void queryClient.prefetchQuery({
        queryKey: ['library-sources'],
        queryFn: () => orpcClient.knowledge.sources(),
      });
      void queryClient.prefetchQuery({
        queryKey: ['data-cards', asOf],
        queryFn: () => orpcClient.knowledge.dataCards({ asOf }),
      });
      void queryClient.prefetchQuery({
        queryKey: ['series-catalog'],
        queryFn: async () => {
          const res = await orpcClient.situation.seriesCatalog();
          return (res as { series?: unknown[] })?.series ?? [];
        },
      });
    };
    const idleId =
      typeof window.requestIdleCallback === 'function'
        ? window.requestIdleCallback(prefetch, { timeout: 1200 })
        : undefined;
    const timer = idleId === undefined ? window.setTimeout(prefetch, 400) : undefined;
    return () => {
      if (idleId !== undefined) window.cancelIdleCallback(idleId);
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [queryClient, asOf]);
}
