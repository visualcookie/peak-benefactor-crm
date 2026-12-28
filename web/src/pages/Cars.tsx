import { PreviewCard } from '@base-ui/react/preview-card';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_CATALOG_MARKUP, unitOnly, weekPrice } from '../../../src/domain/rules.ts';
import { api, type CatalogCar, type Settings } from '../lib/api.ts';
import { CAR_GROUP, CAR_GROUPS, type CarGroup, carGroup, costLabel } from '../lib/carGroups.ts';
import { CATEGORY, money, percent } from '../lib/format.ts';
import { CARS_GROUPS, type CarsGroupSlug } from '../lib/navigation.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, CarThumbnail, Empty, ErrorState, Loading, PageHeader, Segmented } from '../ui/display.tsx';
import { SearchInput } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { AddIcon, CarIcon, DeleteIcon, SearchIcon, ShowroomIcon } from '../ui/icons.ts';
import { toast, useAct, useConfirm } from '../ui/overlays.tsx';
import { panel, row, table, td, th } from '../ui/styles.ts';
import { GroupBadge } from './CarCard.tsx';
import { MarkupDialog } from './MarkupDialog.tsx';
import { AnkaufTag, unitPriceRange, unitPriceText } from './UnitParts.tsx';

/** Money, margins and their headers stay on one line ("195.000 $", "VK Woche"). */
const nowrap = 'whitespace-nowrap';

/** Filtered by display group (Sortiment, Van, Sondermodell, Börse): salesmen never see the quota categories. */
type Filter = 'all' | CarGroup;

/** One preview popup for the whole table; each picture is a trigger that hands over its car. */
const preview = PreviewCard.createHandle<CatalogCar>();

/**
 * All cars in the list. Management edits them (row opens the car, margin inline, remove); salesmen see
 * the same list read-only, EK and margin included (they must not tell customers).
 */
