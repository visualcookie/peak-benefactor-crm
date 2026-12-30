import { Menu } from '@base-ui/react/menu';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import {
  TICKET_PRIORITIES,
  TICKET_PRIORITY_LABEL,
  TICKET_STATUS_LABEL,
  TICKET_STATUSES,
  TICKET_TYPE_LABEL,
  TICKET_TYPES,
  type TicketPriority,
  type TicketStatus,
  type TicketType,
} from '../../../src/domain/rules.ts';
import { api, type TicketComment, type TicketDetail, type TicketSummary } from '../lib/api.ts';
import { dateTime } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { mayEditTicket } from '../lib/support.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, ErrorState, Skeleton, type Tone } from '../ui/display.tsx';
import { Select, TextArea } from '../ui/fields.tsx';
import { Icon, type IconType } from '../ui/Icon.tsx';
import { ChevronDownIcon, CommentIcon, DeleteIcon, DocumentIcon, EditIcon } from '../ui/icons.ts';
import { Dialog, useAct, useConfirm } from '../ui/overlays.tsx';
import { input } from '../ui/styles.ts';
import { AuthorName, MENU_ITEM, PRIORITY_TONE, TYPE_TONE } from './TicketParts.tsx';

const STATUS_OPTIONS = TICKET_STATUSES.map((s) => ({ value: s, label: TICKET_STATUS_LABEL[s] }));
const PRIORITY_OPTIONS = TICKET_PRIORITIES.map((p) => ({ value: p, label: TICKET_PRIORITY_LABEL[p] }));
const STATUS_TONE: Record<TicketStatus, Tone> = {
  new: 'neutral',
  accepted: 'blue',
  in_progress: 'amber',
  done: 'green',
  rejected: 'red',
};
/** Small sans heading (h3 is serif app-wide). */
const SMALL_HEADING = 'font-sans text-[11px] font-semibold uppercase tracking-[0.14em] text-white/45';

/**
 * One ticket, laid out like a Trello card: fields under the title, description and activity on the left, management's
 * controls on the right. The author (while Neu) and management edit title, description and Art in place.
 */
