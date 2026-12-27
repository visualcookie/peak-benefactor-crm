// Pure week helpers for the Dashboard. No browser globals: test/weeks.test.ts runs them in Node.
import { berlinDay, type SaleStatus } from '../../../src/domain/rules.ts';

/** Days added to a YYYY-MM-DD date, as calendar arithmetic in UTC. */
function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The Monday `n` weeks after (or before, if negative) the Monday `weekStart`. */
export const addWeeks = (weekStart: string, n: number) => addDays(weekStart, 7 * n);

/** Whether the Berlin day of `createdAt` lies in the week Monday `weekStart` to Sunday. */
export function inWeek(createdAt: string, weekStart: string): boolean {
  const day = berlinDay(new Date(createdAt));
  return day >= weekStart && day <= addDays(weekStart, 6);
}

/** A catalogue order arrives at the port within 7 days. */
export const CATALOG_DELIVERY_DAYS = 7;

/**
 * The day a catalogue order arrives at the port (its Berlin day + 7, YYYY-MM-DD). Only while it is
 * paid or ordered: null while still reserved and once it is at the port or later. Vans are no catalogue
 * order (management orders them manually with the server support): they get no date.
 */
export function deliveryDue(sale: { createdAt: string; catalogOrder: boolean; status: SaleStatus }): string | null {
  if (!sale.catalogOrder || (sale.status !== 'paid' && sale.status !== 'ordered')) return null;
  return addDays(berlinDay(new Date(sale.createdAt)), CATALOG_DELIVERY_DAYS);
}

/** The Monday `current` and the `before` Mondays preceding it, newest first, none earlier than `from`. */
export function recentWeeks(current: string, before: number, from: string): string[] {
  return Array.from({ length: before + 1 }, (_, i) => addWeeks(current, -i)).filter((w) => w >= from);
}
