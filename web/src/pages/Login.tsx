import { useNavigate, useRouter, useSearch } from '@tanstack/react-router';
import { type FormEvent, useEffect, useState } from 'react';
import { api } from '../lib/api.ts';
import { safeRedirect } from '../lib/navigation.ts';
import { signedIn, useUser } from '../lib/session.ts';
import { Button } from '../ui/Button.tsx';
import { ErrorState } from '../ui/display.tsx';
import { TextField } from '../ui/fields.tsx';
import { LoginIcon, SendLinkIcon } from '../ui/icons.ts';

/**
 * The emailed link is APP_URL/anmelden?token=… . A click is required, so mail scanners cannot use it up. It works
 * only in the browser that requested it (the server checks a cookie set with the request).
 */
const tokenFromUrl = () => new URLSearchParams(location.search).get('token');

export function Login() {
  const user = useUser();
  const navigate = useNavigate();
  const router = useRouter();
  const { redirect } = useSearch({ from: '/anmelden' });
  const from = safeRedirect(redirect);
  const [token, setToken] = useState(tokenFromUrl);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Already signed in (and no link to use): on to where the visitor wanted to go.
  const leaving = Boolean(user) && !token;
  useEffect(() => {
    if (leaving) router.history.replace(from);
  }, [leaving, from, router]);
  if (leaving) return null;

  /** The token is used (or refused): it leaves the address. */
  const clearToken = () => {
    void navigate({ to: '/anmelden', search: { redirect }, replace: true });
    setToken(null);
  };

  const redeem = async () => {
    setBusy(true);
    try {
      await api('auth/magic-link/consume', 'POST', { token });
      // The token leaves the address; once the new user is loaded the page goes on (the effect above).
      void navigate({ to: '/anmelden', search: { redirect }, replace: true });
      await signedIn();
      setToken(null);
    } catch (e) {
      setError((e as Error).message);
      clearToken();
    } finally {
      setBusy(false);
    }
  };

  const requestLink = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('auth/magic-link', 'POST', { email });
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-6">
      <div className="w-full max-w-sm">
        <img src="/logo.png" alt="" className="mx-auto mb-5 h-24 w-auto" />
        <p className="text-center font-display text-5xl font-semibold tracking-[0.06em] text-white">Benefactor</p>
        <p className="mt-2 mb-10 text-center text-[11px] font-semibold uppercase tracking-[0.32em] text-gold">
          Cars · CRM
        </p>
        <div className="rounded-[6px] border border-white/10 bg-white/[0.03] p-6">
          {error && (
            <div className="mb-4">
              <ErrorState text={error} />
            </div>
          )}
          {token ? (
            <>
              <p className="mb-5 text-sm text-white/70">Dein Anmeldelink ist bereit.</p>
              <Button className="w-full" icon={LoginIcon} onClick={redeem} disabled={busy}>
                Anmelden
              </Button>
            </>
          ) : sent ? (
            <p className="text-sm text-white/75">
              Wenn die Adresse eingeladen ist, kommt gleich eine E-Mail mit dem Anmeldelink. Öffne ihn in diesem
              Browser.
            </p>
          ) : (
            <form className="space-y-4" onSubmit={requestLink}>
              <TextField
                label="E-Mail"
                type="email"
                required
                autoComplete="email"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
              <Button type="submit" className="w-full" icon={SendLinkIcon} disabled={busy}>
                Anmeldelink senden
              </Button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
