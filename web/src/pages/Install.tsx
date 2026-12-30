import { Navigate, useNavigate } from '@tanstack/react-router';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { ApiError } from '../lib/api.ts';
import { CODE_KEY, type InstallManager, isInstallCodeInvalid } from '../lib/install.ts';
import { installApi } from '../lib/installApi.ts';
import { Button } from '../ui/Button.tsx';
import { ErrorState, Loading } from '../ui/display.tsx';
import { Icon } from '../ui/Icon.tsx';
import { CheckIcon, ReloadIcon } from '../ui/icons.ts';
import { panel } from '../ui/styles.ts';
import {
  CodeStep,
  DoneStep,
  FilesStep,
  FinishStep,
  ImportStep,
  MailStep,
  type StepContext,
  TrialStep,
} from './InstallSteps.tsx';

type Step = 'code' | 'mail' | 'files' | 'trial' | 'import' | 'finish' | 'done';

const STEPS: { key: Step; title: string }[] = [
  { key: 'code', title: 'Einrichtungscode' },
  { key: 'mail', title: 'Testmail' },
  { key: 'files', title: 'Dateien' },
  { key: 'trial', title: 'Probelauf' },
  { key: 'import', title: 'Import' },
  { key: 'finish', title: 'Erste Anmeldung' },
  { key: 'done', title: 'Fertig' },
];

const readCode = () => sessionStorage.getItem(CODE_KEY) ?? '';

/**
 * Checks the code, then whether the import has already happened (active Leitung members exist): then the wizard
 * goes on at Erste Anmeldung, since the uploaded files are gone. Used after typing a code and after a reload.
 */
async function checkCode(code: string): Promise<{ imported: boolean }> {
  await installApi('code', code, 'POST');
  const managers = await installApi<InstallManager[]>('managers', code);
  return { imported: managers.length > 0 };
}

/**
 * The install wizard (/einrichtung), outside the signed-in layout. Once set up it sends to /anmelden. The code is
 * kept in sessionStorage; after a reload the wizard checks it and goes on at Dateien (the trial and import results
 * are not kept by the server), or at Erste Anmeldung when the import has already happened.
 */