export function TicketView({
  id,
  summary,
  firmName,
  management,
  onClose,
  onReject,
}: {
  id: number | null;
  /** The ticket as the board has it: title and fields show at once, only description and activity load. */
  summary?: TicketSummary;
  firmName: string;
  management: boolean;
  onClose: () => void;
  onReject: (t: TicketSummary) => void;
}) {
  const { data: detail, error } = useQuery(apiQuery<TicketDetail>(id === null ? null : `support/${id}`));
  const t: TicketSummary | undefined = detail ?? summary;
  const [comment, setComment] = useState('');
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const editable = t ? mayEditTicket(t, management) : false;

  const change = (body: Partial<Pick<TicketDetail, 'title' | 'body' | 'type'>>) =>
    t ? act(() => api(`support/${t.id}`, 'PATCH', body)) : Promise.resolve(false);
  const send = async () => {
    if (!t || !comment.trim()) return;
    if (await act(() => api(`support/${t.id}/comments`, 'POST', { body: comment.trim() }))) setComment('');
  };
  const remove = async () => {
    if (!t) return;
    if (
      !(await confirm(`Ticket #${t.id} „${t.title}“ mit allen Kommentaren löschen?`, {
        danger: true,
        confirmLabel: 'Löschen',
      }))
    )
      return;
    if (await act(() => api(`support/${t.id}`, 'DELETE'), 'Ticket gelöscht.')) onClose();
  };
  const status = (next: TicketStatus) => {
    if (!t || next === t.status) return;
    if (next === 'rejected') onReject(t);
    else
      void act(() => api(`support/${t.id}/status`, 'POST', { status: next }), `Status: ${TICKET_STATUS_LABEL[next]}`);
  };

  return (
    <Dialog
      open={id !== null}
      onOpenChange={(o) => !o && onClose()}
      title={
        t ? (
          <InlineTitle id={t.id} title={t.title} editable={editable} onSave={(title) => change({ title })} />
        ) : (
          <Skeleton className="h-7 w-2/3" />
        )
      }
      className={management ? 'w-[min(56rem,calc(100vw-2rem))]' : 'w-[min(44rem,calc(100vw-2rem))]'}
    >
      {error && !t ? (
        <ErrorState text={error.message} />
      ) : !t ? (
        <LoadingCard />
      ) : (
        <div className={`grid gap-8 ${management ? 'md:grid-cols-[minmax(0,1fr)_13rem]' : ''}`}>
          <div className="flex min-w-0 flex-col gap-7">
            <div className="flex flex-wrap gap-x-8 gap-y-3">
              <Field label="Art">
                {editable ? (
                  <TypeMenu type={t.type} onChange={(type) => void change({ type })} />
                ) : (
                  <Badge tone={TYPE_TONE[t.type]}>{TICKET_TYPE_LABEL[t.type]}</Badge>
                )}
              </Field>
              <Field label="Status">
                <Badge tone={STATUS_TONE[t.status]}>{TICKET_STATUS_LABEL[t.status]}</Badge>
              </Field>
              <Field label="Priorität">
                <Badge tone={PRIORITY_TONE[t.priority]}>{TICKET_PRIORITY_LABEL[t.priority]}</Badge>
              </Field>
            </div>

            <Section icon={DocumentIcon} title="Beschreibung">
              {error ? (
                <ErrorState text={error.message} />
              ) : detail ? (
                <InlineBody body={detail.body} editable={editable} onSave={(body) => change({ body })} />
              ) : (
                <TextLines />
              )}
              {detail?.status === 'rejected' && detail.rejectReason && (
                <p className="mt-3 rounded-[4px] border border-red-400/20 bg-red-400/[0.06] px-3 py-2 text-sm text-red-200">
                  Abgelehnt: {detail.rejectReason}
                </p>
              )}
            </Section>

            <Section icon={CommentIcon} title="Aktivität">
              <form
                className="mb-3 flex flex-col gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send();
                }}
              >
                <textarea
                  aria-label="Kommentar schreiben"
                  placeholder="Kommentar schreiben …"
                  maxLength={2000}
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={comment ? 4 : 1}
                  className={`${input} min-h-10 resize-y py-2`}
                />
                {comment.trim() && (
                  <div className="flex justify-end">
                    <Button type="submit" size="sm" disabled={busy}>
                      Senden
                    </Button>
                  </div>
                )}
              </form>
              <div className="flex flex-col gap-2">
                {detail ? (
                  [...detail.thread]
                    .reverse()
                    .map((c) => <ThreadLine key={c.id} line={c} management={management} firmName={firmName} />)
                ) : (
                  <div role="status" aria-label="Lädt …" className="flex flex-col gap-2">
                    <Skeleton className="h-16 w-full" />
                  </div>
                )}
                <p className="flex flex-wrap items-center gap-1.5 px-1 text-xs text-white/45">
                  <AuthorName author={t.author} />
                  <span>· hat das Ticket gemeldet</span>
                  <span className="text-white/30">· {dateTime(t.createdAt)}</span>
                </p>
              </div>
            </Section>
          </div>

          {management && (
            <aside className="flex flex-col gap-6" aria-label="Leitung">
              <div className="flex flex-col gap-3">
                <Select label="Status" value={t.status} onValueChange={status} options={STATUS_OPTIONS} />
                <Select
                  label="Priorität"
                  value={t.priority}
                  onValueChange={(p: TicketPriority) =>
                    void act(() => api(`support/${t.id}/priority`, 'POST', { priority: p }))
                  }
                  options={PRIORITY_OPTIONS}
                />
              </div>
              <div className="flex flex-col gap-2">
                <h3 className={SMALL_HEADING}>Aktionen</h3>
                <Button variant="danger" size="sm" icon={DeleteIcon} onClick={remove} className="w-full justify-start">
                  Löschen
                </Button>
              </div>
            </aside>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** Grey lines where the description will be. */
function TextLines() {
  return (
    <div role="status" aria-label="Lädt …" className="flex flex-col gap-2 py-1">
      <Skeleton className="h-3.5 w-full" />
      <Skeleton className="h-3.5 w-11/12" />
      <Skeleton className="h-3.5 w-3/5" />
    </div>
  );
}

/** The whole card while nothing is known yet (a ticket opened by its link before the board loaded). */
function LoadingCard() {
  return (
    <div role="status" aria-label="Lädt …" className="flex flex-col gap-7">
      <div className="flex gap-8">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex flex-col gap-2">
            <Skeleton className="h-2.5 w-14" />
            <Skeleton className="h-5 w-20 rounded-full" />
          </div>
        ))}
      </div>
      <TextLines />
      <Skeleton className="h-10 w-full" />
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className={SMALL_HEADING}>{label}</span>
      <div className="flex min-h-6 items-center">{children}</div>
    </div>
  );
}

function Section({ icon, title, children }: { icon: IconType; title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-3 flex items-center gap-2.5 font-sans text-sm font-semibold text-white/90">
        <Icon icon={icon} size={17} className="text-white/50" />
        {title}
      </h3>
      <div className="pl-[27px]">{children}</div>
    </section>
  );
}

/** Hover look of everything that turns into a field on click. */
const EDITABLE =
  'group relative -mx-2 cursor-pointer rounded-[4px] px-2 py-1 text-left transition hover:bg-white/[0.05] focus-visible:bg-white/[0.05] focus-visible:outline-none';
function EditMark() {
  return (
    <Icon
      icon={EditIcon}
      size={14}
      className="absolute top-1.5 right-1.5 text-white/40 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100"
    />
  );
}

/** The title; a click turns it into an input (Enter or leaving saves, Escape cancels). */
function InlineTitle({
  id,
  title,
  editable,
  onSave,
}: {
  id: number;
  title: string;
  editable: boolean;
  onSave: (title: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // The dialog title is serif app-wide; a ticket's title reads better in the UI font.
  const shown = (
    <span className="font-sans text-xl font-semibold leading-snug">
      <span className="text-white/40">#{id}</span> {title}
    </span>
  );
  if (!editable) return shown;
  if (draft === null)
    return (
      <button type="button" className={`${EDITABLE} pr-8`} onClick={() => setDraft(title)} title="Titel bearbeiten">
        {shown}
        <EditMark />
      </button>
    );
  const save = async () => {
    const next = draft.trim();
    if (!next || next === title) return setDraft(null);
    if (await onSave(next)) setDraft(null);
  };
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: opened by a click on the title
      autoFocus
      aria-label="Titel"
      maxLength={120}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') void save();
        if (e.key === 'Escape') {
          e.stopPropagation();
          setDraft(null);
        }
      }}
      className={`${input} -mx-2 w-[calc(100%+1rem)] px-2 font-sans text-xl font-semibold`}
    />
  );
}

