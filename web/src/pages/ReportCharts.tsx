import type { ReactNode } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  type TooltipContentProps,
  XAxis,
  YAxis,
} from 'recharts';
import type { ReportPeriod } from '../lib/api.ts';
import { money } from '../lib/format.ts';
import { axisMoney, categorySeries, costSeries, cumulativeSeries, usedCategories } from '../lib/report.ts';
import { panel } from '../ui/styles.ts';

// Dark-mode steps of the dataviz palette, validated on the panel surface (adjacent pairs: CVD ΔE >= 11, contrast >= 3:1).
const COST_KEYS = [
  { key: 'provision', label: 'Provision', color: '#338ced' },
  { key: 'base', label: 'Grundgehalt', color: '#e76624' },
  { key: 'bonus', label: 'Bonus', color: '#00a888' },
  { key: 'expenses', label: 'Spesen', color: '#d28e05' },
  { key: 'result', label: 'Ergebnis', color: '#9887ef' },
] as const;
const LOSS = '#eb6263';
const CATEGORY_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef'];
const SURFACE = '#141415';
const AXIS = { fontSize: 11, fill: 'rgba(255,255,255,0.55)' };
const GRID = 'rgba(255,255,255,0.08)';

type Row = { label: string } & Record<string, number | string>;
type Entry = { key: string; label: string; color: string };

/** One tooltip for all charts: period, then one line per series with its swatch. */
function SeriesTip({
  active,
  payload,
  label,
  entries,
  total = false,
}: Partial<TooltipContentProps> & { entries: Entry[]; total?: boolean }) {
  if (!active || !payload?.length) return null;
  const rows = entries
    .map((e) => ({ ...e, value: Number(payload.find((p) => p.dataKey === e.key)?.value ?? 0) }))
    .filter((e) => e.value !== 0);
  const sum = rows.reduce((a, r) => a + r.value, 0);
  const loss = (r: { key: string; value: number }) => r.key === 'result' && r.value < 0;
  return (
    <div className="rounded-[4px] border border-white/15 bg-ink px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-white">{label}</p>
      {rows.length === 0 && <p className="text-white/50">Keine Beträge</p>}
      {rows.map((r) => (
        <p key={r.key} className="flex items-center justify-between gap-4 text-white/80">
          <span className="flex items-center gap-1.5">
            <span className="inline-block size-2 rounded-[2px]" style={{ background: loss(r) ? LOSS : r.color }} />
            {loss(r) ? 'Verlust' : r.label}
          </span>
          <span className="tabular-nums">{money(r.value)}</span>
        </p>
      ))}
      {total && rows.length > 1 && (
        <p className="mt-1 flex justify-between gap-4 border-t border-white/10 pt-1 font-semibold text-white">
          <span>Summe</span>
          <span className="tabular-nums">{money(sum)}</span>
        </p>
      )}
    </div>
  );
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-white/65">
      {items.map((i) => (
        <li key={i.label} className="flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-[2px]" style={{ background: i.color }} />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

function ChartCard({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className={`${panel} p-5`}>
      <h2 className="text-xl">{title}</h2>
      {hint && <p className="mb-3 mt-0.5 text-xs text-white/45">{hint}</p>}
      {children}
    </section>
  );
}

const axes = (
  <>
    <CartesianGrid stroke={GRID} vertical={false} />
    <XAxis
      dataKey="label"
      tick={AXIS}
      tickLine={false}
      axisLine={{ stroke: GRID }}
      interval="preserveStartEnd"
      minTickGap={16}
    />
    <YAxis tick={AXIS} tickLine={false} axisLine={false} tickFormatter={axisMoney} width={72} />
    <ReferenceLine y={0} stroke="rgba(255,255,255,0.3)" />
  </>
);

export function ReportCharts({ periods }: { periods: ReportPeriod[] }) {
  const cost = costSeries(periods);
  const cumulative = cumulativeSeries(periods);
  const categories = usedCategories(periods);
  const byCategory = categorySeries(periods) as Row[];
  const catEntries = categories.map((c, i) => ({
    key: c,
    label: c,
    color: CATEGORY_COLORS[i % CATEGORY_COLORS.length],
  }));
  const hasLoss = cost.some((c) => c.result < 0);

  return (
    <div className="grid gap-6">
      <ChartCard
        title="Wohin der Rohertrag geht"
        hint="Provision, Grundgehalt, Bonus, Spesen und das Ergebnis je Zeitraum. Ein Verlust liegt unter der Null."
      >
        <div className="h-72" role="img" aria-label="Gestapelte Balken: Verwendung des Rohertrags je Zeitraum">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={cost} stackOffset="sign" margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
              {axes}
              <Tooltip
                content={(p) => <SeriesTip {...p} entries={[...COST_KEYS]} />}
                cursor={{ fill: 'rgba(255,255,255,0.05)' }}
              />
              {COST_KEYS.map((k) => (
                <Bar
                  key={k.key}
                  dataKey={k.key}
                  stackId="a"
                  fill={k.color}
                  stroke={SURFACE}
                  strokeWidth={2}
                  maxBarSize={36}
                  isAnimationActive={false}
                >
                  {k.key === 'result' && cost.map((c) => <Cell key={c.label} fill={c.result < 0 ? LOSS : k.color} />)}
                </Bar>
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
        <Legend
          items={[
            ...COST_KEYS.map((k) => ({ label: k.label, color: k.color })),
            ...(hasLoss ? [{ label: 'Verlust', color: LOSS }] : []),
          ]}
        />
      </ChartCard>

      <ChartCard title="Verlauf" hint="Das Betriebsergebnis, fortlaufend zusammengezählt.">
        <div className="h-64" role="img" aria-label="Linie: kumuliertes Betriebsergebnis">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={cumulative} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
              {axes}
              <Tooltip
                content={(p) => (
                  <SeriesTip {...p} entries={[{ key: 'cumulative', label: 'Verlauf', color: '#9887ef' }]} />
                )}
                cursor={{ stroke: 'rgba(255,255,255,0.25)' }}
              />
              <Line
                type="monotone"
                dataKey="cumulative"
                stroke="#9887ef"
                strokeWidth={2}
                dot={{ r: 4, fill: '#9887ef', stroke: SURFACE, strokeWidth: 2 }}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </ChartCard>

      <ChartCard title="Spesen nach Kategorie" hint="Ohne abgelehnte Ausgaben.">
        {categories.length === 0 ? (
          <p className="py-8 text-center text-sm text-white/40">Keine Spesen im Zeitraum.</p>
        ) : (
          <>
            <div className="h-64" role="img" aria-label="Gestapelte Balken: Spesen je Kategorie und Zeitraum">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byCategory} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                  {axes}
                  <Tooltip
                    content={(p) => <SeriesTip {...p} entries={catEntries} total />}
                    cursor={{ fill: 'rgba(255,255,255,0.05)' }}
                  />
                  {catEntries.map((c) => (
                    <Bar
                      key={c.key}
                      dataKey={c.key}
                      stackId="s"
                      fill={c.color}
                      stroke={SURFACE}
                      strokeWidth={2}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
            <Legend items={catEntries} />
          </>
        )}
      </ChartCard>
    </div>
  );
}
