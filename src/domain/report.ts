import {
  type Approval,
  berlinDay,
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
  type ExpenseStatus,
  floor100,
  type PayoutLineKind,
  type ProvisionRates,
  type Rank,
  type SaleStatus,
  saleProvision,
} from './rules.js';

/** The earliest KW the Auswertung (and Grundgehalt history) may start at: Monday 2026-11-09 (KW 46/2026). */
export const REPORT_START = '2026-11-09';

/** Share of the Rohertrag per car the weekly costs are measured against (as the sheet). */
const NEEDED_SALES_FACTOR = 0.75;
const KPI_WEEKS = 4;

export type ReportSale = {
  id: number;
  payoutId: number | null;
  salePrice: number;
  costPrice: number;
  status: SaleStatus;
  approval: Approval;
  paidAt: string | null;
  createdAt: string;
  /** Display name of the seller, chosen by the caller (former sellers: the name on the sale). */
  seller: string;
};

export type ReportPayoutLine = { kind: PayoutLineKind; weekStart: string; amount: number; userId: number };
export type ReportPayout = { id: number; weekStart: string; lines: ReportPayoutLine[] };
export type ReportExpense = { day: string; category: ExpenseCategory; amount: number; status: ExpenseStatus };
export type ReportMember = { rank: Rank; employedFrom: string | null; employedUntil: string | null; deleted: boolean };

export type ReportInput = {
  sales: ReportSale[];
  payouts: ReportPayout[];
  expenses: ReportExpense[];
  members: ReportMember[];
  rates: Record<Rank, number>;
  /** Provision rate changes per KW; none = 25 % throughout. */
  provisionRates?: ProvisionRates;
  /** Monday the Auswertung starts at (SYSTEM_START): nothing before it counts. */
  from: string;
  /** Showroom units no sale refers to (today). */
  freeUnits: { costPrice: number }[];
};

export type Period = {
  /** Monday (week) or YYYY-MM (month). */
  key: string;
  label: string;
  /** First and last day of the period, YYYY-MM-DD. */
  start: string;
  end: string;
  running: boolean;
  revenue: number;
  cost: number;
  gross: number;
  /** Fractions (0.2 is 20 %), 0 without revenue. */
  grossPct: number;
  provision: number;
  base: number;
  bonus: number;
  baseEstimated: boolean;
  expenses: number;
  result: number;
  resultPct: number;
  cumulative: number;
  sales: number;
  bySeller: { name: string; count: number }[];
  expensesByCategory: Record<ExpenseCategory, number>;
};

export type Kpis = {
  /** Rohertrag per counted sale; null without sales. */
  grossPerCar: number | null;
  /** null without a full KW since the start of the Auswertung. */
  avgSalesPerWeek: number | null;
  /** null while grossPerCar is null or not above 0. */
  neededSalesPerWeek: number | null;
  tiedCapital: number;
  unitsInStock: number;
};

export type Report = { periods: Period[]; kpis: Kpis };

const DAY_MS = 86_400_000;
const parseDay = (day: string) => new Date(`${day}T00:00:00Z`);
const formatDay = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (day: string, n: number) => formatDay(new Date(parseDay(day).getTime() + n * DAY_MS));
const mondayOf = (day: string) => addDays(day, -((parseDay(day).getUTCDay() + 6) % 7));

/** ISO week of the Monday `weekStart` (the year and week number of its Thursday). */
export function isoWeek(weekStart: string): { year: number; week: number; label: string } {
  const thursday = parseDay(addDays(mondayOf(weekStart), 3));
  const year = thursday.getUTCFullYear();
  const dayOfYear = Math.round((thursday.getTime() - Date.UTC(year, 0, 1)) / DAY_MS);
  const week = Math.floor(dayOfYear / 7) + 1;
  return { year, week, label: `KW ${week} (${year})` };
}

/** YYYY-MM of the Thursday of that KW (as the sheet assigns a week to a month). */
export const monthOfWeek = (weekStart: string): string => addDays(mondayOf(weekStart), 3).slice(0, 7);

