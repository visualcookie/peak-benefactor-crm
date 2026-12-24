import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, SESSION_EXPIRED, type User } from './api.ts';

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
    load();
    const expired = () => setUser(null);
    window.addEventListener(SESSION_EXPIRED, expired);
    return () => window.removeEventListener(SESSION_EXPIRED, expired);
  }, [load]);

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
