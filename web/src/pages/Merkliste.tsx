import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { memo, useMemo, useState } from 'react';
import { berlinDay } from '../../../src/domain/rules.ts';
import { type Wish, type WishCar, type WishList } from '../lib/api.ts';
import { apiQuery } from '../lib/query.ts';
import { useSession } from '../lib/session.ts';
import { carDueText, dueCount, wishMatches } from '../lib/wishes.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox, Empty, ErrorState, Loading, PageHeader, Segmented } from '../ui/display.tsx';
import { SearchInput } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { AddIcon, PhoneIcon, WishIcon } from '../ui/icons.ts';
import { panel, row, table, td, th } from '../ui/styles.ts';
import { ContactDialog } from './ContactDialog.tsx';
import { WishDialog } from './WishDialog.tsx';
import { CarActions, LastContact, WishCarRows, waitingText } from './WishParts.tsx';

type Filter = 'open' | 'all';

/** One due car: who to call about which car and why, with the quick answers. */
function DueCard({
  wish,
  car,
  onContact,
  onOpen,
}: {
  wish: Wish;
  car: WishCar;
  onContact: () => void;
  onOpen: () => void;
}) {
  return (
    <li className={`${panel} flex flex-col gap-3 px-4 py-3`}>
      <div className="min-w-0">
        <button type="button" onClick={onOpen} className="truncate text-left font-semibold text-white hover:text-gold">
          {wish.customerName}
        </button>
        <p className="flex items-center gap-1.5 text-sm text-white/60">
          <Icon icon={PhoneIcon} size={14} className="text-white/40" />
          {wish.phone || 'Keine Telefonnummer'}
        </p>
      </div>
      <div className="flex flex-col gap-0.5">
        <p className="text-sm text-white/85">{car.name}</p>
        <p className="text-sm text-gold">{carDueText(car)}</p>
        <LastContact wish={wish} carId={car.id} />
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-2">
        <span className="mr-auto text-xs text-white/45">{wish.sellerName ?? '—'}</span>
        <CarActions wish={wish} car={car} onContact={onContact} />
      </div>
    </li>
  );
}

/**
 * All shown entries. Memoised: opening a dialog changes page state (`editing`, `contacting`), and
 * re-rendering hundreds of rows then delayed the dialog's first frame.
 */
