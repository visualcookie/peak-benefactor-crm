import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { lazy, Suspense, useMemo } from 'react';
import { api, type Report as ReportData, type Settings } from '../lib/api.ts';
import { kwLabel } from '../lib/expenses.ts';
import { money } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { limitPeriods, type Range, startOptions } from '../lib/report.ts';
import { Empty, ErrorState, Loading, PageHeader, Segmented, StatCard } from '../ui/display.tsx';
import { Select } from '../ui/fields.tsx';
import { useAct } from '../ui/overlays.tsx';
import { ReportTable } from './ReportTable.tsx';

// Recharts is large: load it only with this page.
const ReportCharts = lazy(() => import('./ReportCharts.tsx').then((m) => ({ default: m.ReportCharts })));

const number = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 1 });

/** Auswertung (management): the result per KW or month, Kennzahlen, graphs and the sheet's table. */
export function Report() {
  const search = useSearch({ from: '/app/management/auswertung' });
  const navigate = useNavigate();
  const by = search.by === 'monat' ? 'monat' : 'kw';
  const range = (search.range ?? '12') as Range;
  const { data, error, isLoading } = useQuery(apiQuery<ReportData>(`report?by=${by === 'monat' ? 'month' : 'week'}`));
  const { data: settings } = useQuery(apiQuery<Settings>('settings'));
  const { act, busy } = useAct();
  const from = settings?.reportFrom;
  const fromOptions = useMemo(() => (from ? startOptions(new Date().toISOString().slice(0, 10), from) : []), [from]);
  const shown = useMemo(
    () => (data ? (by === 'kw' ? limitPeriods(data.periods, range) : data.periods) : []),
    [data, by, range],
  );
  const set = (next: { by?: string; range?: string }) =>
    navigate({ to: '.', search: (s) => ({ ...s, ...next }), replace: true, resetScroll: false });

  return (
    <>
      <PageHeader
        title="Auswertung"
        subtitle="Was vom Rohertrag übrig bleibt, nach Provision, Grundgehalt, Bonus und Spesen."
        actions={
          <>
            {from && (
              <Select
                label="Auswertung ab"
                value={from}
                disabled={busy}
                onValueChange={(v) => void act(() => api('settings', 'PUT', { reportFrom: v }), 'Start gespeichert.')}
                options={fromOptions}
              />
            )}
            <Segmented
              label="Zeitraum"
              value={by}
              onValueChange={(v) => set({ by: v === 'kw' ? undefined : v })}
              options={[
                { value: 'kw', label: 'KW' },
                { value: 'monat', label: 'Monat' },
              ]}
            />
            {by === 'kw' && (
              <Segmented
                label="Anzahl Wochen"
                value={range}
                onValueChange={(v) => set({ range: v === '12' ? undefined : v })}
                options={[
                  { value: '4', label: '4' },
                  { value: '12', label: '12' },
                  { value: '26', label: '26' },
                  { value: 'alle', label: 'Alle' },
                ]}
              />
            )}
          </>
        }
      />

      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : data.periods.length === 0 ? (
        <Empty text={from ? `Die Auswertung beginnt mit ${kwLabel(from)}.` : 'Noch keine Daten für die Auswertung.'} />
      ) : (
        <>
          <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <StatCard
              label="Rohertrag je Auto"
              value={data.kpis.grossPerCar === null ? '–' : money(data.kpis.grossPerCar)}
              hint="Letzte 4 volle KW"
            />
            <StatCard
              label="Ø Verkäufe pro Woche"
              value={data.kpis.avgSalesPerWeek === null ? '–' : number(data.kpis.avgSalesPerWeek)}
              hint="Letzte 4 volle KW"
            />
            <StatCard
              label="Nötige Verkäufe pro Woche"
              value={data.kpis.neededSalesPerWeek === null ? '–' : number(data.kpis.neededSalesPerWeek)}
              hint="Damit Grundgehalt, Bonus und Spesen gedeckt sind"
            />
            <StatCard
              label="Gebundenes Kapital"
              value={money(data.kpis.tiedCapital)}
              hint="EK der freien Lagerfahrzeuge"
            />
            <StatCard label="Fahrzeuge im Bestand" value={number(data.kpis.unitsInStock)} />
          </div>
          <Suspense fallback={<Loading />}>
            <ReportCharts periods={shown} />
          </Suspense>
          <ReportTable periods={shown} />
        </>
      )}
    </>
  );
}
