import { Link } from 'react-router';
import type { Sale } from '../lib/api.ts';
import { api } from '../lib/api.ts';
import { APPROVAL, date, money } from '../lib/format.ts';
import { Button } from '../ui/Button.tsx';
import { Badge } from '../ui/display.tsx';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { row, table, td, th } from '../ui/styles.ts';
import { isClosed, SaleStatusCell } from './SaleStatus.tsx';

const APPROVAL_TONE = { none: 'neutral', pending: 'gold', approved: 'green', rejected: 'red' } as const;

/** Sales as a table. The customer name links to the customer page; the customer page itself hides that column. */
export function SalesTable({ sales, management, showSeller = true, showCustomer = true, showProfit = false }: {
  sales: Sale[]; management: boolean; showSeller?: boolean; showCustomer?: boolean; showProfit?: boolean;
}) {
  const { act, busy } = useAct();
  const confirm = useConfirm();

  const decide = (s: Sale, approval: 'approved' | 'rejected') =>
    act(() => api(`sales/${s.id}/approval`, 'PATCH', { approval }), approval === 'approved' ? 'Freigegeben.' : 'Abgelehnt.');
  const remove = async (s: Sale) => {
    if (await confirm('Verkauf löschen?', { danger: true, confirmLabel: 'Löschen' })) {
      await act(() => api(`sales/${s.id}`, 'DELETE'), 'Verkauf gelöscht.');
    }
  };

  return (
    <div className="overflow-x-auto">
      <table className={table}>
        <thead>
          <tr>
            <th className={th}>Datum</th>
            {showSeller && <th className={th}>Verkäufer</th>}
            {showCustomer && <th className={th}>Kunde</th>}
            <th className={th}>Fahrzeug</th>
            <th className={`${th} text-right`}>Preis</th>
            {showProfit && <th className={`${th} text-right`}>Gewinn</th>}
            <th className={th}>Status</th>
            <th className={th}>Freigabe</th>
            {management && <th className={th}><span className="sr-only">Aktionen</span></th>}
          </tr>
        </thead>
        <tbody>
          {sales.map((s) => {
            // Rejected or run out: faded, the price struck through. The status chip stays clear and usable.
            const closed = isClosed(s);
            const cell = `${td} transition-opacity ${closed ? 'opacity-40 group-hover:opacity-70' : ''}`;
            return (
            <tr key={s.id} className={`${row} group`}>
              <td className={`${cell} whitespace-nowrap text-white/60 tabular-nums`}>{date(s.createdAt)}</td>
              {showSeller && <td className={cell}>{s.sellerName}</td>}
              {showCustomer && <td className={cell}>
                <div>
                  {s.customerId
                    ? <Link to={`/kunden/${s.customerId}`} className="underline-offset-4 hover:text-gold hover:underline">{s.customerName}</Link>
                    : s.customerName}
                </div>
                {s.phone && <div className="text-xs text-white/40">{s.phone}</div>}
              </td>}
              <td className={cell}>
                {s.carName}
                {/* Registered at the dealer (Am Autohaus) or delivered: the car's Kennzeichen. */}
                {s.plate && (
                  <span className="ml-2 rounded-[3px] border border-white/15 bg-white/[0.04] px-1.5 py-px font-mono text-[11px] tracking-wider text-white/75">
                    {s.plate}
                  </span>
                )}
                {s.restock && <span className="ml-2 rounded-full border border-red-400/30 px-1.5 text-[10px] uppercase tracking-wider text-red-200/80">Restock</span>}
              </td>
              <td className={`${cell} whitespace-nowrap text-right tabular-nums ${closed ? 'line-through decoration-white/40' : ''}`}>
                {money(s.salePrice)}
              </td>
              {showProfit && (
                <td className={`${cell} whitespace-nowrap text-right tabular-nums ${s.salePrice - s.costPrice < 0 ? 'text-red-300' : 'text-white/70'}`}>
                  {money(s.salePrice - s.costPrice)}
                </td>
              )}
              <td className={td}>
                <SaleStatusCell sale={s} management={management} />
              </td>
              <td className={td}>
                {s.approval !== 'none' && <Badge tone={APPROVAL_TONE[s.approval]}>{APPROVAL[s.approval]}</Badge>}
                {s.approvalReason && <div className="mt-1 max-w-[16rem] text-xs text-white/40">{s.approvalReason}</div>}
              </td>
              {management && (
                <td className={`${td} text-right`}>
                  <div className="flex justify-end gap-1.5">
                    {s.approval === 'pending' && (
                      <>
                        <Button size="sm" disabled={busy} onClick={() => decide(s, 'approved')}>Freigeben</Button>
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => decide(s, 'rejected')}>Ablehnen</Button>
                      </>
                    )}
                    {!s.payoutId && <Button size="sm" variant="danger" disabled={busy} onClick={() => remove(s)}>Löschen</Button>}
                  </div>
                </td>
              )}
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