/** The description; a click opens a text area with Speichern / Abbrechen. */
function InlineBody({
  body,
  editable,
  onSave,
}: {
  body: string;
  editable: boolean;
  onSave: (body: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const text = <p className="whitespace-pre-wrap text-sm leading-relaxed text-white/85">{body}</p>;
  if (!editable) return text;
  if (draft === null)
    return (
      <button
        type="button"
        className={`${EDITABLE} block w-full pr-8`}
        onClick={() => setDraft(body)}
        title="Beschreibung bearbeiten"
      >
        {text}
        <EditMark />
      </button>
    );
  const save = async () => {
    const next = draft.trim();
    if (!next || next === body) return setDraft(null);
    if (await onSave(next)) setDraft(null);
  };
  return (
    // Leaving the field (a click outside, not on its buttons) saves, as on the title.
    <fieldset
      aria-label="Beschreibung bearbeiten"
      className="flex min-w-0 flex-col gap-2"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void save();
      }}
    >
      <TextArea
        label="Beschreibung"
        autoFocus
        maxLength={5000}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            setDraft(null);
          }
        }}
        className="[&_textarea]:h-40"
      />
      <div className="flex gap-2">
        <Button size="sm" onClick={() => void save()} disabled={!draft.trim()}>
          Speichern
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
          Abbrechen
        </Button>
      </div>
    </fieldset>
  );
}

