import { Link } from '@tanstack/react-router';
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  fileSize,
  fileState,
  filesReady,
  type ImportReport,
  type InstallFile,
  type InstallManager,
  mismatchText,
} from '../lib/install.ts';
import { installApi, uploadCsv } from '../lib/installApi.ts';
import { Button, buttonClass } from '../ui/Button.tsx';
import { Badge, ErrorState, Loading } from '../ui/display.tsx';
import { Select, TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import {
  BackIcon,
  CheckIcon,
  ForwardIcon,
  ImageUploadIcon,
  LoginIcon,
  ReloadIcon,
  SendLinkIcon,
  SuccessIcon,
} from '../ui/icons.ts';
import { toast, useConfirm } from '../ui/overlays.tsx';

/** What every step gets from the page: the code, and the shared error handling. */
export interface StepContext {
  code: string;
  /**
   * Handles a failed request: a wrong code goes back to step 1, a 404 (set up meanwhile, e.g. in another tab) to
   * /anmelden; both return ''. Otherwise the message to show in the step.
   */
  fail: (e: unknown) => string;
}

/** Runs one request at a time: `busy` disables the buttons, so a double click cannot send it twice. */
function useBusy() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (action: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return { busy, run };
}

const hint = 'text-sm text-white/60';
const mono = 'rounded-[3px] bg-white/[0.06] px-1.5 py-px font-mono text-[12px] text-white/80';

// ---------- 1. Einrichtungscode ----------

/** onSubmit checks the code (and where to go on); its errors go through fail, like the other steps'. */
export function CodeStep({
  initialError,
  fail,
  onSubmit,
}: {
  initialError: string;
  fail: StepContext['fail'];
  onSubmit: (code: string) => Promise<void>;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState(initialError);
  const { busy, run } = useBusy();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      setError('');
      try {
        await onSubmit(value.trim());
      } catch (err) {
        // A wrong code remounts this step with the message (fail returns ''); a 404 goes to /anmelden.
        const text = fail(err);
        if (text) setError(text);
      }
    });
  };

  return (
    <form className="space-y-4" onSubmit={submit}>
      {error && <ErrorState text={error} />}
      <TextField
        label="Einrichtungscode"
        required
        autoFocus
        autoComplete="off"
        spellCheck={false}
        placeholder="XXXX-XXXX-XXXX-XXXX"
        className="max-w-sm"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        hint="Der Code steht im Log der App (Dokploy → Logs: „Einrichtungscode: …“)."
      />
      <Button type="submit" icon={ForwardIcon} disabled={busy || !value.trim()}>
        Weiter
      </Button>
    </form>
  );
}

// ---------- 2. Testmail ----------

export function MailStep({ ctx, onDone }: { ctx: StepContext; onDone: (summary: string) => void }) {
  const [to, setTo] = useState('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const { busy, run } = useBusy();

  const send = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      setResult(null);
      try {
        await installApi('test-mail', ctx.code, 'POST', { to });
        setResult({ ok: true, text: `Testmail an ${to} gesendet. Bitte prüfen, ob sie angekommen ist.` });
      } catch (err) {
        const text = ctx.fail(err);
        if (text) setResult({ ok: false, text });
      }
    });
  };

  return (
    <div className="space-y-4">
      <p className={hint}>
        Prüft die Mail-Einstellungen, bevor der erste Anmeldelink von ihnen abhängt. Ob die Mail ankommt, siehst nur du
        im Postfach.
      </p>
      <form className="flex flex-wrap items-end gap-3" onSubmit={send}>
        <TextField
          label="E-Mail"
          type="email"
          required
          autoComplete="email"
          className="w-full max-w-sm"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <Button type="submit" variant="outline" icon={SendLinkIcon} disabled={busy}>
          Testmail senden
        </Button>
      </form>
      {result &&
        (result.ok ? (
          <p className="flex items-center gap-2 text-sm text-emerald-300">
            <Icon icon={SuccessIcon} size={18} />
            {result.text}
          </p>
        ) : (
          <ErrorState text={result.text} />
        ))}
      <Button
        icon={ForwardIcon}
        disabled={busy}
        onClick={() => onDone(result?.ok ? 'Testmail gesendet' : 'Ohne erfolgreiche Testmail')}
      >
        Weiter
      </Button>
    </div>
  );
}

// ---------- 3. Dateien ----------

/** A button that opens the file picker. */
function FileButton({
  label,
  multiple,
  disabled,
  onFiles,
}: {
  label: string;
  multiple?: boolean;
  disabled: boolean;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        icon={ImageUploadIcon}
        disabled={disabled}
        onClick={() => input.current?.click()}
      >
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        multiple={multiple}
        className="hidden"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
    </>
  );
}

