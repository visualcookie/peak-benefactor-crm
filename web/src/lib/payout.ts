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

/**
 * One Grundgehalt field holds the sum of a member's due weeks; the API wants one base line per week.
 * Untouched, every week gets the rate. If the total was edited, the weeks before the last one keep the rate
 * (as far as the total reaches, in order, so no line is negative) and the last due week takes the rest.
 * The lines always add up to `total`.
 */
export function splitBase(dueWeeks: string[], rate: number, total: number): { weekStart: string; amount: number }[] {
  let rest = Math.max(0, Math.round(total));
  return dueWeeks.map((weekStart, i) => {
    const amount = i === dueWeeks.length - 1 ? rest : Math.min(rate, rest);
    rest -= amount;
    return { weekStart, amount };
  });
}

export interface PayoutRow {
  /** The Grundgehalt as it stands in the field (sum over the due weeks). */
  base: number;
  /** In the pool: gets a share of the Provision. */
  seller: boolean;
  userId: number;
}
export interface PayoutAmounts {
  base: number;
  provision: number;
  bonus: number;
  total: number;
}

/**
 * Per member: Grundgehalt, Provision (hand-set entries stay, the rest of `pool` is split among the other sellers;
 * pool 0 = "Topf auszahlen" off), Bonus and their sum.
 */
export function payoutTotals(
  members: PayoutRow[],
  entries: Record<number, Entry>,
  bonus: Record<number, number>,
  pool: number,
): { perMember: Record<number, PayoutAmounts>; total: number } {
  const sellers = members.filter((m) => m.seller).map((m) => m.userId);
  const fixed = Object.fromEntries(
    Object.entries(entries)
      .filter(([id]) => sellers.includes(Number(id)))
      .map(([id, e]) => [id, entryAmount(e, pool)]),
  );
  const provision = pool > 0 ? distribute(pool, sellers, fixed) : {};
  const perMember: Record<number, PayoutAmounts> = {};
  let total = 0;
  for (const m of members) {
    const row = { base: m.base, provision: provision[m.userId] ?? 0, bonus: bonus[m.userId] ?? 0, total: 0 };
    row.total = row.base + row.provision + row.bonus;
    perMember[m.userId] = row;
    total += row.total;
  }
  return { perMember, total };
}

/** The lines of a payout grouped per person: by account and name, since the one "Ehemalige" account holds many names. */
export function groupLines<T extends { userId: number; name: string }>(lines: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const l of lines) {
    const key = `${l.userId}|${l.name}`;
    groups.set(key, [...(groups.get(key) ?? []), l]);
  }
  return [...groups];
}
