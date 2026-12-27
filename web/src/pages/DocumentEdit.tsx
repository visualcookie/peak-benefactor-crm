import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { type FormEvent, useRef, useState } from 'react';
import { ApiError, api, type DocumentDetail } from '../lib/api.ts';
import { fillPlaceholders, NAME_PLACEHOLDER, needsVersionChoice, textChanged } from '../lib/documents.ts';
import { apiQuery } from '../lib/query.ts';
import { useSession } from '../lib/session.ts';
import { Button, buttonClass } from '../ui/Button.tsx';
import { ErrorState, Loading, PageHeader, Switch } from '../ui/display.tsx';
import { TextField } from '../ui/fields.tsx';
import { CheckIcon, DocumentIcon, EditIcon, ReloadIcon } from '../ui/icons.ts';
import { Markdown } from '../ui/Markdown.tsx';
import { MarkdownEditor, type MarkdownEditorHandle } from '../ui/MarkdownEditor.tsx';
import { Dialog, useAct } from '../ui/overlays.tsx';
import { label, panel } from '../ui/styles.ts';
import { NotFound } from './NotFound.tsx';

/** /dokumente/neu and /dokumente/:id/bearbeiten (management). */
export function DocumentEdit() {
  const { id: param } = useParams({ strict: false });
  const id = param === undefined ? null : Number(param);
  const valid = id === null || (Number.isInteger(id) && id > 0);
  const { data, error, isLoading } = useQuery(
    apiQuery<DocumentDetail>(valid && id !== null ? `documents/${id}` : null),
  );

  if (!valid) return <NotFound />;
  if (id === null) return <Editor />;
  if (error)
    return error instanceof ApiError && error.status === 404 ? <NotFound /> : <ErrorState text={error.message} />;
  if (isLoading || !data) return <Loading />;
  // Keyed on the document only: a reload in the background (refresh()) must not reset the form or its base.
  return <Editor key={data.id} doc={data} />;
}

const EMPTY_BODY = 'Bitte einen Text schreiben.';

function Editor({ doc }: { doc?: DocumentDetail }) {
  const { user } = useSession();
  const navigate = useNavigate();
  const { act, busy } = useAct();
  const source = doc?.source ?? '';
  const [title, setTitle] = useState(doc?.title ?? '');
  // The editor's text as it last reported it (for the Speichern button and the preview); saving reads the editor.
  const [body, setBody] = useState(source);
  const editor = useRef<MarkdownEditorHandle>(null);
  const [preview, setPreview] = useState(false);
  // The editor has no `required` like the textarea had: an empty text is refused with this message.
  const [bodyError, setBodyError] = useState('');
  // The editor did not start: saving would drop the edits, so it is refused.
  const [editorFailed, setEditorFailed] = useState(false);
  const [requiresApproval, setRequiresApproval] = useState(doc?.requiresApproval ?? false);
  const [choosing, setChoosing] = useState(false);
  // The state the editing started from: the API refuses the save (409) if someone saved in the meantime.
  const [baseUpdatedAt] = useState(doc?.updatedAt);
  const [conflict, setConflict] = useState('');

  // Unedited, the editor gives back the loaded text exactly (preserveSource): the API then sees no change.
  const currentBody = () => editor.current?.getMarkdown() ?? body;

  const save = async (newVersion?: boolean) => {
    setChoosing(false);
    const values = { title: title.trim(), body: currentBody(), requiresApproval };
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
    if (ok) navigate({ to: '/dokumente/$id', params: { id: String(target) } });
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (busy || editorFailed) return;
    const text = currentBody();
    setBody(text);
    if (!text.trim()) {
      setBodyError(EMPTY_BODY);
      editor.current?.focus();
      return;
    }
    const choice = needsVersionChoice({
      wasRequired: doc?.requiresApproval ?? false,
      requiresApproval,
      bodyChanged: doc !== undefined && textChanged(source, text),
    });
    if (choice) setChoosing(true);
    else void save();
  };

  const back = doc
    ? ({ to: '/dokumente/$id', params: { id: String(doc.id) } } as const)
    : ({ to: '/dokumente' } as const);
  const switchedOn = requiresApproval && doc !== undefined && !doc.requiresApproval;

  return (
    <>
      <p className="mb-2 text-sm">
        <Link {...back} className="text-white/50 hover:text-gold">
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

        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-end justify-between gap-2">
            {/* A label without a control (the editor is no form field): a click puts the focus into the text. */}
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the editor is named by aria-labelledby */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: a label is not focusable; keyboard users Tab into the editor */}
            <label id="document-body-label" className={label} onClick={() => editor.current?.focus()}>
              Text
            </label>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                icon={preview ? EditIcon : DocumentIcon}
                aria-pressed={preview}
                onClick={() => {
                  setBody(currentBody());
                  setPreview((p) => !p);
                }}
              >
                {preview ? 'Bearbeiten' : 'Vorschau'}
              </Button>
            </div>
          </div>
          {/* Hidden, not unmounted, during the preview: the editor keeps its text, cursor and undo history.
              The editor holds its height while it starts (markdownEditor.css), so nothing jumps. */}
          <div hidden={preview}>
            <MarkdownEditor
              ref={editor}
              initial={source}
              labelledBy="document-body-label"
              onChange={(text) => {
                setBody(text);
                if (text.trim()) setBodyError('');
              }}
              onFailed={() => setEditorFailed(true)}
            />
          </div>
          {preview && (
            <div className={`${panel} min-h-[24rem] px-5 py-4 lg:min-h-[32rem]`}>
              {body.trim() ? (
                <Markdown>{fillPlaceholders(body, user.name)}</Markdown>
              ) : (
                <p className="text-sm text-white/35">Noch kein Text.</p>
              )}
            </div>
          )}
          {editorFailed && <ErrorState text="Der Editor konnte nicht starten. Bitte die Seite neu laden." />}
          {bodyError && (
            <p role="alert" className="text-xs text-red-300">
              {bodyError}
            </p>
          )}
          <p className="text-xs text-white/45">
            Formatieren über die Leiste oben, beim Markieren von Text oder mit „/“ in einer leeren Zeile.{' '}
            <code>{NAME_PLACEHOLDER}</code> wird durch den Namen des Lesers ersetzt (in der Vorschau durch deinen).
          </p>
        </div>

        <div className="flex justify-end gap-2">
          <Link {...back} className={buttonClass('ghost')}>
            Abbrechen
          </Link>
          <Button type="submit" icon={CheckIcon} disabled={busy || editorFailed || !title.trim()}>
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
