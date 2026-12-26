import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, ApiError, useApi, type DocumentDetail } from '../lib/api.ts';
import { fillPlaceholders, NAME_PLACEHOLDER, needsVersionChoice, textChanged } from '../lib/documents.ts';
import { useSession } from '../lib/session.tsx';
import { Button, buttonClass } from '../ui/Button.tsx';
import { ErrorState, Loading, PageHeader, Switch } from '../ui/display.tsx';
import { TextField } from '../ui/fields.tsx';
import { CheckIcon, ReloadIcon } from '../ui/icons.ts';
import { Markdown } from '../ui/Markdown.tsx';
import { Dialog, useAct } from '../ui/overlays.tsx';
import { input, label, panel } from '../ui/styles.ts';
import { NotFound } from './NotFound.tsx';

/** /dokumente/neu and /dokumente/:id/bearbeiten (management). */
export function DocumentEdit() {
  const { id: param } = useParams();
  const id = param === undefined ? null : Number(param);
  const valid = id === null || (Number.isInteger(id) && id > 0);
  const { data, error, loading } = useApi<DocumentDetail>(valid && id !== null ? `documents/${id}` : null);

  if (!valid) return <NotFound />;
  if (id === null) return <Editor />;
  if (error) return error === 'Dokument nicht gefunden.' ? <NotFound /> : <ErrorState text={error} />;
  if (loading || !data || data.id !== id) return <Loading />;
  // Keyed on the document only: a reload in the background (refresh()) must not reset the form or its base.
  return <Editor key={data.id} doc={data} />;
}

// The textarea without the input's fixed height.
const textarea = `${input.replace('h-10 ', '')} min-h-[24rem] flex-1 resize-y py-2 font-mono leading-relaxed lg:min-h-[32rem]`;

function Editor({ doc }: { doc?: DocumentDetail }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const { act, busy } = useAct();
  const source = doc?.source ?? '';
  const [title, setTitle] = useState(doc?.title ?? '');
  const [body, setBody] = useState(source);
  const [requiresApproval, setRequiresApproval] = useState(doc?.requiresApproval ?? false);
  const [choosing, setChoosing] = useState(false);
  // The state the editing started from: the API refuses the save (409) if someone saved in the meantime.
  const [baseUpdatedAt] = useState(doc?.updatedAt);
  const [conflict, setConflict] = useState('');

  const save = async (newVersion?: boolean) => {
    setChoosing(false);
    const values = { title: title.trim(), body, requiresApproval };
    let target = doc?.id;
    const ok = await act(async () => {
      if (doc) {
        try {
          await api(`documents/${doc.id}`, 'PUT', { ...values, newVersion, baseUpdatedAt });
        } catch (e) {
          if (e instanceof ApiError && e.status === 409) setConflict(e.message);
          throw e;
        }
      } else target = (await api<{ id: number }>('documents', 'POST', values)).id;
    }, 'Gespeichert.');
    if (ok) navigate(`/dokumente/${target}`);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const choice = needsVersionChoice({
      wasRequired: doc?.requiresApproval ?? false,
      requiresApproval,
      bodyChanged: doc !== undefined && textChanged(source, body),
    });
    if (choice) setChoosing(true);
    else void save();
  };

  const switchedOn = requiresApproval && doc !== undefined && !doc.requiresApproval;

  return (
    <>
      <p className="mb-2 text-sm">
        <Link to={doc ? `/dokumente/${doc.id}` : '/dokumente'} className="text-white/50 hover:text-gold">
          ← {doc ? doc.title : 'Dokumente'}
        </Link>
      </p>
      <PageHeader
        title={doc ? 'Dokument bearbeiten' : 'Neues Dokument'}
        subtitle={doc?.requiresApproval ? `Fassung ${doc.version}` : undefined}
      />
      <form onSubmit={submit} className="space-y-6">
        {conflict && (
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex-1">
              <ErrorState text={conflict} />
            </div>
            <Button variant="outline" icon={ReloadIcon} onClick={() => window.location.reload()}>
              Neu laden
            </Button>
          </div>
        )}
        <div className={`${panel} grid gap-4 p-4 md:grid-cols-[1fr_auto] md:items-end`}>
          <TextField label="Titel" required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="pb-2">
            <Switch checked={requiresApproval} onCheckedChange={setRequiresApproval}>
              Zustimmung erforderlich
            </Switch>
          </div>
          {requiresApproval && (
            <p className="text-xs text-white/50 md:col-span-2">
              {switchedOn
                ? 'Nach dem Speichern müssen alle aktiven Mitarbeiter (auch die Leitung) zustimmen, bevor sie die App weiter nutzen.'
                : 'Alle aktiven Mitarbeiter (auch die Leitung) müssen der aktuellen Fassung zustimmen, bevor sie die App nutzen.'}
            </p>
          )}
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="document-body" className={label}>
              Text (Markdown)
            </label>
            <textarea
              id="document-body"
              required
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className={textarea}
              spellCheck
            />
            <p className="text-xs text-white/45">
              <code># Überschrift</code>, <code>- Liste</code>, <code>**fett**</code>, <code>[Link](https://…)</code>.{' '}
              <code>{NAME_PLACEHOLDER}</code> wird durch den Namen des Lesers ersetzt.
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <p className={label}>Vorschau</p>
            <div className={`${panel} min-h-[24rem] flex-1 overflow-y-auto px-5 py-4 lg:min-h-[32rem]`}>
              {body.trim() ? (
                <Markdown>{fillPlaceholders(body, user.name)}</Markdown>
              ) : (
                <p className="text-sm text-white/35">Noch kein Text.</p>
              )}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <Link to={doc ? `/dokumente/${doc.id}` : '/dokumente'} className={buttonClass('ghost')}>
            Abbrechen
          </Link>
          <Button type="submit" icon={CheckIcon} disabled={busy || !title.trim() || !body.trim()}>
            Speichern
          </Button>
        </div>
      </form>

      <Dialog
        open={choosing}
        onOpenChange={setChoosing}
        title="Korrektur oder neue Fassung?"
        footer={
          <>
            <Button variant="ghost" onClick={() => setChoosing(false)}>
              Abbrechen
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void save(false)}>
              Korrektur
            </Button>
            <Button disabled={busy} onClick={() => void save(true)}>
              Neue Fassung
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm text-white/70">
          <p>
            <span className="font-semibold text-white">Korrektur</span>: z. B. ein Tippfehler. Die Fassung bleibt{' '}
            {doc?.version}, bisherige Zustimmungen gelten weiter.
          </p>
          <p>
            <span className="font-semibold text-white">Neue Fassung</span>: Fassung {(doc?.version ?? 0) + 1}. Alle
            müssen erneut zustimmen, bevor sie die App weiter nutzen.
          </p>
        </div>
      </Dialog>
    </>
  );
}
