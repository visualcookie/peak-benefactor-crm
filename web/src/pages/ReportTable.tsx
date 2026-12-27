import type { ReactNode } from 'react';
import type { ReportPeriod } from '../lib/api.ts';
import { money } from '../lib/format.ts';
import { pct } from '../lib/report.ts';
import { panel, td, th } from '../ui/styles.ts';

type Line = {
  label: string;
  cell: (p: ReportPeriod) => ReactNode;
  strong?: boolean;
};

const minus = (n: number) => (n === 0 ? money(0) : `− ${money(n)}`);
const signed = (n: number) => (n < 0 ? `− ${money(-n)}` : money(n));
const tone = (n: number) => (n < 0 ? 'text-red-300' : '');

const LINES: Line[] = [
  { label: 'Umsatz', cell: (p) => money(p.revenue) },
  { label: '− Einkauf (EK)', cell: (p) => minus(p.cost) },
  { label: 'Rohertrag', cell: (p) => money(p.gross), strong: true },
  { label: 'Rohertrag %', cell: (p) => pct(p.grossPct) },
  { label: '− Provision', cell: (p) => minus(p.provision) },
  {
    label: '− Grundgehalt',
    cell: (p) => (
      <>
        {minus(p.base)}
        {p.baseEstimated && <span className="ml-1.5 text-[11px] text-white/45">geschätzt</span>}
      </>
    ),
  },
  { label: '− Bonus', cell: (p) => minus(p.bonus) },
  { label: '− Spesen', cell: (p) => minus(p.expenses) },
  { label: 'Betriebsergebnis', cell: (p) => <span className={tone(p.result)}>{signed(p.result)}</span>, strong: true },
  { label: 'Rendite %', cell: (p) => <span className={tone(p.resultPct)}>{pct(p.resultPct)}</span> },
  { label: 'Verlauf (kumuliert)', cell: (p) => <span className={tone(p.cumulative)}>{signed(p.cumulative)}</span> },
  { label: 'Verkäufe', cell: (p) => p.sales },
  {
    label: 'Verkäufe je Mitarbeiter',
    cell: (p) =>
      p.bySeller.length === 0 ? (
        '–'
      ) : (
        <ul>
          {p.bySeller.map((s) => (
            <li key={s.name}>
              {s.name}: {s.count}
            </li>
          ))}
        </ul>
      ),
  },
];

/** The sheet's table: one column per period, the newest on the left. */
export function ReportTable({ periods }: { periods: ReportPeriod[] }) {
  return (
    <section className={`${panel} mt-6 overflow-x-auto`} aria-label="Tabelle">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            <th className={`${th} sticky left-0 bg-ink`} scope="col">
              <span className="sr-only">Zeile</span>
            </th>
            {periods.map((p) => (
              <th key={p.key} className={`${th} whitespace-nowrap text-right`} scope="col">
                {p.label}
                {p.running && <span className="ml-1.5 font-normal normal-case tracking-normal text-gold">läuft</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LINES.map((line) => (
            <tr key={line.label}>
              <th
                scope="row"
                className={`${td} sticky left-0 whitespace-nowrap bg-ink text-left ${line.strong ? 'font-semibold text-white' : 'font-normal text-white/65'}`}
              >
                {line.label}
              </th>
              {periods.map((p) => (
                <td
                  key={p.key}
                  className={`${td} whitespace-nowrap text-right align-top tabular-nums ${line.strong ? 'font-semibold' : ''}`}
                >
                  {line.cell(p)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
