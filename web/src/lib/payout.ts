import { floor100 } from '../../../src/domain/rules.ts';

export type Unit = '$' | '%';
/** A share typed in by hand, in the unit it was typed in (null = field cleared, counts as 0). */
export interface Entry {
  unit: Unit;
  value: number | null;
}

/** A hand-set share in $: percent of the pool rounds down to 100 $ like the backend; never negative. */
export const entryAmount = (e: Entry, pool: number) =>
  Math.max(0, e.unit === '%' ? floor100((pool * (e.value ?? 0)) / 100) : Math.round(e.value ?? 0));

/**
 * Shares set by hand stay as they are; the rest of the pool (pool minus those) is split equally
 * among the other rows, rounded down to 100 $ and never below 0.
 */
export function distribute(pool: number, userIds: number[], fixed: Record<number, number>): Record<number, number> {
  const open = userIds.filter((id) => fixed[id] === undefined);
  const rest = Math.max(0, pool - userIds.reduce((sum, id) => sum + (fixed[id] ?? 0), 0));
  const each = open.length ? floor100(rest / open.length) : 0;
  return Object.fromEntries(userIds.map((id) => [id, fixed[id] ?? each]));
}

/** Share of the pool in percent, one decimal. */
export const percentOf = (amount: number, pool: number) => (pool > 0 ? Math.round((amount / pool) * 1000) / 10 : 0);
