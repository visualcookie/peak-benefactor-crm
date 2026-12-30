import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { weekStart } from '../../../src/domain/rules.ts';
import { type CatalogCar } from '../lib/api.ts';
import { isoWeek, weekRange } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { Empty, ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { SearchInput } from '../ui/fields.tsx';
import { SearchIcon, WeekIcon } from '../ui/icons.ts';
import { panel } from '../ui/styles.ts';
import { AvailableRow, ChosenRow } from './WeeklyRow.tsx';
import { WeekPosterPanel } from './WeekPoster.tsx';

const byName = (a: CatalogCar, b: CatalogCar) => a.name.localeCompare(b.name, 'de');
const list = 'max-h-[min(560px,60vh)] overflow-y-auto';

function ColumnHeader({ title, count }: { title: string; count: number }) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3">
      <h2 className="font-display text-2xl text-white">{title}</h2>
      <span className="text-xs tabular-nums text-white/45">{count}</span>
    </div>
  );
}

export function Weekly() {
  const { data, error, isLoading } = useQuery(apiQuery<CatalogCar[]>('catalog'));
  const [query, setQuery] = useState('');
  const week = weekStart();

  const { available, chosen, matches } = useMemo(() => {
    const cars = data ?? [];
    // Börse cars are sold from the Börse page, never in the week.
    const available = cars.filter((c) => !c.inWeek && c.category !== 'exchange').sort(byName);
    const q = query.trim().toLowerCase();
    const matches = q
      ? available.filter((c) => `${c.name} ${c.maker} ${c.spawnName}`.toLowerCase().includes(q))
      : available;
    return { available, matches, chosen: cars.filter((c) => c.inWeek).sort(byName) };
  }, [data, query]);

  const header = (
    <PageHeader
      title="Wochensortiment"
      subtitle={
        <>
          KW {isoWeek(week)} · {weekRange(week)}
          {data && (
            <span className="block">
              {chosen.length === 1 ? '1 Fahrzeug' : `${chosen.length} Fahrzeuge`} im Sortiment
            </span>
          )}
        </>
      }
    />
  );

  if (error && !data)
    return (
      <>
        {header}
        <ErrorState text={error.message} />
      </>
    );
  if (isLoading || !data)
    return (
      <>
        {header}
        <Loading />
      </>
    );

  return (
    <>
      {header}
      {error && (
        <div className="mb-4">
          <ErrorState text={error.message} />
        </div>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className={`${panel} p-4`} aria-label="Verfügbar">
          <ColumnHeader title="Verfügbar" count={available.length} />
          <div className="mb-3">
            <SearchInput value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Fahrzeuge suchen" />
          </div>
          {available.length === 0 ? (
            <Empty text="Alle Fahrzeuge sind ausgewählt." />
          ) : matches.length === 0 ? (
            <Empty text="Keine Treffer." icon={SearchIcon} />
          ) : (
            <ul className={list}>
              {matches.map((c) => (
                <AvailableRow key={c.id} car={c} />
              ))}
            </ul>
          )}
        </section>
        <section className={`${panel} p-4`} aria-label="Diese Woche">
          <ColumnHeader title="Diese Woche" count={chosen.length} />
          {chosen.length === 0 ? (
            <Empty text="Noch keine Auswahl." icon={WeekIcon} />
          ) : (
            <ul className={list}>
              {chosen.map((c) => (
                <ChosenRow key={c.id} car={c} />
              ))}
            </ul>
          )}
        </section>
      </div>
      <WeekPosterPanel cars={chosen} week={week} />
    </>
  );
}