const EntriesTable = memo(function EntriesTable({
  entries,
  today,
  onOpen,
}: {
  entries: Wish[];
  today: string;
  onOpen: (id: number) => void;
}) {
  return (
    <div className={`${panel} overflow-x-auto`}>
      <table className={table}>
        <thead>
          <tr>
            <th className={th}>Kunde</th>
            <th className={`${th} hidden sm:table-cell`}>Telefon</th>
            <th className={th}>Wunschautos</th>
            <th className={`${th} hidden md:table-cell`}>Verkäufer</th>
            <th className={`${th} hidden 2xl:table-cell`}>Notiz</th>
            <th className={`${th} hidden whitespace-nowrap lg:table-cell`}>Wartet seit</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((w) => (
            <tr key={w.id} className={`${row} cursor-pointer`} onClick={() => onOpen(w.id)}>
              <td className={`${td} min-w-[8rem]`}>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(w.id);
                  }}
                  className="text-left font-medium text-white hover:text-gold focus-visible:text-gold"
                >
                  {w.customerName}
                </button>
              </td>
              <td className={`${td} hidden whitespace-nowrap text-white/70 sm:table-cell`}>{w.phone || '—'}</td>
              {/* The car actions and their dialog (portalled, but its events bubble here) don't open the entry. */}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: only keeps the click from opening the row */}
              <td className={`${td} min-w-[18rem] cursor-default`} onClick={(e) => e.stopPropagation()}>
                <WishCarRows wish={w} />
              </td>
              <td className={`${td} hidden text-white/70 md:table-cell`}>{w.sellerName ?? '—'}</td>
              <td
                className={`${td} hidden max-w-[16rem] truncate text-white/60 2xl:table-cell`}
                title={w.note || undefined}
              >
                {w.note || '—'}
              </td>
              <td className={`${td} hidden whitespace-nowrap text-white/60 lg:table-cell`}>
                {waitingText(w.createdAt, today)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
});

/** The client wish list: who to call now, every entry, and the most wanted cars. */
export function Merkliste() {
  const { user } = useSession();
  const { data, error, isLoading } = useQuery(apiQuery<WishList>('merkliste'));
  const [filter, setFilter] = useState<Filter>('open');
  const [mine, setMine] = useState(false);
  const [query, setQuery] = useState('');
  /** The entry in the dialog; 'new' creates one. */
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  /** The due car in the contact dialog. */
  const [contacting, setContacting] = useState<{ wishId: number; carId: number } | null>(null);

  const entries = data?.entries ?? [];
  const shown = useMemo(
    () =>
      entries
        .filter((w) => filter === 'all' || w.open)
        .filter((w) => !mine || w.sellerId === user.id)
        .filter((w) => wishMatches(w, query)),
    [entries, filter, mine, user.id, query],
  );
  const due = shown.flatMap((wish) => wish.cars.filter((car) => car.due !== null).map((car) => ({ wish, car })));
  const editingWish = typeof editing === 'number' ? entries.find((w) => w.id === editing) : undefined;
  const contactingWish = contacting ? entries.find((w) => w.id === contacting.wishId) : undefined;
  const contactingCar = contactingWish?.cars.find((c) => c.id === contacting?.carId);
  const today = berlinDay();

  return (
    <>
      <PageHeader
        title="Merkliste"
        subtitle={data ? `${entries.filter((w) => w.open).length} offen, ${dueCount(data)} jetzt anrufen` : undefined}
        actions={
          <Button icon={AddIcon} onClick={() => setEditing('new')}>
            Neuer Eintrag
          </Button>
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-4">
        <SearchInput
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="w-full max-w-sm"
          placeholder="Kunde, Telefon oder Fahrzeug …"
          aria-label="Merkliste durchsuchen"
        />
        <Segmented
          label="Status"
          value={filter}
          onValueChange={setFilter}
          options={[
            { value: 'open', label: 'Offen' },
            { value: 'all', label: 'Alle' },
          ]}
        />
        <Checkbox checked={mine} onCheckedChange={setMine}>
          Nur meine
        </Checkbox>
      </div>

      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : (
        <div className="grid gap-8 xl:grid-cols-[1fr_16rem]">
          <div className="min-w-0 space-y-8">
            {due.length > 0 && (
              <section>
                <h2 className="mb-3 font-display text-2xl">Jetzt anrufen</h2>
                <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                  {due.map(({ wish, car }) => (
                    <DueCard
                      key={`${wish.id}-${car.id}`}
                      wish={wish}
                      car={car}
                      onContact={() => setContacting({ wishId: wish.id, carId: car.id })}
                      onOpen={() => setEditing(wish.id)}
                    />
                  ))}
                </ul>
              </section>
            )}

            <section>
              {due.length > 0 && <h2 className="mb-3 font-display text-2xl">Alle Einträge</h2>}
              {shown.length === 0 ? (
                <Empty text={entries.length ? 'Keine Treffer.' : 'Noch keine Einträge.'} icon={WishIcon}>
                  {!entries.length && (
                    <Button icon={AddIcon} onClick={() => setEditing('new')}>
                      Neuer Eintrag
                    </Button>
                  )}
                </Empty>
              ) : (
                <EntriesTable entries={shown} today={today} onOpen={setEditing} />
              )}
            </section>
          </div>

          <aside>
            <h2 className="mb-3 font-display text-2xl">Meistgesucht</h2>
            {data.mostWanted.length === 0 ? (
              <Empty text="Noch keine offenen Wünsche." icon={WishIcon} />
            ) : (
              <ol className={`${panel} divide-y divide-white/[0.06]`}>
                {data.mostWanted.slice(0, 10).map((m) => (
                  <li key={m.carId} className="px-4 py-2 text-sm text-white/85">
                    {m.name} <span className="text-white/35">·</span>{' '}
                    <span className="tabular-nums text-gold">{m.count}</span>
                  </li>
                ))}
              </ol>
            )}
            <p className="mt-2 text-xs text-white/40">
              Offene Wünsche je Fahrzeug.{' '}
              <Link to="/boerse" className="hover:text-gold">
                Zur Börse
              </Link>
            </p>
          </aside>
        </div>
      )}

      {editing === 'new' && <WishDialog onClose={() => setEditing(null)} />}
      {editingWish && <WishDialog key={editingWish.id} wish={editingWish} onClose={() => setEditing(null)} />}
      {contactingWish && contactingCar && (
        <ContactDialog
          key={`${contactingWish.id}-${contactingCar.id}`}
          wish={contactingWish}
          car={contactingCar}
          onClose={() => setContacting(null)}
        />
      )}
    </>
  );
}
