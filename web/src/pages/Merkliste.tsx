import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { berlinDay, wishOpen } from '../../../src/domain/rules.ts';
import { api, useApi, type Wish, type WishList } from '../lib/api.ts';
import { money } from '../lib/format.ts';
import { useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { Checkbox, Empty, ErrorState, Loading, PageHeader, Segmented } from '../ui/display.tsx';
import { TextField } from '../ui/fields.tsx';
import { Dialog, useAct } from '../ui/overlays.tsx';
import { panel, row, table, td, th } from '../ui/styles.ts';
import { WishDialog } from './WishDialog.tsx';
import { addDays, dayText, dueText, waitingText, WishCars, WishStatusBadge } from './WishParts.tsx';

type Filter = 'open' | 'all';

/** "Kontaktiert": the next callback, three days on by default; empty keeps no date. */
function ContactedDialog({ wish, onClose }: { wish: Wish; onClose: () => void }) {
  const { act, busy } = useAct();
  const [day, setDay] = useState(addDays(berlinDay(), 3));
  const save = async () => {
    const ok = await act(() => api(`merkliste/${wish.id}`, 'PATCH', { status: 'contacted', callbackOn: day || null }),
      `${wish.customerName}: kontaktiert.`);
    if (ok) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${wish.customerName} kontaktiert`}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="flex flex-col gap-4" noValidate>
        <TextField label="Nächster Rückruf" type="date" value={day} onChange={(e) => setDay(e.target.value)} autoFocus
          hint="Ohne Datum bleibt der Eintrag unter „Jetzt anrufen“, solange ein Wunschauto da ist." />
        <div className="mt-2 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Abbrechen</Button>
          <Button type="submit" disabled={busy}>Speichern</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** One due entry: who to call and why, with the two quick answers. */
function DueCard({ wish, onContacted, onOpen }: { wish: Wish; onContacted: () => void; onOpen: () => void }) {
  const { act, busy } = useAct();
  const cancel = () => act(() => api(`merkliste/${wish.id}`, 'PATCH', { status: 'cancelled' }), `${wish.customerName}: abgesagt.`);
  return (
    <li className={`${panel} flex flex-col gap-3 px-4 py-3`}>
      <div className="min-w-0">
        <button type="button" onClick={onOpen} className="truncate text-left font-semibold text-white hover:text-gold">
          {wish.customerName}
        </button>
        <p className="text-sm text-white/60">{wish.phone || 'Keine Telefonnummer'}</p>
      </div>
      <p className="text-sm text-gold">{dueText(wish)}</p>
      <div className="mt-auto flex flex-wrap items-center gap-2">
        <span className="mr-auto text-xs text-white/45">{wish.sellerName ?? '—'}</span>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void cancel()}>Abgesagt</Button>
        <Button size="sm" disabled={busy} onClick={onContacted}>Kontaktiert</Button>
      </div>
    </li>
  );
}

/** The client wish list: who to call now, every entry, and the most wanted cars. */
export function Merkliste() {
  const { user } = useSession();
  const { data, error, loading } = useApi<WishList>('merkliste');
  const [filter, setFilter] = useState<Filter>('open');
  const [mine, setMine] = useState(false);
  /** The entry in the dialog; 'new' creates one. */
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [contacting, setContacting] = useState<number | null>(null);

  const entries = data?.entries ?? [];
  const shown = useMemo(() => entries
    .filter((w) => filter === 'all' || wishOpen(w.status))
    .filter((w) => !mine || w.sellerId === user.id), [entries, filter, mine, user.id]);
  const due = shown.filter((w) => w.due !== null);
  const editingWish = typeof editing === 'number' ? entries.find((w) => w.id === editing) : undefined;
  const contactingWish = entries.find((w) => w.id === contacting);
  const today = berlinDay();

  return (
    <>
      <PageHeader title="Merkliste"
        subtitle={data ? `${entries.filter((w) => wishOpen(w.status)).length} offen, ${entries.filter((w) => w.due).length} jetzt anrufen` : undefined}
        actions={<Button onClick={() => setEditing('new')}>Neuer Eintrag</Button>} />

      <div className="mb-6 flex flex-wrap items-center gap-4">
        <Segmented label="Status" value={filter} onValueChange={setFilter}
          options={[{ value: 'open', label: 'Offen' }, { value: 'all', label: 'Alle' }]} />
        <Checkbox checked={mine} onCheckedChange={setMine}>Nur meine</Checkbox>
      </div>

      {error ? <ErrorState text={error} />
        : loading || !data ? <Loading />
        : (
          <div className="grid gap-8 xl:grid-cols-[1fr_16rem]">
            <div className="min-w-0 space-y-8">
              {due.length > 0 && (
                <section>
                  <h2 className="mb-3 font-display text-2xl">Jetzt anrufen</h2>
                  <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                    {due.map((w) => (
                      <DueCard key={w.id} wish={w} onContacted={() => setContacting(w.id)} onOpen={() => setEditing(w.id)} />
                    ))}
                  </ul>
                </section>
              )}

              <section>
                {due.length > 0 && <h2 className="mb-3 font-display text-2xl">Alle Einträge</h2>}
                {shown.length === 0 ? (
                  <Empty text={entries.length ? 'Keine Treffer.' : 'Noch keine Einträge.'}>
                    {!entries.length && <Button onClick={() => setEditing('new')}>Neuer Eintrag</Button>}
                  </Empty>
                ) : (
                  <div className={`${panel} overflow-x-auto`}>
                    <table className={table}>
                      <thead>
                        <tr>
                          <th className={th}>Kunde</th>
                          <th className={`${th} hidden sm:table-cell`}>Telefon</th>
                          <th className={th}>Wunschautos</th>
                          <th className={`${th} hidden text-right lg:table-cell`}>Budget</th>
                          <th className={`${th} hidden md:table-cell`}>Verkäufer</th>
                          <th className={th}>Status</th>
                          <th className={`${th} hidden md:table-cell`}>Rückruf am</th>
                          <th className={`${th} hidden 2xl:table-cell`}>Notiz</th>
                          <th className={`${th} hidden whitespace-nowrap lg:table-cell`}>Wartet seit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((w) => (
                          <tr key={w.id} className={`${row} cursor-pointer`} onClick={() => setEditing(w.id)}>
                            <td className={`${td} min-w-[8rem]`}>
                              <button type="button" onClick={(e) => { e.stopPropagation(); setEditing(w.id); }}
                                className="text-left font-medium text-white hover:text-gold focus-visible:text-gold">{w.customerName}</button>
                            </td>
                            <td className={`${td} hidden whitespace-nowrap text-white/70 sm:table-cell`}>{w.phone || '—'}</td>
                            <td className={td}><WishCars wish={w} /></td>
                            <td className={`${td} hidden whitespace-nowrap text-right tabular-nums lg:table-cell`}>{w.budget === null ? '—' : money(w.budget)}</td>
                            <td className={`${td} hidden text-white/70 md:table-cell`}>{w.sellerName ?? '—'}</td>
                            <td className={td}><WishStatusBadge status={w.status} /></td>
                            <td className={`${td} hidden whitespace-nowrap tabular-nums md:table-cell ${
                              w.due === 'callback' ? 'text-gold' : 'text-white/70'}`}>
                              {w.callbackOn ? dayText(w.callbackOn) : '—'}
                            </td>
                            <td className={`${td} hidden max-w-[16rem] truncate text-white/60 2xl:table-cell`} title={w.note || undefined}>{w.note || '—'}</td>
                            <td className={`${td} hidden whitespace-nowrap text-white/60 lg:table-cell`}>{waitingText(w.createdAt, today)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </div>

            <aside>
              <h2 className="mb-3 font-display text-2xl">Meistgesucht</h2>
              {data.mostWanted.length === 0 ? <Empty text="Noch keine offenen Wünsche." /> : (
                <ol className={`${panel} divide-y divide-white/[0.06]`}>
                  {data.mostWanted.slice(0, 10).map((m) => (
                    <li key={m.carId} className="px-4 py-2 text-sm text-white/85">
                      {m.name} <span className="text-white/35">·</span> <span className="tabular-nums text-gold">{m.count}</span>
                    </li>
                  ))}
                </ol>
              )}
              <p className="mt-2 text-xs text-white/40">Offene Einträge je Fahrzeug. <Link to="/boerse" className="hover:text-gold">Zur Börse</Link></p>
            </aside>
          </div>
        )}

      {editing === 'new' && <WishDialog onClose={() => setEditing(null)} />}
      {editingWish && <WishDialog key={editingWish.id} wish={editingWish} onClose={() => setEditing(null)} />}
      {contactingWish && <ContactedDialog key={contactingWish.id} wish={contactingWish} onClose={() => setContacting(null)} />}
    </>
  );
}