const COUNTING_STATUS: SaleStatus[] = ['paid', 'ordered', 'port', 'dealer', 'delivered'];

/** Paid or further, approval none or approved. Reserved (also expired), onHold and rejected sales do not count. */
export const saleCounts = (s: { status: SaleStatus; approval: Approval }): boolean =>
  COUNTING_STATUS.includes(s.status) && (s.approval === 'none' || s.approval === 'approved');

/** The day a sale counts in: when it was paid, else (imported or older sales) when it was made. */
export const saleDay = (s: { paidAt: string | null; createdAt: string }): string =>
  berlinDay(new Date(s.paidAt ?? s.createdAt));

const rohertrag = (s: { salePrice: number; costPrice: number }) => s.salePrice - s.costPrice;

/** Spread `total` over `weights` (>= 0) in proportion, in whole units that sum exactly (largest remainder). */
function spread(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const w = sum > 0 ? weights : weights.map(() => 1);
  const wSum = sum > 0 ? sum : weights.length;
  const parts = w.map((x) => Math.floor((total * x) / wSum));
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = w.map((x, i) => ({ i, rest: (total * x) % wSum })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    parts[i] += 1;
    left -= 1;
  }
  return parts;
}

/**
 * Provision of every counted sale. A sale settled by a payout that has Provision lines gets its share of that
 * payout's Provision total, by Rohertrag (what was not handed out of the pool is not a cost). Any other sale
 * (open, or settled by an import payout without Provision lines) costs the rate of its KW (25 % unless changed)
 * of its Rohertrag, unrounded.
 * The map holds counted sales only.
 */
export function provisionBySale(
  sales: ReportSale[],
  payouts: ReportPayout[],
  rates: ProvisionRates = [],
): Map<number, number> {
  const handedOut = new Map<number, number>();
  for (const p of payouts) {
    const lines = p.lines.filter((l) => l.kind === 'provision');
    if (lines.length > 0)
      handedOut.set(
        p.id,
        lines.reduce((sum, l) => sum + l.amount, 0),
      );
  }
  const result = new Map<number, number>();
  const settled = new Map<number, ReportSale[]>();
  for (const s of sales.filter(saleCounts)) {
    if (s.payoutId !== null && handedOut.has(s.payoutId)) {
      settled.set(s.payoutId, [...(settled.get(s.payoutId) ?? []), s]);
    } else {
      result.set(s.id, saleProvision(s, rates));
    }
  }
  for (const [payoutId, group] of settled) {
    const parts = spread(
      handedOut.get(payoutId)!,
      group.map((s) => Math.max(0, rohertrag(s))),
    );
    group.forEach((s, i) => {
      result.set(s.id, parts[i]);
    });
  }
  return result;
}

type Employment = { employedFrom: string | null; employedUntil: string | null };

/** Employed on any day of the KW starting `week` (a member who leaves on Thursday is in that whole week). */
export const employedInWeek = (m: Employment, week: string) =>
  (m.employedFrom === null || m.employedFrom <= addDays(week, 6)) &&
  (m.employedUntil === null || m.employedUntil >= week);

/** KW starts (from `from` up to the week of `upTo`) the member was employed in and has no base line for. */
export function baseWeeksDue(member: Employment, paidWeeks: Set<string>, upTo: string, from = REPORT_START): string[] {
  const due: string[] = [];
  for (let week = mondayOf(from); week <= upTo; week = addDays(week, 7)) {
    if (employedInWeek(member, week) && !paidWeeks.has(week)) due.push(week);
  }
  return due;
}

const MONTH_NAMES = [
  'Januar',
  'Februar',
  'März',
  'April',
  'Mai',
  'Juni',
  'Juli',
  'August',
  'September',
  'Oktober',
  'November',
  'Dezember',
];

const emptyByCategory = () =>
  Object.fromEntries(EXPENSE_CATEGORIES.map((c) => [c, 0])) as Record<ExpenseCategory, number>;

type PeriodScheme = {
  keyOfDay: (day: string) => string;
  keyOfWeek: (week: string) => string;
  keys: (today: string, from: string) => string[];
  bounds: (key: string) => { start: string; end: string; label: string };
};

