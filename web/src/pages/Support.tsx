import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { TICKET_PRIORITY_LABEL, TICKET_STATUS_LABEL, TICKET_TYPE_LABEL } from '../../../src/domain/rules.ts';
import { api, type SupportBoard, type TicketSummary } from '../lib/api.ts';
import { date } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { BOARD_COLUMNS, boardColumns } from '../lib/support.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, Empty, ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { AddIcon, CommentIcon, SupportIcon } from '../ui/icons.ts';
import { Dialog, useAct } from '../ui/overlays.tsx';
import { panel } from '../ui/styles.ts';
import { TicketDialog } from './TicketDialog.tsx';
import { AuthorName, PRIORITY_TONE, StatusMenu, TYPE_TONE } from './TicketParts.tsx';
import { TicketView } from './TicketView.tsx';

/** Support: everyone reports bugs, change requests and ideas to the IT firm; management works the board. */
export function Support() {
  const { user } = useSession();
  const management = isManagement(user);
  const navigate = useNavigate();
  const { ticket } = useSearch({ from: '/app/support' });
  const openId = ticket && /^\d+$/.test(ticket) ? Number(ticket) : null;
  const open = (id: number | null) =>
    navigate({ to: '.', search: { ticket: id === null ? undefined : String(id) }, resetScroll: false });
  const { data, error, isLoading } = useQuery(apiQuery<SupportBoard>('support'));
  const [showOld, setShowOld] = useState(false);
  const [showRejected, setShowRejected] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [rejecting, setRejecting] = useState<TicketSummary | null>(null);

  const board = useMemo(() => boardColumns(data?.tickets ?? [], new Date(), showOld), [data, showOld]);

  return (
    <>
      <PageHeader
        title="Support"
        subtitle={
          <>
            Fehler, Änderungswünsche und Ideen für{' '}
            <span className="text-white/80">{data?.firmName ?? 'die IT-Firma'}</span>. Bitte erst schauen, ob es das
            Ticket schon gibt.
          </>
        }
        actions={
          <Button icon={AddIcon} onClick={() => setReporting(true)}>
            Ticket melden
          </Button>
        }
      />

      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : data.tickets.length === 0 ? (
        <Empty text="Noch keine Tickets." icon={SupportIcon} />
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {BOARD_COLUMNS.map((status) => (
              <section key={status} className={`${panel} flex flex-col p-3`} aria-label={TICKET_STATUS_LABEL[status]}>
                <h2 className="mb-3 flex items-center justify-between px-1 font-sans text-xs font-semibold uppercase tracking-[0.14em] text-white/50">
                  {TICKET_STATUS_LABEL[status]}
                  <span className="tabular-nums text-white/35">{board.columns[status].length}</span>
                </h2>
                <div className="flex flex-col gap-2">
                  {board.columns[status].map((t) => (
                    <TicketCard
                      key={t.id}
                      ticket={t}
                      management={management}
                      onOpen={() => open(t.id)}
                      onReject={() => setRejecting(t)}
                    />
                  ))}
                  {board.columns[status].length === 0 && (
                    <p className="px-1 py-4 text-center text-xs text-white/30">Leer</p>
                  )}
                </div>
                {status === 'done' && (board.hiddenDone > 0 || showOld) && (
                  <Button variant="ghost" size="sm" className="mt-3" onClick={() => setShowOld(!showOld)}>
                    {showOld ? 'Ältere ausblenden' : `Ältere anzeigen (${board.hiddenDone})`}
                  </Button>
                )}
              </section>
            ))}
          </div>

          {board.columns.rejected.length > 0 && (
            <section className="mt-6">
              <Button variant="ghost" size="sm" onClick={() => setShowRejected(!showRejected)}>
                {showRejected ? 'Abgelehnt ausblenden' : `Abgelehnt (${board.columns.rejected.length})`}
              </Button>
              {showRejected && (
                <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-4">
                  {board.columns.rejected.map((t) => (
                    <TicketCard
                      key={t.id}
                      ticket={t}
                      management={management}
                      onOpen={() => open(t.id)}
                      onReject={() => setRejecting(t)}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}

      <TicketDialog open={reporting} onOpenChange={setReporting} onCreated={(id) => open(id)} />
      <TicketView
        key={openId ?? 0}
        id={openId}
        summary={data?.tickets.find((t) => t.id === openId)}
        firmName={data?.firmName ?? ''}
        management={management}
        onClose={() => open(null)}
        onReject={setRejecting}
      />
      <RejectDialog ticket={rejecting} onClose={() => setRejecting(null)} />
    </>
  );
}

function TicketCard({
  ticket: t,
  management,
  onOpen,
  onReject,
}: {
  ticket: TicketSummary;
  management: boolean;
  onOpen: () => void;
  onReject: () => void;
}) {
  return (
    <article className="group relative rounded-[4px] border border-white/10 bg-white/[0.03] transition hover:border-white/20 hover:bg-white/[0.05]">
      <button
        type="button"
        onClick={onOpen}
        className="block w-full p-3 pr-9 text-left outline-none focus-visible:ring-2 focus-visible:ring-gold/70"
      >
        <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
          <span className="text-xs tabular-nums text-white/40">#{t.id}</span>
          <Badge tone={TYPE_TONE[t.type]}>{TICKET_TYPE_LABEL[t.type]}</Badge>
          {t.priority !== 'normal' && (
            <Badge tone={PRIORITY_TONE[t.priority]}>{TICKET_PRIORITY_LABEL[t.priority]}</Badge>
          )}
        </div>
        <p className="text-sm font-medium text-white/90">{t.title}</p>
        <div className="mt-2 flex items-center gap-3 text-xs text-white/45">
          <AuthorName author={t.author} />
          <span>{date(t.createdAt)}</span>
          <span className="ml-auto flex items-center gap-1" title="Kommentare">
            <Icon icon={CommentIcon} size={13} /> {t.comments}
          </span>
        </div>
      </button>
      {management && (
        <div className="absolute top-2 right-2">
          <StatusMenu ticket={t} onReject={onReject} />
        </div>
      )}
    </article>
  );
}

/** Management rejects a ticket with a Grund everyone sees. */
function RejectDialog({ ticket, onClose }: { ticket: TicketSummary | null; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const { act, busy } = useAct();
  const close = () => {
    setReason('');
    onClose();
  };
  const save = async () => {
    if (!ticket || !reason.trim()) return;
    const ok = await act(
      () => api(`support/${ticket.id}/status`, 'POST', { status: 'rejected', reason: reason.trim() }),
      'Ticket abgelehnt.',
    );
    if (ok) close();
  };
  return (
    <Dialog
      open={ticket !== null}
      onOpenChange={(o) => !o && close()}
      title={ticket ? `#${ticket.id} ablehnen` : 'Ablehnen'}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Abbrechen
          </Button>
          <Button variant="danger" onClick={save} disabled={busy || !reason.trim()}>
            Ablehnen
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <TextField
          label="Grund"
          required
          maxLength={200}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          autoComplete="off"
          hint="Der Grund steht für alle sichtbar im Ticket."
        />
      </form>
    </Dialog>
  );
}
