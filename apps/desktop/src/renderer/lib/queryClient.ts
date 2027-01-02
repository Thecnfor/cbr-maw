import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

export function refreshInvestigations() {
  void queryClient.invalidateQueries({ queryKey: ['investigations'] });
  void queryClient.invalidateQueries({ queryKey: ['situation-overview'] });
}