const WEEKS: PeriodScheme = {
  keyOfDay: mondayOf,
  keyOfWeek: (week) => week,
  keys(today, from) {
    const keys: string[] = [];
    for (let week = from; week <= today; week = addDays(week, 7)) keys.push(week);
    return keys;
  },
  bounds: (key) => ({ start: key, end: addDays(key, 6), label: isoWeek(key).label }),
};

const MONTHS: PeriodScheme = {
  keyOfDay: (day) => day.slice(0, 7),
  keyOfWeek: monthOfWeek,
  keys(today, from) {
    const keys: string[] = [];
    if (today < from) return keys;
    const last = today.slice(0, 7);
    for (let [y, m] = from.slice(0, 7).split('-').map(Number); `${y}-${String(m).padStart(2, '0')}` <= last; ) {
      keys.push(`${y}-${String(m).padStart(2, '0')}`);
      m += 1;
      if (m > 12) {
        y += 1;
        m = 1;
      }
    }
    return keys;
  },
  bounds(key) {
    const [y, m] = key.split('-').map(Number);
    const end = formatDay(new Date(Date.UTC(y, m, 0)));
    return { start: `${key}-01`, end, label: `${MONTH_NAMES[m - 1]} ${y}` };
  },
};

type Totals = {
  revenue: number;
  cost: number;
  sales: number;
  provision: number;
  base: number;
  bonus: number;
  expenses: number;
};

/** Money figures of the given KW starts only (no history limit), used by the Kennzahlen. */
function weekTotals(input: ReportInput, weeks: Set<string>): Totals {
  const provisions = provisionBySale(input.sales, input.payouts, input.provisionRates);
  const t: Totals = { revenue: 0, cost: 0, sales: 0, provision: 0, base: 0, bonus: 0, expenses: 0 };
  for (const s of input.sales) {
    if (!saleCounts(s) || !weeks.has(mondayOf(saleDay(s)))) continue;
    t.revenue += s.salePrice;
    t.cost += s.costPrice;
    t.sales += 1;
    t.provision += provisions.get(s.id) ?? 0;
  }
  for (const p of input.payouts) {
    for (const l of p.lines) {
      if (l.kind === 'base' && weeks.has(mondayOf(l.weekStart))) t.base += l.amount;
      if (l.kind === 'bonus' && weeks.has(mondayOf(p.weekStart))) t.bonus += l.amount;
    }
  }
  for (const e of input.expenses) {
    if (e.status !== 'rejected' && weeks.has(mondayOf(e.day))) t.expenses += e.amount;
  }
  return t;
}

function kpis(input: ReportInput, today: string, from: string): Kpis {
  const thisWeek = mondayOf(today);
  // The last full KW, but none before the start of the Auswertung (fewer than 4 divide by their count).
  const weeks = new Set(
    Array.from({ length: KPI_WEEKS }, (_, i) => addDays(thisWeek, -7 * (i + 1))).filter((week) => week >= from),
  );
  const n = weeks.size;
  const t = weekTotals(input, weeks);
  const gross = t.revenue - t.cost;
  const grossPerCar = t.sales > 0 ? gross / t.sales : null;
  const weeklyCosts = n > 0 ? (t.base + t.bonus + t.expenses) / n : 0;
  return {
    grossPerCar,
    avgSalesPerWeek: n > 0 ? t.sales / n : null,
    neededSalesPerWeek:
      grossPerCar !== null && grossPerCar > 0 ? Math.ceil(weeklyCosts / (grossPerCar * NEEDED_SALES_FACTOR)) : null,
    tiedCapital: input.freeUnits.reduce((sum, u) => sum + u.costPrice, 0),
    unitsInStock: input.freeUnits.length,
  };
}

/** Grundgehalt expected for a KW: the rates of everyone employed on any day of it. */
function estimatedBase(input: ReportInput, week: string): number {
  return input.members
    .filter((m) => !(m.deleted && m.employedUntil === null) && employedInWeek(m, week))
    .reduce((sum, m) => sum + input.rates[m.rank], 0);
}

