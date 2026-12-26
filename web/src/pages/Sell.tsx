import { useEffect, useMemo, useRef } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { type CatalogCar, useApi } from '../lib/api.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty, ErrorState, Loading, PageHeader, Segmented, type SegmentOption } from '../ui/display.tsx';
import { SearchMark } from '../ui/fields.tsx';
import { input } from '../ui/styles.ts';
import { CarCard, onRequest, orderable, sellable } from './CarCard.tsx';
import { SalePanel } from './SalePanel.tsx';

type Filter = 'alle' | 'woche' | 'lager' | 'boerse' | 'anfrage';
const FILTERS: Filter[] = ['alle', 'woche', 'lager', 'boerse', 'anfrage'];

const exchange = (car: CatalogCar) => car.category === 'exchange';

/** Börse cars only show under their own filter ("Börse"), not in the others. */
const MATCH: Record<Filter, (car: CatalogCar) => boolean> = {
  alle: (car) => !exchange(car),
  woche: (car) => !exchange(car) && car.inWeek,
  lager: (car) => !exchange(car) && car.units.length > 0,
  boerse: exchange,
  anfrage: onRequest,
};

/**
 * /verkaufen and /verkaufen/:carId are separate routes, so this page mounts again when the
 * panel opens or closes. The last catalogue is kept here so the grid does not flash "Lädt".
 */
let lastCatalog: { userId: number; cars: CatalogCar[] } | undefined;

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));

export function Sell() {
  const { user } = useSession();
  const management = isManagement(user);
  const { carId } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const search = useRef<HTMLInputElement>(null);

  const { data, error, loading } = useApi<CatalogCar[]>('catalog');
  useEffect(() => {
    if (data) lastCatalog = { userId: user.id, cars: data };
  }, [data, user.id]);
  const catalog = data ?? (lastCatalog?.userId === user.id ? lastCatalog.cars : undefined);

  // Salesmen see what they can sell (restocks included); management also sees cars on request.
  // A Sondermodell without a unit cannot be ordered: shown only while in the week (as sold out).
  // A Börse car shows only while it has a free unit (sold out it disappears).
  const visible = useMemo(
    () =>
      (catalog ?? []).filter((car) =>
        exchange(car) ? car.units.length > 0 : sellable(car) || (management && onRequest(car)),
      ),
    [catalog, management],
  );

  const hasExchange = visible.some(exchange);
  const requested = params.get('filter') as Filter | null;
  const filter: Filter =
    requested &&
    FILTERS.includes(requested) &&
    (requested !== 'anfrage' || management) &&
    (requested !== 'boerse' || hasExchange)
      ? requested
      : visible.some((car) => car.inWeek)
        ? 'woche'
        : 'alle';
  const query = params.get('q') ?? '';

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (
      visible
        .filter(MATCH[filter])
        .filter((car) => !q || car.name.toLowerCase().includes(q) || car.maker.toLowerCase().includes(q))
        // Week cars with quota left first, then the rest; each by name (the API sorts by name).
        .sort((a, b) => Number(orderable(b)) - Number(orderable(a)))
    );
  }, [visible, filter, query]);

  const count = (f: Filter) => visible.filter(MATCH[f]).length;
  const options: SegmentOption<Filter>[] = [
    { value: 'alle', label: 'Alle', count: count('alle') },
    { value: 'woche', label: 'Wochensortiment', count: count('woche') },
    { value: 'lager', label: 'Lagerfahrzeuge', count: count('lager') },
    // Only while a Börse unit is free.
    ...(hasExchange ? [{ value: 'boerse' as const, label: 'Börse', count: count('boerse') }] : []),
    ...(management ? [{ value: 'anfrage' as const, label: 'Auf Anfrage', count: count('anfrage') }] : []),
  ];

  const setParam = (key: 'filter' | 'q', value: string) => {
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  };

  // "/" focuses the search, unless the user is typing somewhere or the panel is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || carId || isTyping(e.target)) return;
      e.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [carId]);

  /** The search without the picked unit (`stueck`), which only belongs to an open panel. */
  const listSearch = () => {
    const next = new URLSearchParams(params);
    next.delete('stueck');
    const s = next.toString();
    return s ? `?${s}` : '';
  };

  const open = (car: CatalogCar) =>
    navigate({ pathname: `/verkaufen/${car.id}`, search: listSearch() }, { state: { fromList: true } });

  const close = () => {
    // Opened from the grid: going back returns there (and makes the browser's back button agree).
    if ((location.state as { fromList?: boolean } | null)?.fromList) navigate(-1);
    else navigate({ pathname: '/verkaufen', search: listSearch() }, { replace: true });
  };

  const selectedId = carId ? Number(carId) : null;
  const selectedUnit = Number(params.get('stueck')) || null;
  const selected = selectedId === null ? undefined : visible.find((car) => car.id === selectedId);

  return (
    <>
      <PageHeader
        title="Verkaufen"
        subtitle={catalog ? `${shown.length} von ${visible.length} Fahrzeugen` : undefined}
      />

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          label="Fahrzeuge filtern"
          value={filter}
          onValueChange={(v) => setParam('filter', v)}
          options={options}
        />
        <div className="relative w-full sm:w-72">
          <SearchMark />
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(e) => setParam('q', e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                setParam('q', '');
              }
              if (e.key === 'Enter' && shown.length === 1) open(shown[0]);
            }}
            placeholder="Fahrzeug oder Hersteller suchen"
            aria-label="Fahrzeuge suchen"
            className={`${input} pr-9 pl-9`}
          />
          {!query && (
            <kbd className="pointer-events-none absolute inset-y-0 right-3 my-auto flex h-5 items-center rounded-[3px] border border-white/15 px-1.5 text-[11px] text-white/40">
              /
            </kbd>
          )}
        </div>
      </div>

      {error && catalog && (
        <div className="mb-4">
          <ErrorState text={error} />
        </div>
      )}
      {error && !catalog ? (
        <ErrorState text={error} />
      ) : loading && !catalog ? (
        <Loading />
      ) : visible.length === 0 ? (
        <Empty text="Gerade sind keine Fahrzeuge verkäuflich." />
      ) : shown.length === 0 ? (
        <Empty text="Keine Fahrzeuge gefunden.">
          <Button variant="outline" size="sm" onClick={() => setParams({ filter: 'alle' }, { replace: true })}>
            Alle Fahrzeuge zeigen
          </Button>
        </Empty>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-4">
          {shown.map((car) => (
            <CarCard key={car.id} car={car} onSelect={() => open(car)} selected={car.id === selectedId} />
          ))}
        </div>
      )}

      {selectedId !== null && (
        <SalePanel car={selected} unitId={selectedUnit} loading={!catalog && !error} onClose={close} />
      )}
    </>
  );
}
