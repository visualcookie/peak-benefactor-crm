import { queryOptions, useQuery } from '@tanstack/react-query';
import { ApiError, api, SESSION_EXPIRED, type User } from './api.ts';
import { isTransientError } from './errors.ts';
import { queryClient } from './query.ts';

/**
 * The signed-in user; null when signed out (a 401). Any other failure (the API still starting, e.g. under `npm run dev`
 * the web is up before the API) is asked again every 2 s for a minute, so a 503 install_required still opens the wizard.
 */
export const meQuery = queryOptions({
  queryKey: ['auth', 'me'],
  queryFn: () =>
    api<User>('auth/me').catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }),
  networkMode: 'always',
  retry: (count, e) => count < 30 && isTransientError(e),
  retryDelay: 2000,
  staleTime: 60_000,
});

/** undefined while loading, null when signed out. */
export function useUser(): User | null | undefined {
  const { data, isError } = useQuery(meQuery);
  // No user and a failure that stays (an answer of the API, or the retries used up) shows sign-in; a failed refetch keeps the user.
  return data === undefined && isError ? null : data;
}

/** Inside the signed-in layout: the user is always there. */
export function useSession(): { user: User; logout: () => Promise<void> } {
  const user = useUser();
  if (!user) throw new Error('Nicht angemeldet');
  return { user, logout };
}

/** Only drops the user once the server has ended the session; an error reaches the caller. */
export async function logout(): Promise<void> {
  await api('auth/logout', 'POST');
  queryClient.setQueryData(meQuery.queryKey, null);
  queryClient.removeQueries({ queryKey: ['api'] });
}

/** After a sign-in (or a changed name): the previous user's data must never show for the next one. */
export async function signedIn(): Promise<void> {
  queryClient.removeQueries({ queryKey: ['api'] });
  await queryClient.fetchQuery({ ...meQuery, staleTime: 0, retry: false });
}

/** Call once at startup: a 401 anywhere ends the session. */
export function watchSession(): void {
  window.addEventListener(SESSION_EXPIRED, () => queryClient.setQueryData(meQuery.queryKey, null));
}

export const isManagement = (user: User) => user.role === 'management';