/**
 * The result per KW or month, newest first, from `input.from` up to the period containing `today` (a Berlin day);
 * nothing before `from` counts (a month view starting mid-month holds only the days from `from`), and none before
 * `from` is reached. Sales count in the day they were paid; Provision per period is rounded down to 100.
 */
export function buildReport(input: ReportInput, by: 'week' | 'month', today: string): Report {
  const scheme = by === 'week' ? WEEKS : MONTHS;
  const from = mondayOf(input.from);
  const keys = scheme.keys(today, from);
  const acc = new Map<
    string,
    {
      revenue: number;
      cost: number;
      provision: number;
      base: number;
      bonus: number;
      baseEstimated: boolean;
      expenses: number;
      sales: number;
      sellers: Map<string, number>;
      byCategory: Record<ExpenseCategory, number>;
    }
  >(
    keys.map((key) => [
      key,
      {
        revenue: 0,
        cost: 0,
        provision: 0,
        base: 0,
        bonus: 0,
        baseEstimated: false,
        expenses: 0,
        sales: 0,
        sellers: new Map(),
        byCategory: emptyByCategory(),
      },
    ]),
  );

  const provisions = provisionBySale(input.sales, input.payouts, input.provisionRates);
  for (const s of input.sales) {
    if (!saleCounts(s) || saleDay(s) < from) continue;
    const a = acc.get(scheme.keyOfDay(saleDay(s)));
    if (!a) continue;
    a.revenue += s.salePrice;
    a.cost += s.costPrice;
    a.provision += provisions.get(s.id) ?? 0;
    a.sales += 1;
    a.sellers.set(s.seller, (a.sellers.get(s.seller) ?? 0) + 1);
  }

  const baseWeeks = new Set<string>();
  for (const p of input.payouts) {
    for (const l of p.lines) {
      if (l.kind === 'base') {
        baseWeeks.add(mondayOf(l.weekStart));
        if (mondayOf(l.weekStart) < from) continue;
        const a = acc.get(scheme.keyOfWeek(mondayOf(l.weekStart)));
        if (a) a.base += l.amount;
      } else if (l.kind === 'bonus' && mondayOf(p.weekStart) >= from) {
        const a = acc.get(scheme.keyOfWeek(mondayOf(p.weekStart)));
        if (a) a.bonus += l.amount;
      }
    }
  }

  const thisWeek = mondayOf(today);
  if (thisWeek >= from && !baseWeeks.has(thisWeek)) {
    const a = acc.get(scheme.keyOfWeek(thisWeek));
    if (a) {
      a.base += estimatedBase(input, thisWeek);
      a.baseEstimated = true;
    }
  }

  for (const e of input.expenses) {
    if (e.status === 'rejected' || e.day < from) continue;
    const a = acc.get(scheme.keyOfDay(e.day));
    if (!a) continue;
    a.expenses += e.amount;
    a.byCategory[e.category] += e.amount;
  }

  let cumulative = 0;
  const periods = keys.map((key): Period => {
    const a = acc.get(key)!;
    const { start, end, label } = scheme.bounds(key);
    const gross = a.revenue - a.cost;
    const provision = Math.max(0, floor100(a.provision));
    const result = gross - provision - a.base - a.bonus - a.expenses;
    cumulative += result;
    return {
      key,
      label,
      start,
      end,
      running: start <= today && today <= end,
      revenue: a.revenue,
      cost: a.cost,
      gross,
      grossPct: a.revenue > 0 ? gross / a.revenue : 0,
      provision,
      base: a.base,
      bonus: a.bonus,
      baseEstimated: a.baseEstimated,
      expenses: a.expenses,
      result,
      resultPct: a.revenue > 0 ? result / a.revenue : 0,
      cumulative,
      sales: a.sales,
      bySeller: [...a.sellers]
        .map(([name, count]) => ({ name, count }))
        .sort((x, y) => y.count - x.count || x.name.localeCompare(y.name, 'de')),
      expensesByCategory: a.byCategory,
    };
  });

  return { periods: periods.reverse(), kpis: kpis(input, today, from) };
}
