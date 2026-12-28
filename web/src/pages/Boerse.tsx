import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { api, type CatalogCar, type WishList } from '../lib/api.ts';
import { money } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { Button } from '../ui/Button.tsx';
import { CarThumbnail, Empty, ErrorState, Loading, PageHeader, Segmented } from '../ui/display.tsx';
import { SearchInput } from '../ui/fields.tsx';
import { AddIcon, ExchangeIcon, SearchIcon } from '../ui/icons.ts';
import { Dialog, useAct } from '../ui/overlays.tsx';
import { panel, row, table, td, th } from '../ui/styles.ts';
import { GroupBadge } from './CarCard.tsx';
import { type UnitDraft, type UnitErrors, UnitFields, UnitTags, unitBody, validateUnit } from './UnitParts.tsx';

type Filter = 'all' | 'available';

/** Management wins a car at the auction: its price is the unit's Startgebot, then the unit joins the free cars. */
function AuctionDialog({ car, onClose }: { car: CatalogCar; onClose: () => void }) {
  const { act, busy } = useAct();
  const [draft, setDraft] = useState<UnitDraft>({
    cost: car.costPrice,
    plate: '',
    tuning: 'stock',
    usedPurchase: false,
    notForSale: false,
    margin: car.margin > 0 ? car.margin / 10 : null,
  });
  const [errors, setErrors] = useState<UnitErrors>({});
  const set = <K extends keyof UnitDraft>(key: K, value: UnitDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => (key in e ? { ...e, [key]: undefined } : e));
  };
  const submit = async () => {
    const found = validateUnit(draft, true);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    if (await act(() => api('showroom', 'POST', unitBody(car.id, draft, true)), `${car.name} ersteigert.`)) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={`${car.name} ersteigert`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
        className="flex flex-col gap-3"
      >
        <UnitFields
          draft={draft}
          set={set}
          errors={errors}
          exchange
          costLabel="Startgebot"
          costHint={`Startgebot des Modells ${money(car.costPrice)}`}
        />
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Abbrechen
          </Button>
          <Button type="submit" icon={AddIcon} disabled={busy}>
            Hinzufügen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * The Börse cars: what the exchange offers (Startgebot) and which of them we own right now. Only a list:
 * free units are sold in Verkaufen (filter "Börse").
 */
export function Boerse() {
  const { data, error, isLoading } = useQuery(apiQuery<CatalogCar[]>('boerse'));
  const { user } = useSession();
  const management = isManagement(user);
  const [text, setText] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [buying, setBuying] = useState<number | null>(null);
  // How many open Merkliste entries want each car, to judge what to buy at the auction.
  const wishes = useQuery(apiQuery<WishList>('merkliste'));
  const interest = useMemo(() => new Map(wishes.data?.mostWanted.map((m) => [m.carId, m.count])), [wishes.data]);

  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    return (data ?? [])
      .filter((c) => filter === 'all' || c.units.length > 0)
      .filter((c) => !q || [c.name, c.maker, c.spawnName].some((v) => v.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name, 'de'));
  }, [data, text, filter]);
  const buyingCar = data?.find((c) => c.id === buying);
  const available = (data ?? []).filter((c) => c.units.length > 0).length;

  return (
    <>
      <PageHeader title="Börse" subtitle={data ? `${data.length} Modelle, ${available} verfügbar` : undefined} />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <div className="min-w-60 max-w-md flex-1">
          <SearchInput
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Name, Hersteller oder Spawnname …"
            aria-label="Börse durchsuchen"
          />
        </div>
        <Segmented
          label="Filter"
          value={filter}
          onValueChange={setFilter}
          options={[
            { value: 'all', label: 'Alle' },
            { value: 'available', label: 'Verfügbar' },
          ]}
        />
      </div>
      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : shown.length === 0 ? (
        <Empty
          text={text || filter === 'available' ? 'Keine Treffer.' : 'Keine Börsenmodelle vorhanden.'}
          icon={text || filter === 'available' ? SearchIcon : ExchangeIcon}
        />
      ) : (
        <section className={`${panel} overflow-x-auto`}>
          <table className={table}>
            <thead>
              <tr>
                <th className={th} />
                <th className={th}>Modell</th>
                <th className={th}>Spawnname</th>
                <th className={`${th} text-right`}>Startgebot</th>
                <th className={th}>Verfügbar</th>
                <th className={th}>In der Woche</th>
                {management && <th className={th} />}
              </tr>
            </thead>
            <tbody>
              {shown.map((car) => (
                <tr key={car.id} className={row}>
                  <td className={`${td} w-24`}>
                    <CarThumbnail car={car} />
                  </td>
                  <td className={td}>
                    <div className="font-semibold text-white">{car.name}</div>
                    <div className="text-xs text-white/50">{car.maker}</div>
                    <div className="mt-1">
                      <GroupBadge car={car} />
                    </div>
                    {interest.get(car.id) ? (
                      <div className="mt-0.5 text-xs text-gold">
                        {interest.get(car.id)} Interessent{interest.get(car.id) === 1 ? '' : 'en'}
                      </div>
                    ) : null}
                  </td>
                  <td className={`${td} font-mono text-xs text-white/70`}>{car.spawnName || '—'}</td>
                  <td className={`${td} text-right tabular-nums`}>{money(car.costPrice)}</td>
                  <td className={td}>
                    {car.units.length + car.heldUnits.length === 0 ? (
                      <span className="text-white/40">Keiner</span>
                    ) : (
                      <ul className="flex flex-col gap-1.5">
                        {[...car.units, ...car.heldUnits].map((u) => (
                          <li key={u.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <UnitTags unit={u} />
                            <span className="ml-auto tabular-nums text-white/60">Startgebot {money(u.costPrice)}</span>
                            <span className="tabular-nums text-white">VK {money(u.listPrice)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className={td}>
                    {car.inWeek ? <span className="text-gold">Ja</span> : <span className="text-white/40">Nein</span>}
                  </td>
                  {management && (
                    <td className={`${td} text-right`}>
                      <Button variant="outline" size="sm" icon={ExchangeIcon} onClick={() => setBuying(car.id)}>
                        Ersteigert
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {buyingCar && <AuctionDialog key={buyingCar.id} car={buyingCar} onClose={() => setBuying(null)} />}
    </>
  );
}
