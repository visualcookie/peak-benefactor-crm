import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { api } from '../lib/api.ts';
import { useSessionState } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { ErrorState } from '../ui/display.tsx';
import { TextField } from '../ui/fields.tsx';
import { LoginIcon, SendLinkIcon } from '../ui/icons.ts';

/** The emailed link is APP_URL/#token=… . A click is required, so mail scanners cannot use it up. */
const tokenFromHash = () => new URLSearchParams(location.hash.slice(1)).get('token');

export function Login() {
  const { user, signedIn } = useSessionState();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/';
  const [token, setToken] = useState(tokenFromHash);
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user && !token) return <Navigate to={from} replace />;

  const redeem = async () => {
    setBusy(true);
    try {
      await api('auth/redeem', 'POST', { token });
      history.replaceState(null, '', '/anmelden');
      setToken(null);
      await signedIn();
      navigate(from, { replace: true });
    } catch (e) {
      setError((e as Error).message);
      history.replaceState(null, '', '/anmelden');
      setToken(null);
    } finally {
      setBusy(false);
    }
  };

  const requestLink = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('auth/link', 'POST', { email });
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
              Wenn die Adresse eingeladen ist, kommt gleich eine E-Mail mit dem Anmeldelink.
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
