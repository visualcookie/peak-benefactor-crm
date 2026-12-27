import { QueryClient, queryOptions, skipToken } from '@tanstack/react-query';
import { api } from './api.ts';

export const queryClient = new QueryClient({
  defaultOptions: { queries: { networkMode: 'always', retry: false, refetchOnWindowFocus: false, staleTime: 0 } },
});

/** `GET /api/<path>` as a query; a null path loads nothing. */
export function apiQuery<T>(path: string | null) {
  return queryOptions({
    queryKey: ['api', path],
    queryFn: path === null ? skipToken : () => api<T>(path),
  });
}

/** Reload all data on screen, e.g. after a change. */
export function refresh(): void {
  void queryClient.invalidateQueries({ queryKey: ['api'] });
}