export function Cars() {
  const navigate = useNavigate();
  const { user } = useSession();
  const management = isManagement(user);
  // ?all=1: salesmen get every car here, not only the ones they can sell (that is the Verkaufen view).
  const { data: cars, error, isLoading } = useQuery(apiQuery<CatalogCar[]>('catalog?all=1'));
  const { data: settings } = useQuery(apiQuery<Settings>(management ? 'settings' : null));
  const markup = settings?.catalogMarkup ?? DEFAULT_CATALOG_MARKUP;
  // Group and search live in the address (as on Verkaufen), so a reload or a shared link keeps them.
  const { gruppe, q: query = '' } = useSearch({ from: '/app/fahrzeuge' });
  const filter: Filter = gruppe ? CARS_GROUPS[gruppe] : 'all';
  const setSearch = (next: { gruppe?: CarsGroupSlug; q?: string }) =>
    navigate({ to: '.', search: (s) => ({ ...s, ...next }), replace: true, resetScroll: false });
  const setQuery = (q: string) => setSearch({ q: q || undefined });
  const setFilter = (f: Filter) =>
    setSearch({ gruppe: (Object.keys(CARS_GROUPS) as CarsGroupSlug[]).find((g) => CARS_GROUPS[g] === f) });
  const [markupOpen, setMarkupOpen] = useState(false);
  const confirm = useConfirm();
  const { act, busy } = useAct();
  // Margins just saved, shown (with their VK Woche) until the reloaded list has them.
  const [margins, setMargins] = useState<Record<number, number>>({});

  useEffect(() => {
    setMargins((m) => {
      const left = Object.entries(m).filter(
        ([id, margin]) => cars?.find((c) => c.id === Number(id))?.margin !== margin,
      );
      return left.length === Object.keys(m).length ? m : Object.fromEntries(left);
    });
  }, [cars]);

  const options = useMemo(
    () => [
      { value: 'all' as Filter, label: 'Alle', count: cars?.length },
      ...CAR_GROUPS.map((g) => ({
        value: g as Filter,
        label: CAR_GROUP[g].label,
        count: cars?.filter((car) => carGroup(car) === g).length,
      })),
    ],
    [cars],
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (cars ?? [])
      .filter((c) => filter === 'all' || carGroup(c) === filter)
      .filter((c) => !q || `${c.name} ${c.maker} ${c.spawnName}`.toLowerCase().includes(q))
      .map((c) =>
        margins[c.id] === undefined
          ? c
          : { ...c, margin: margins[c.id], weekPrice: weekPrice(c.costPrice, margins[c.id]) },
      );
  }, [cars, filter, query, margins]);

  // fromList: "Zurück" on the car goes back here, with the group and search kept.
  const open = (car: CatalogCar) =>
    navigate({ to: '/fahrzeuge/$id', params: { id: String(car.id) }, state: { fromList: true } });

  const saveMargin = async (car: CatalogCar, margin: number) => {
    setMargins((m) => ({ ...m, [car.id]: margin }));
    const ok = await act(() => api(`cars/${car.id}`, 'PATCH', { margin }), `Marge von ${car.name} gespeichert.`);
    if (!ok) setMargins(({ [car.id]: _, ...rest }) => rest);
  };

  const remove = async (car: CatalogCar) => {
    if (
      !(await confirm(`„${car.name}“ entfernen? Bestehende Verkäufe bleiben erhalten.`, {
        confirmLabel: 'Entfernen',
        danger: true,
      }))
    )
      return;
    await act(() => api(`cars/${car.id}`, 'DELETE'), `${car.name} entfernt.`);
  };

  return (
    <>
      <PageHeader
        title="Fahrzeuge"
        subtitle={
          management ? (
            <>
              VK Katalog = EK + {percent(markup)}, aufgerundet auf 10.000 ${' '}
              <button
                type="button"
                onClick={() => setMarkupOpen(true)}
                disabled={!settings}
                className="ml-1 text-gold underline-offset-4 hover:underline disabled:opacity-40"
              >
                Ändern
              </button>
            </>
          ) : (
            'Das ganze Sortiment. EK und Marge sind intern: nicht an Kunden weitergeben.'
          )
        }
        actions={
          management && (
            <Button icon={AddIcon} onClick={() => navigate({ to: '/fahrzeuge/neu' })}>
              Neues Fahrzeug
            </Button>
          )
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="w-full max-w-xs">
          <SearchInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name oder Hersteller…"
            aria-label="Fahrzeuge suchen"
          />
        </div>
        <Segmented label="Gruppe" value={filter} onValueChange={setFilter} options={options} />
      </div>

      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading ? (
        <Loading />
      ) : !cars?.length ? (
        <Empty text="Noch keine Fahrzeuge." icon={CarIcon}>
          {management && (
            <Button icon={AddIcon} onClick={() => navigate({ to: '/fahrzeuge/neu' })}>
              Neues Fahrzeug
            </Button>
          )}
        </Empty>
      ) : !shown.length ? (
        <Empty text="Keine Treffer." icon={SearchIcon} />
      ) : (
        <section className={`${panel} overflow-x-auto`}>
          <table className={table}>
            <thead>
              <tr>
                {/* Less important columns give way on smaller screens; money and the picture never shrink. */}
                <th className={th}>
                  <span className="sr-only">Bild</span>
                </th>
                <th className={th}>Modell</th>
                <th className={`${th} hidden xl:table-cell`}>Klasse</th>
                <th className={`${th} hidden md:table-cell`}>Gruppe</th>
                <th className={`${th} ${nowrap} text-right`}>EK</th>
                <th className={`${th} ${nowrap} text-right`}>Marge</th>
                <th className={`${th} ${nowrap} text-right`}>VK Woche</th>
                <th className={`${th} ${nowrap} hidden text-right lg:table-cell`}>VK Katalog</th>
                <th className={`${th} ${nowrap} hidden text-right 2xl:table-cell`}>VK Gewerbe</th>
                {management && (
                  <th className={th}>
                    <span className="sr-only">Aktionen</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {shown.map((car) => (
                <tr
                  key={car.id}
                  className={management ? `${row} cursor-pointer` : row}
                  onClick={management ? () => open(car) : undefined}
                >
                  <td className={`${td} w-24`}>
                    <CarThumb car={car} />
                  </td>
                  <td className={`${td} min-w-[10rem]`}>
                    {management ? (
                      <a
                        href={`/fahrzeuge/${car.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          open(car);
                        }}
                        className="font-semibold text-white hover:text-gold focus-visible:text-gold"
                      >
                        {car.name}
                      </a>
                    ) : (
                      <div className="font-semibold text-white">{car.name}</div>
                    )}
                    <div className="text-xs text-white/50">{car.maker}</div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {/* The Gruppe column is hidden on small screens: the group shows here instead. */}
                      <span className="md:hidden">
                        <GroupBadge car={car} />
                      </span>
                      {car.inWeek && <Badge tone="gold">Woche</Badge>}
                      {car.units.length > 0 && (
                        <Badge tone="green">
                          <Icon icon={ShowroomIcon} size={12} />
                          Aussteller ×{car.units.length}
                        </Badge>
                      )}
                      {[...car.units, ...car.heldUnits].some((u) => u.usedPurchase) && <AnkaufTag />}
                      {car.heldUnits.length > 0 && (
                        <Badge tone="neutral">Nicht zum Verkauf ×{car.heldUnits.length}</Badge>
                      )}
                    </div>
                  </td>
                  <td className={`${td} hidden text-white/70 xl:table-cell`}>{car.klass}</td>
                  <td className={`${td} hidden whitespace-nowrap md:table-cell`}>
                    <GroupBadge car={car} />
                    {/* The quota category matters to management only (Wochensortiment); salesmen see the group. */}
                    {management && (carGroup(car) === 'sortiment' || carGroup(car) === 'van') && (
                      <span className="ml-2 text-xs text-white/40">{CATEGORY[car.category]}</span>
                    )}
                  </td>
                  <td
                    className={`${td} ${nowrap} text-right tabular-nums`}
                    title={car.category === 'exchange' ? `${costLabel(car.category)} des Modells` : undefined}
                  >
                    {money(car.costPrice)}
                  </td>
                  {/* Börse: the margin is chosen per unit, the model's own margin has no effect. */}
                  {car.category === 'exchange' ? (
                    <td className={`${td} ${nowrap} text-right text-white/50`}>je Fahrzeug</td>
                  ) : management ? (
                    // biome-ignore lint/a11y/useKeyWithClickEvents: only keeps the click from opening the row
                    <td className={`${td} ${nowrap} cursor-default text-right`} onClick={(e) => e.stopPropagation()}>
                      <MarginCell car={car} onSave={(m) => saveMargin(car, m)} />
                    </td>
                  ) : (
                    <td className={`${td} ${nowrap} text-right tabular-nums`}>{percent(car.margin)}</td>
                  )}
                  <td className={`${td} ${nowrap} text-right tabular-nums text-white`}>
                    {/* Sondermodell/Börse: each unit has its own VK. */}
                    {unitOnly(car.category, car.van) ? <UnitPrices car={car} /> : money(car.weekPrice)}
                  </td>
                  <td className={`${td} ${nowrap} hidden text-right tabular-nums lg:table-cell`}>
                    {car.catalogPrice == null ? '—' : money(car.catalogPrice)}
                  </td>
                  <td className={`${td} ${nowrap} hidden text-right tabular-nums text-white/70 2xl:table-cell`}>
                    {car.businessPrice === null ? '—' : money(car.businessPrice)}
                  </td>
                  {management && (
                    <td className={`${td} text-right`}>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`${car.name} entfernen`}
                        title="Entfernen"
                        onClick={(e) => {
                          e.stopPropagation();
                          void remove(car);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs text-white/40 transition hover:bg-red-500/10 hover:text-red-300 focus-visible:text-red-300 disabled:opacity-40"
                      >
                        <Icon icon={DeleteIcon} size={14} />
                        Entfernen
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <PicturePreview />
      {management && <MarkupDialog open={markupOpen} onOpenChange={setMarkupOpen} markup={markup} />}
    </>
  );
}

/** VK of a Sondermodell/Börse car: its free units' prices ("ab" the lowest), else none to sell. */
function UnitPrices({ car }: { car: CatalogCar }) {
  const range = unitPriceRange(car);
  return range ? (
    unitPriceText(range)
  ) : (
    <span className="text-white/40" title="Kein freies Fahrzeug vorhanden">
      —
    </span>
  );
}

/** The small picture; hovering or focusing it shows the large one. Cars without a picture get no preview. */
function CarThumb({ car }: { car: CatalogCar }) {
  const thumb = <CarThumbnail car={car} />;
  if (!car.imageUrl) return thumb;
  return (
    <PreviewCard.Trigger
      handle={preview}
      payload={car}
      delay={200}
      closeDelay={0}
      render={<button type="button" aria-label={`Bild von ${car.name} groß anzeigen`} />}
      className="block rounded-[3px] outline-none focus-visible:ring-2 focus-visible:ring-gold/60"
    >
      {thumb}
    </PreviewCard.Trigger>
  );
}

/**
 * The large picture, in a portal (so the table's overflow does not clip it) beside the thumbnail.
 * It ignores the pointer: it never covers what is under it and cannot keep itself open (no flicker).
 */
function PicturePreview() {
  return (
    <PreviewCard.Root handle={preview}>
      {({ payload: car }) => (
        <PreviewCard.Portal>
          <PreviewCard.Positioner
            side="right"
            align="center"
            sideOffset={14}
            collisionPadding={16}
            className="pointer-events-none z-40"
          >
            <PreviewCard.Popup className="pointer-events-none w-[480px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-[6px] border border-white/12 bg-panel shadow-2xl shadow-black/60 transition-[opacity,scale] duration-150 data-[starting-style]:scale-95 data-[starting-style]:opacity-0 data-[ending-style]:opacity-0">
              {car?.imageUrl && (
                <>
                  <img src={car.imageUrl} alt="" draggable={false} className="aspect-video w-full object-cover" />
                  <p className="px-3 py-2 text-sm text-white/80">
                    {car.name} <span className="text-white/40">· {car.maker}</span>
                  </p>
                </>
              )}
            </PreviewCard.Popup>
          </PreviewCard.Positioner>
        </PreviewCard.Portal>
      )}
    </PreviewCard.Root>
  );
}

/** "22,5", "22.5" or "22,5 %" → 225 (tenths of a percent); null if it is not a margin of 0–1.000 %. */
function parseMargin(text: string): number | null {
  const bare = text.replace(/[%\s]/g, '');
  // With a comma it is German (1.000,5); otherwise a dot is the decimal point.
  const cleaned = bare.includes(',') ? bare.replace(/\./g, '').replace(',', '.') : bare;
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const tenths = Math.round(Number(cleaned) * 10);
  return tenths >= 0 && tenths <= 10_000 ? tenths : null;
}

const marginText = (tenths: number) =>
  (tenths / 10).toLocaleString('de-DE', { maximumFractionDigits: 1, useGrouping: false });

/** The margin, editable in place: click, type, Enter or leaving the field saves, Escape cancels. */
function MarginCell({ car, onSave }: { car: CatalogCar; onSave: (margin: number) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [invalid, setInvalid] = useState(false);
  // Set once Enter or Escape has decided, so the blur when the input goes away does nothing more.
  const done = useRef(false);

  const start = () => {
    done.current = false;
    setText(marginText(car.margin));
    setInvalid(false);
    setEditing(true);
  };

  const commit = (fromBlur: boolean) => {
    if (done.current) return;
    const margin = parseMargin(text);
    if (margin === null) {
      if (!fromBlur) {
        setInvalid(true);
        return;
      }
      toast.error('Die Marge muss zwischen 0 und 1.000 % liegen.');
      done.current = true;
      setEditing(false);
      return;
    }
    done.current = true;
    setEditing(false);
    if (margin !== car.margin) void onSave(margin);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(false);
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      done.current = true;
      setEditing(false);
    }
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={start}
        title="Marge ändern"
        aria-label={`Marge von ${car.name} ändern, jetzt ${percent(car.margin)}`}
        className="-mr-1.5 rounded-[3px] border border-transparent px-1.5 py-0.5 tabular-nums transition hover:border-white/20 hover:bg-white/[0.04] focus-visible:border-gold/60 focus-visible:outline-none"
      >
        {percent(car.margin)}
      </button>
    );
  }
  return (
    <span className="relative -mr-1.5 inline-flex items-center">
      <input
        // biome-ignore lint/a11y/noAutofocus: the inline editor opens on a click and takes the focus
        autoFocus
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(false);
        }}
        onFocus={(e) => e.target.select()}
        onKeyDown={onKeyDown}
        onBlur={() => commit(true)}
        inputMode="decimal"
        aria-label={`Marge von ${car.name} in Prozent`}
        aria-invalid={invalid || undefined}
        className={`h-7 w-20 rounded-[3px] border bg-black/40 pr-6 pl-2 text-right text-sm tabular-nums text-white focus:outline-none ${
          invalid ? 'border-red-400/70' : 'border-gold/70'
        }`}
      />
      <span className="pointer-events-none absolute right-2 text-xs text-white/40">%</span>
    </span>
  );
}
