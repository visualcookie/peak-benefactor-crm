import type { PayoutKind, Provision as ProvisionData } from '../lib/api.ts';
import { kwLabel } from '../lib/expenses.ts';
import { date, money } from '../lib/format.ts';
import { Empty } from '../ui/display.tsx';
import { PayoutIcon } from '../ui/icons.ts';
import { panel } from '../ui/styles.ts';

export const PAYOUT_KIND: Record<PayoutKind, string> = { base: 'Grundgehalt', provision: 'Provision', bonus: 'Bonus' };

/** The record of past payouts: the KW, the pool and every line per member. */
export function PayoutHistory({ history }: { history: NonNullable<ProvisionData['history']> }) {
  return (
    <section>
      <h2 className="mb-3 font-display text-2xl">Auszahlungen</h2>
      {history.length === 0 ? (
        <Empty text="Noch keine Auszahlungen." icon={PayoutIcon} />
      ) : (
        <ul className={`${panel} divide-y divide-white/[0.06]`}>
          {history.map((p) => {
            const perMember = new Map<number, typeof p.lines>();
            for (const l of p.lines) perMember.set(l.userId, [...(perMember.get(l.userId) ?? []), l]);
            return (
              <li key={p.id} className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-4 py-3 text-sm">
                <span className="w-24 tabular-nums text-white/60">{date(p.createdAt)}</span>
                <span className="w-36">{kwLabel(p.weekStart)}</span>
                <span className="w-32">
                  Topf <span className="tabular-nums text-gold">{money(p.pool)}</span>
                </span>
                <span className="min-w-0 flex-1 text-white/70">
                  {[...perMember].map(([userId, lines]) => (
                    <span key={userId} className="mr-4 inline-block">
                      {lines[0]?.name}:{' '}
                      {lines
                        .map((l) => {
                          const kw = l.kind === 'base' && l.weekStart !== p.weekStart ? ` ${kwLabel(l.weekStart)}` : '';
                          const note = l.note ? ` (${l.note})` : '';
                          return `${PAYOUT_KIND[l.kind]}${kw} ${money(l.amount)}${note}`;
                        })
                        .join(', ')}
                    </span>
                  ))}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