/** The Art as a badge that opens a menu of the other types. */
function TypeMenu({ type, onChange }: { type: TicketType; onChange: (type: TicketType) => void }) {
  return (
    <Menu.Root>
      <Menu.Trigger
        aria-label="Art ändern"
        className="flex items-center gap-1 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
      >
        <Badge tone={TYPE_TONE[type]}>
          {TICKET_TYPE_LABEL[type]}
          <Icon icon={ChevronDownIcon} size={11} />
        </Badge>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner align="start" sideOffset={4} className="z-50 outline-none">
          <Menu.Popup className="min-w-40 rounded-[4px] border border-white/12 bg-panel p-1 shadow-xl shadow-black/50">
            {TICKET_TYPES.filter((x) => x !== type).map((x) => (
              <Menu.Item key={x} className={MENU_ITEM} onClick={() => onChange(x)}>
                {TICKET_TYPE_LABEL[x]}
              </Menu.Item>
            ))}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

function ThreadLine({ line, management, firmName }: { line: TicketComment; management: boolean; firmName: string }) {
  const [editing, setEditing] = useState(false);
  const [body, setBody] = useState(line.body);
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const mayChange = line.kind === 'comment' && (line.mine || management);

  if (line.kind === 'status') {
    return (
      <p className="flex flex-wrap items-center gap-1.5 px-1 text-xs text-white/45">
        <AuthorName author={line.author} />
        <span>· {line.body}</span>
        <span className="text-white/30">· {dateTime(line.createdAt)}</span>
      </p>
    );
  }
  const save = async () => {
    if (!body.trim()) return;
    if (await act(() => api(`support/comments/${line.id}`, 'PATCH', { body: body.trim() }))) setEditing(false);
  };
  const remove = async () => {
    if (await confirm('Kommentar löschen?', { danger: true, confirmLabel: 'Löschen' }))
      await act(() => api(`support/comments/${line.id}`, 'DELETE'), 'Kommentar gelöscht.');
  };
  return (
    <div
      className={`rounded-[4px] border px-3 py-2 ${
        line.author.firm ? 'border-gold/25 bg-gold/[0.05]' : 'border-white/[0.07] bg-white/[0.02]'
      }`}
      title={line.author.firm ? `Antwort von ${firmName}` : undefined}
    >
      <div className="mb-1 flex items-center gap-2 text-xs text-white/45">
        <AuthorName author={line.author} />
        <span>{dateTime(line.createdAt)}</span>
        {line.editedAt && <span className="text-white/30">(bearbeitet)</span>}
        {mayChange && !editing && (
          <span className="ml-auto flex gap-1">
            <Button
              variant="ghost"
              size="sm"
              icon={EditIcon}
              iconOnly
              aria-label="Kommentar bearbeiten"
              onClick={() => setEditing(true)}
            />
            <Button
              variant="ghost"
              size="sm"
              icon={DeleteIcon}
              iconOnly
              aria-label="Kommentar löschen"
              onClick={remove}
            />
          </span>
        )}
      </div>
      {editing ? (
        <div className="flex flex-col gap-2">
          <TextArea label="Kommentar" maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setEditing(false);
                setBody(line.body);
              }}
            >
              Abbrechen
            </Button>
            <Button size="sm" onClick={save} disabled={busy || !body.trim()}>
              Speichern
            </Button>
          </div>
        </div>
      ) : (
        <p className="whitespace-pre-wrap text-sm text-white/85">{line.body}</p>
      )}
    </div>
  );
}
