// Pure helpers of the Spesen page (tiles, filters). No browser globals: test/expenses-web.test.ts runs them in Node.
import { berlinDay, weekStart } from '../../../src/domain/rules.ts';
import type { Expense } from './api.ts';
import { isoWeek } from './format.ts';
import { addWeeks } from './weeks.ts';

/** The first day Spesen can be entered for (as the API). */
export const EXPENSES_FROM = '2026-11-09';

export const EXPENSE_STATUS_LABEL: Record<Expense['status'], string> = {
  company: 'Firmenkasse',
  open: 'Offen',
  reimbursed: 'Erstattet',
  rejected: 'Abgelehnt',
};

/** "KW 53 (2026)" for a Monday (the ISO year is the one of its Thursday). */
export function kwLabel(monday: string): string {
  const year = new Date(`${monday}T00:00:00Z`);
  year.setUTCDate(year.getUTCDate() + 3);
  return `KW ${isoWeek(monday)} (${year.getUTCFullYear()})`;
}

export interface ExpenseTiles {
  week: number;
  month: number;
  /** Everything paid by a member and not refunded yet. */
  open: number;
  byCategoryThisMonth: { category: string; amount: number }[];
}

/** Costs of this Berlin week and month (rejected entries are no cost), the open sum, and the month by category. */
export function expenseTiles(list: Expense[], today: Date): ExpenseTiles {
  const from = weekStart(today);
  const to = addWeeks(from, 1);
  const month = berlinDay(today).slice(0, 7);
  const costs = list.filter((x) => x.status !== 'rejected');
  const sum = (items: Expense[]) => items.reduce((total, x) => total + x.amount, 0);
  const thisMonth = costs.filter((x) => x.day.startsWith(month));
  const byCategory = new Map<string, number>();
  for (const x of thisMonth) byCategory.set(x.category, (byCategory.get(x.category) ?? 0) + x.amount);
  return {
    week: sum(costs.filter((x) => x.day >= from && x.day < to)),
    month: sum(thisMonth),
    open: sum(list.filter((x) => x.status === 'open')),
    byCategoryThisMonth: [...byCategory]
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount),
  };
}

/** The filters as they stand in the address (plain strings). */
export interface ExpenseFilters {
  /** Monday of the KW, YYYY-MM-DD. */
  kw?: string;
  /** YYYY-MM. */
  monat?: string;
  kategorie?: string;
  /** A member's id, or "firma" for the Firmenkasse. */
  person?: string;
  status?: string;
}

export function filterExpenses(list: Expense[], f: ExpenseFilters): Expense[] {
  const end = f.kw ? addWeeks(f.kw, 1) : '';
  return list.filter(
    (x) =>
      (!f.kw || (x.day >= f.kw && x.day < end)) &&
      (!f.monat || x.day.startsWith(f.monat)) &&
      (!f.kategorie || x.category === f.kategorie) &&
      (!f.person || (f.person === 'firma' ? x.paidBy === null : String(x.paidBy?.id) === f.person)) &&
      (!f.status || x.status === f.status),
  );
}

/** A seller changes only their own entries while Offen or Abgelehnt; management everything. */
export function mayChange(x: Expense, management: boolean): boolean {
  return management || (x.mine && (x.status === 'open' || x.status === 'rejected'));
}

/** The Monday of the Berlin week a YYYY-MM-DD day lies in. */
export const mondayOf = (day: string): string => weekStart(new Date(`${day}T12:00:00Z`));