export function FilesStep({ ctx, onDone }: { ctx: StepContext; onDone: (summary: string) => void }) {
  const [files, setFiles] = useState<InstallFile[] | null>(null);
  const [error, setError] = useState('');
  const { busy, run } = useBusy();
  const { code, fail } = ctx;

  const load = useCallback(async () => {
    try {
      setFiles(await installApi<InstallFile[]>('files', code));
    } catch (err) {
      const text = fail(err);
      if (text) setError(text);
    }
  }, [code, fail]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Uploads one after another; the target is the row's file, or (multiple at once) the one with the same name. */
  const upload = (picked: File[], target?: string) =>
    run(async () => {
      setError('');
      const problems: string[] = [];
      for (const file of picked) {
        const name = target ?? file.name;
        if (!files?.some((f) => f.name === name)) {
          problems.push(`${file.name}: keine der erwarteten Dateien.`);
          continue;
        }
        try {
          await uploadCsv(name, file, code);
        } catch (err) {
          const text = fail(err);
          if (!text) return;
          problems.push(`${file.name}: ${text}`);
        }
      }
      if (problems.length) setError(problems.join(' '));
      await load();
    });

  if (!files) return error ? <ErrorState text={error} /> : <Loading />;
  const uploaded = files.filter((f) => f.present).length;

  return (
    <div className="space-y-4">
      <p className={hint}>
        Die CSV-Dateien schreibt{' '}
        <code className={mono}>python -I scripts/export-sheet.py &lt;xlsx&gt; &lt;Ordner&gt;</code> aus der Tabelle
        (UTF-8, mit den Namen unten). Eine Datei erneut hochladen ersetzt sie.
      </p>
      {error && <ErrorState text={error} />}
      <ul className="divide-y divide-white/[0.06] rounded-[4px] border border-white/10">
        {files.map((f) => (
          <li key={f.name} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm text-white/90">{f.label}</p>
              <p className="truncate font-mono text-xs text-white/45">{f.name}</p>
            </div>
            <Badge tone={f.present ? 'green' : f.optional ? 'neutral' : 'amber'}>
              {fileState(f)}
              {f.present ? ` · ${fileSize(f.size)}` : ''}
            </Badge>
            <FileButton
              label={f.present ? 'Ersetzen' : 'Hochladen'}
              disabled={busy}
              onFiles={(picked) => void upload(picked.slice(0, 1), f.name)}
            />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <FileButton
          label="Mehrere auf einmal wählen"
          multiple
          disabled={busy}
          onFiles={(picked) => void upload(picked)}
        />
        {busy && <span className="text-sm text-white/50">Wird hochgeladen …</span>}
      </div>
      <Button
        icon={ForwardIcon}
        disabled={busy || !filesReady(files)}
        onClick={() => onDone(`${uploaded} von ${files.length} Dateien hochgeladen`)}
      >
        Weiter
      </Button>
    </div>
  );
}

// ---------- 4. Probelauf ----------

function Report({ report }: { report: ImportReport }) {
  return (
    <div className="space-y-3">
      <p className="text-sm">
        <Badge tone={report.mismatches ? 'amber' : 'green'}>{mismatchText(report.mismatches)}</Badge>
        <span className="ml-2 text-white/50">zur Tabelle</span>
      </p>
      <pre className="max-h-96 overflow-auto rounded-[4px] border border-white/10 bg-black/30 p-3 font-mono text-xs leading-relaxed text-white/80">
        {report.lines.join('\n')}
      </pre>
      {report.images && (
        <>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-white/50">Bilder</p>
          <pre className="max-h-64 overflow-auto rounded-[4px] border border-white/10 bg-black/30 p-3 font-mono text-xs leading-relaxed text-white/80">
            {report.images.join('\n')}
          </pre>
        </>
      )}
    </div>
  );
}

export function TrialStep({
  ctx,
  onDone,
  onBack,
}: {
  ctx: StepContext;
  onDone: (summary: string) => void;
  onBack: () => void;
}) {
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState('');
  const { busy, run } = useBusy();

  const start = () =>
    run(async () => {
      setError('');
      setReport(null);
      try {
        setReport(await installApi<ImportReport>('trial', ctx.code, 'POST'));
      } catch (err) {
        const text = ctx.fail(err);
        if (text) setError(text);
      }
    });

  return (
    <div className="space-y-4">
      <p className={hint}>
        Importiert die Dateien in eine Wegwerf-Datenbank und vergleicht das Ergebnis mit der Tabelle. Nichts wird
        gespeichert.
      </p>
      {error && <ErrorState text={error} />}
      {busy && <Loading text="Probelauf läuft …" />}
      {report && <Report report={report} />}
      <div className="flex flex-wrap gap-3">
        <Button variant="ghost" icon={BackIcon} disabled={busy} onClick={onBack}>
          Dateien ändern
        </Button>
        <Button variant={report ? 'outline' : 'primary'} icon={ReloadIcon} disabled={busy} onClick={() => void start()}>
          {report ? 'Erneut starten' : 'Probelauf starten'}
        </Button>
        {report && (
          <Button icon={ForwardIcon} disabled={busy} onClick={() => onDone(mismatchText(report.mismatches))}>
            Weiter
          </Button>
        )}
      </div>
    </div>
  );
}

// ---------- 5. Import ----------

export function ImportStep({
  ctx,
  onDone,
  onBack,
}: {
  ctx: StepContext;
  onDone: (summary: string) => void;
  onBack: () => void;
}) {
  const confirm = useConfirm();
  const [imagesUrl, setImagesUrl] = useState('');
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState('');
  const { busy, run } = useBusy();

  const start = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const ok = await confirm('Die Daten jetzt in die App importieren? Der Import läuft nur einmal.', {
        confirmLabel: 'Importieren',
      });
      if (!ok) return;
      setError('');
      try {
        const url = imagesUrl.trim();
        setReport(await installApi<ImportReport>('import', ctx.code, 'POST', url ? { imagesUrl: url } : {}));
        toast.success('Importiert.');
      } catch (err) {
        const text = ctx.fail(err);
        if (text) setError(text);
      }
    });
  };

  if (report)
    return (
      <div className="space-y-4">
        <p className="flex items-center gap-2 text-sm text-emerald-300">
          <Icon icon={SuccessIcon} size={18} />
          Die Daten sind importiert.
        </p>
        <Report report={report} />
        <Button icon={ForwardIcon} onClick={() => onDone(`Importiert · ${mismatchText(report.mismatches)}`)}>
          Weiter
        </Button>
      </div>
    );

  return (
    <form className="space-y-4" onSubmit={start}>
      <p className={hint}>
        Jetzt werden die Dateien in die App importiert, in einem Schritt: schlägt etwas fehl, bleibt die Datenbank leer
        und du kannst es erneut versuchen. Danach werden die hochgeladenen Dateien gelöscht.
      </p>
      {error && <ErrorState text={error} />}
      <TextField
        label="Grafik-App (optional)"
        type="url"
        placeholder="https://…"
        className="max-w-xl"
        value={imagesUrl}
        onChange={(e) => setImagesUrl(e.target.value)}
        hint="Adresse der Grafik-App, aus der die Fahrzeugbilder übernommen werden. Leer lassen: ohne Bilder."
      />
      {busy && <Loading text="Import läuft …" />}
      <div className="flex flex-wrap gap-3">
        <Button variant="ghost" icon={BackIcon} disabled={busy} onClick={onBack}>
          Zum Probelauf
        </Button>
        <Button type="submit" icon={CheckIcon} disabled={busy}>
          Importieren
        </Button>
      </div>
    </form>
  );
}

// ---------- 6. Erste Anmeldung ----------

export function FinishStep({ ctx, onDone }: { ctx: StepContext; onDone: (email: string) => void }) {
  const [managers, setManagers] = useState<InstallManager[] | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const { busy, run } = useBusy();
  const { code, fail } = ctx;

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt only triggers a new load
  useEffect(() => {
    let current = true;
    setError('');
    setManagers(null);
    installApi<InstallManager[]>('managers', code).then(
      (list) => {
        if (!current) return;
        setManagers(list);
        if (list.length === 1) setUserId(String(list[0].id));
      },
      (err: unknown) => {
        const text = current ? fail(err) : '';
        if (text) setError(text);
      },
    );
    return () => {
      current = false;
    };
  }, [code, fail, attempt]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!userId) return;
    void run(async () => {
      setError('');
      try {
        await installApi('finish', code, 'POST', { userId: Number(userId), email: email.trim() });
        onDone(email.trim());
      } catch (err) {
        const text = fail(err);
        if (text) setError(text);
      }
    });
  };

  if (!managers?.length) {
    if (!managers && !error) return <Loading />;
    return (
      <div className="space-y-4">
        {/* Only reached after the import, which refuses Stammdaten without an active Leitung: no way back to it. */}
        <ErrorState text={error || 'Keine aktive Leitung gefunden. Bitte erneut laden.'} />
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" icon={ReloadIcon} onClick={() => setAttempt((n) => n + 1)}>
            Erneut laden
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form className="space-y-4" onSubmit={submit}>
      <p className={hint}>
        Die importierten Konten haben nur Platzhalter-Adressen (…@benefactor.test). Wähle, wer sich zuerst anmeldet, und
        trage die echte E-Mail-Adresse ein: an sie geht der Anmeldelink, und mit ihr meldet sich das Mitglied künftig
        an. Die Adressen der anderen ändert die Leitung danach im Team.
      </p>
      {error && <ErrorState text={error} />}
      <div className="grid max-w-xl gap-4 sm:grid-cols-2">
        <Select
          label="Mitglied der Leitung"
          value={userId}
          onValueChange={setUserId}
          options={managers.map((m) => ({ value: String(m.id), label: m.name }))}
        />
        <TextField
          label="Echte E-Mail-Adresse"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <Button type="submit" icon={SendLinkIcon} disabled={busy || !userId}>
        Anmeldelink senden
      </Button>
    </form>
  );
}

// ---------- 7. Fertig ----------

export function DoneStep() {
  return (
    <div className="space-y-4">
      <p className="text-sm text-white/75">
        Der Link ist unterwegs. Er funktioniert nur in diesem Browser; sonst unter /anmelden einen neuen anfordern.
      </p>
      <Link to="/anmelden" className={buttonClass('primary')}>
        <Icon icon={LoginIcon} size={16} />
        Zur Anmeldung
      </Link>
    </div>
  );
}
