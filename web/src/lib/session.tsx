import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { ApiError, api, SESSION_EXPIRED, type User } from './api.ts';

interface SessionState {
  /** undefined while loading, null when signed out. */
  user: User | null | undefined;
  signedIn: () => Promise<void>;
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>();
  const load = useCallback(() => api<User>('auth/me').then(setUser, () => setUser(null)), []);

  useEffect(() => {
    // A 401 means signed out. Any other failure (the API still starting, e.g. under `npm run dev` the web is up before
    // the API): show sign-in, but ask again every 2 s for a minute, so a 503 install_required still opens the wizard.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const attempt = (left: number) =>
      api<User>('auth/me').then(
        (u) => !stopped && setUser(u),
        (e: unknown) => {
          if (stopped) return;
          setUser(null);
          // An ApiError below 500, or install_required (api() opens the wizard), is a real answer: no retry.
          const answered = e instanceof ApiError && (e.status < 500 || e.code !== undefined);
          if (!answered && left > 0) timer = setTimeout(() => attempt(left - 1), 2000);
        },
      );
    attempt(30);
    const expired = () => setUser(null);
    window.addEventListener(SESSION_EXPIRED, expired);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener(SESSION_EXPIRED, expired);
    };
  }, []);

  const logout = useCallback(async () => {
    // Only drop the user once the server has ended the session and cleared the cookie; an error
    // reaches the caller, so the user does not look signed out while the cookie is still valid.
    await api('auth/logout', 'POST');
    setUser(null);
  }, []);

  return <SessionContext.Provider value={{ user, signedIn: load, logout }}>{children}</SessionContext.Provider>;
}

export function useSessionState(): SessionState {
  const s = useContext(SessionContext);
  if (!s) throw new Error('SessionProvider fehlt');
  return s;
}

/** Inside the signed-in layout: the user is always there. */
export function useSession(): { user: User; logout: () => Promise<void> } {
  const { user, logout } = useSessionState();
  if (!user) throw new Error('Nicht angemeldet');
  return { user, logout };
}

export const isManagement = (user: User) => user.role === 'management';
