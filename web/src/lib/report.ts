import { EXPENSE_CATEGORIES } from '../../../src/domain/rules.ts';
import type { ReportPeriod } from './api.ts';

export type Range = '4' | '12' | '26' | 'alle';
export const RANGES: Range[] = ['4', '12', '26', 'alle'];

/** The newest `range` periods of a list that is newest first. */
export function limitPeriods(periods: ReportPeriod[], range: Range): ReportPeriod[] {
  return range === 'alle' ? periods : periods.slice(0, Number(range));
}

const oldestFirst = (periods: ReportPeriod[]) => [...periods].reverse();

/** Chart 1: what the Rohertrag is spent on, plus the result (negative stays negative). Oldest to newest. */
export const costSeries = (periods: ReportPeriod[]) =>
  oldestFirst(periods).map((p) => ({
    label: p.label,
    provision: p.provision,
    base: p.base,
    bonus: p.bonus,
    expenses: p.expenses,
    result: p.result,
  }));

/** Chart 2: the running total. Oldest to newest. */
export const cumulativeSeries = (periods: ReportPeriod[]) =>
  oldestFirst(periods).map((p) => ({ label: p.label, cumulative: p.cumulative }));

/** Chart 3: Spesen per category (one key per category). Oldest to newest. */
export const categorySeries = (periods: ReportPeriod[]) =>
  oldestFirst(periods).map(
    (p) => ({ label: p.label, ...p.expensesByCategory }) as { label: string } & Record<string, number>,
  );

/** The categories that have any amount in the periods, in the fixed category order (stable colours). */
export const usedCategories = (periods: ReportPeriod[]): string[] =>
  EXPENSE_CATEGORIES.filter((c) => periods.some((p) => (p.expensesByCategory[c] ?? 0) !== 0));

const compact = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 1 });

/** Short axis tick: 850 $, 12 Tsd. $, 1,2 Mio. $. */
export function axisMoney(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${compact(n / 1_000_000)} Mio. $`;
  if (abs >= 1_000) return `${compact(n / 1_000)} Tsd. $`;
  return `${n.toLocaleString('de-DE')} $`;
}

/** A fraction as "12,3 %". */
export const pct = (fraction: number): string =>
  `${(Math.round(fraction * 1000) / 10).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} %`;