export function Install() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<{ done: boolean } | { error: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [code, setCode] = useState(readCode);
  // A stored code is checked first ('resume').
  const [step, setStep] = useState<Step | 'resume'>(() => (readCode() ? 'resume' : 'code'));
  const [summaries, setSummaries] = useState<Partial<Record<Step, string>>>({});
  // A wrong code sends back to step 1 with this message; `resets` remounts the step so it shows it.
  const [codeError, setCodeError] = useState('');
  const [resets, setResets] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt only triggers a new load
  useEffect(() => {
    let current = true;
    setStatus(null);
    installApi<{ done: boolean }>('', '').then(
      (s) => current && setStatus(s),
      (e: unknown) => current && setStatus({ error: (e as Error).message }),
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  const fail = useCallback(
    (e: unknown): string => {
      if (e instanceof ApiError && isInstallCodeInvalid(e.status, e.code)) {
        sessionStorage.removeItem(CODE_KEY);
        setCode('');
        setCodeError(e.message);
        setResets((n) => n + 1);
        setStep('code');
        return '';
      }
      if (e instanceof ApiError && e.status === 404) {
        // Set up meanwhile (another tab or person): the wizard is gone.
        sessionStorage.removeItem(CODE_KEY);
        navigate({ to: '/anmelden', replace: true });
        return '';
      }
      return (e as Error).message || 'Unbekannter Fehler';
    },
    [navigate],
  );

  // After a reload: is the stored code still valid (a restart makes a new one), and has the import happened?
  useEffect(() => {
    if (step !== 'resume' || !status || !('done' in status) || status.done) return;
    let current = true;
    (async () => {
      try {
        const { imported } = await checkCode(code);
        if (!current) return;
        setSummaries(imported ? { code: 'Bestätigt', import: 'Importiert' } : { code: 'Bestätigt' });
        setStep(imported ? 'finish' : 'files');
      } catch (e) {
        if (!current) return;
        const text = fail(e);
        if (text) {
          setCodeError(text);
          setStep('code');
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [step, status, code, fail]);

  if (!status) return <Shell>{<Loading />}</Shell>;
  if ('error' in status)
    return (
      <Shell>
        <div className="space-y-4">
          <ErrorState text={status.error} />
          <Button variant="outline" icon={ReloadIcon} onClick={() => setAttempt((n) => n + 1)}>
            Erneut versuchen
          </Button>
        </div>
      </Shell>
    );
  // Already set up: the wizard is gone for good.
  if (status.done) return <Navigate to="/anmelden" replace />;
  if (step === 'resume') return <Shell>{<Loading text="Code wird geprüft …" />}</Shell>;

  const ctx: StepContext = { code, fail };
  const go = (from: Step, to: Step) => (summary: string) => {
    setSummaries((s) => ({ ...s, [from]: summary }));
    setStep(to);
  };
  const current = STEPS.findIndex((s) => s.key === step);

  const body: Record<Step, ReactNode> = {
    code: (
      <CodeStep
        key={resets}
        initialError={codeError}
        fail={fail}
        onSubmit={async (typed) => {
          const { imported } = await checkCode(typed);
          sessionStorage.setItem(CODE_KEY, typed);
          setCode(typed);
          setCodeError('');
          if (imported) {
            // E.g. the tab was closed or the app restarted after the import: only the first sign-in is left.
            setSummaries({ code: 'Bestätigt', import: 'Importiert' });
            setStep('finish');
          } else go('code', 'mail')('Bestätigt');
        }}
      />
    ),
    mail: <MailStep ctx={ctx} onDone={go('mail', 'files')} />,
    files: <FilesStep ctx={ctx} onDone={go('files', 'trial')} />,
    trial: <TrialStep ctx={ctx} onDone={go('trial', 'import')} onBack={() => setStep('files')} />,
    import: <ImportStep ctx={ctx} onDone={go('import', 'finish')} onBack={() => setStep('trial')} />,
    finish: (
      <FinishStep
        ctx={ctx}
        onDone={(email) => {
          sessionStorage.removeItem(CODE_KEY);
          go('finish', 'done')(`Anmeldelink an ${email}`);
        }}
      />
    ),
    done: <DoneStep />,
  };

  return (
    <Shell>
      <ol className="space-y-3">
        {STEPS.map((s, i) => (
          <li
            key={s.key}
            className={`${panel} ${i === current ? 'p-5 sm:p-6' : 'px-5 py-3'}`}
            aria-current={i === current ? 'step' : undefined}
          >
            <div className="flex items-center gap-3">
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-semibold ${
                  i < current
                    ? 'border-gold/50 bg-gold/15 text-gold'
                    : i === current
                      ? 'border-gold bg-gold text-ink'
                      : 'border-white/15 text-white/35'
                }`}
              >
                {i < current ? <Icon icon={CheckIcon} size={12} /> : i + 1}
              </span>
              <h2
                className={`text-base font-semibold ${i > current ? 'text-white/35' : i < current ? 'text-white/70' : 'text-white'}`}
              >
                {s.title}
              </h2>
              {i < current && summaries[s.key] && (
                <span className="truncate text-sm text-white/45">{summaries[s.key]}</span>
              )}
            </div>
            {i === current && <div className="mt-5">{body[s.key]}</div>}
          </li>
        ))}
      </ol>
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen px-[clamp(1rem,3vw,3rem)] py-[clamp(1.5rem,4vw,3rem)]">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-center gap-3">
          <img src="/logo.png" alt="" className="h-10 w-auto" />
          <div>
            <p className="font-display text-2xl font-semibold tracking-[0.06em] text-white">Benefactor</p>
            <p className="mt-1 text-[10px] font-semibold uppercase tracking-[0.32em] text-gold">Einrichtung</p>
          </div>
        </div>
        <h1 className="mt-8 text-4xl">App einrichten</h1>
        <p className="mt-1 mb-8 text-sm text-white/50">
          Einmalig: prüft die Mail-Einstellungen, übernimmt die Daten aus der Tabelle und schickt den ersten
          Anmeldelink.
        </p>
        {children}
      </div>
    </div>
  );
}
