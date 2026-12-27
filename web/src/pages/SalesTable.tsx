import { Link } from '@tanstack/react-router';
import { Fragment, type ReactNode, useEffect, useRef, useState } from 'react';
import type { Sale } from '../lib/api.ts';
import { api } from '../lib/api.ts';
import { APPROVAL, date, money, VAN_REFUND } from '../lib/format.ts';
import { deliveryDue } from '../lib/weeks.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, DeletedBadge } from '../ui/display.tsx';
import { CancelIcon, CheckIcon, DeleteIcon } from '../ui/icons.ts';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { row, table, td, th } from '../ui/styles.ts';
import { isClosed, SaleStatusCell } from './SaleStatus.tsx';

const APPROVAL_TONE = { none: 'neutral', pending: 'gold', approved: 'green', rejected: 'red' } as const;

/** YYYY-MM-DD → DD.MM.YYYY */
const dayText = (day: string) => day.split('-').reverse().join('.');

/**
 * Sales as a table. The customer name links to the customer page; the customer page itself hides that column.
 * `highlightId`: a sale just saved; its row pulses gold for about 3 s and is scrolled into view once.
 */
export function SalesTable({
  sales,
  management,
  showSeller = true,
  showCustomer = true,
  showProfit = false,
  highlightId,
}: {
  sales: Sale[];
  management: boolean;
  showSeller?: boolean;
  showCustomer?: boolean;
  showProfit?: boolean;
  highlightId?: number;
}) {
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const highlighted = useRef<HTMLTableRowElement>(null);
  const scrolled = useRef<number | undefined>(undefined);
  /** The highlighted sale whose pulse has run out. */
  const [faded, setFaded] = useState<number>();
  // Runs after each render, so it also catches the row appearing once the sales have loaded.
  useEffect(() => {
    if (highlightId === undefined || scrolled.current === highlightId || !highlighted.current) return;
    scrolled.current = highlightId;
    highlighted.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const id = highlightId;
    setTimeout(() => setFaded(id), 3000);
  });

  const decide = (s: Sale, approval: 'approved' | 'rejected') =>
    act(
      () => api(`sales/${s.id}/approval`, 'PATCH', { approval }),
      approval === 'approved' ? 'Freigegeben.' : 'Abgelehnt.',
    );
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
            {management && (
              <th className={th}>
                <span className="sr-only">Aktionen</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {sales.map((s) => {
            // Rejected or run out: faded, the price struck through. The status chip stays clear and usable.
            const closed = isClosed(s);
            const cell = `${td} transition-opacity ${closed ? 'opacity-40 group-hover:opacity-70' : ''}`;
            const due = deliveryDue(s);
            const isNew = s.id === highlightId && faded !== highlightId;
            return (
              <tr
                key={s.id}
                ref={isNew ? highlighted : undefined}
                className={`${row} group ${isNew ? 'animate-[pulse_1s_ease-in-out_3] bg-gold/15 ring-1 ring-inset ring-gold/60' : ''}`}
              >
                <td className={`${cell} whitespace-nowrap text-white/60 tabular-nums`}>{date(s.createdAt)}</td>
                {showSeller && (
                  <td className={cell}>
                    {s.sellerName}
                    {s.sellerDeleted && <DeletedBadge />}
                  </td>
                )}
                {showCustomer && (
                  <td className={cell}>
                    <div>
                      {s.customerId ? (
                        <Link
                          to="/kunden/$id"
                          params={{ id: String(s.customerId) }}
                          className="underline-offset-4 hover:text-gold hover:underline"
                        >
                          {s.customerName}
                        </Link>
                      ) : (
                        s.customerName
                      )}
                    </div>
                    {s.phone && <div className="text-xs text-white/40">{s.phone}</div>}
                  </td>
                )}
                <td className={cell}>
                  {s.carName}
                  {/* Registered at the dealer (Am Autohaus) or delivered: the car's Kennzeichen. */}
                  {s.plate && (
                    <span className="ml-2 rounded-[3px] border border-white/15 bg-white/[0.04] px-1.5 py-px font-mono text-[11px] tracking-wider text-white/75">
                      {s.plate}
                    </span>
                  )}
                  {/* The details as one quiet line: Restock (red), mit Panel, Katalog (VK Katalog, delivered within 7 days), the delivery date. */}
                  <CarDetails
                    parts={[
                      s.restock && <span className="text-red-200/80">Restock</span>,
                      s.panel && 'mit Panel',
                      s.catalogOrder && 'Katalog',
                      due && `Lieferung bis ${dayText(due)}`,
                    ]}
                  />
                </td>
                <td
                  className={`${cell} whitespace-nowrap text-right tabular-nums ${closed ? 'line-through decoration-white/40' : ''}`}
                >
                  {money(s.salePrice)}
                </td>
                {showProfit && (
                  <td
                    className={`${cell} whitespace-nowrap text-right tabular-nums ${s.salePrice - s.costPrice < 0 ? 'text-red-300' : 'text-white/70'}`}
                  >
                    {money(s.salePrice - s.costPrice)}
                  </td>
                )}
                <td className={td}>
                  <SaleStatusCell sale={s} management={management} />
                </td>
                <td className={td}>
                  {s.approval !== 'none' && <Badge tone={APPROVAL_TONE[s.approval]}>{APPROVAL[s.approval]}</Badge>}
                  {s.approvalReason && (
                    <div className="mt-1 max-w-[16rem] text-xs text-white/40">{s.approvalReason}</div>
                  )}
                  {s.status === 'onHold' && s.approval === 'rejected' && (
                    <div className="mt-1 max-w-[16rem] text-xs text-red-200">{VAN_REFUND}</div>
                  )}
                </td>
                {management && (
                  <td className={`${td} text-right`}>
                    <div className="flex justify-end gap-1.5">
                      {s.approval === 'pending' && (
                        <>
                          <Button size="sm" icon={CheckIcon} disabled={busy} onClick={() => decide(s, 'approved')}>
                            Freigeben
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            icon={CancelIcon}
                            disabled={busy}
                            onClick={() => decide(s, 'rejected')}
                          >
                            Ablehnen
                          </Button>
                        </>
                      )}
                      {!s.payoutId && (
                        <Button size="sm" variant="danger" icon={DeleteIcon} disabled={busy} onClick={() => remove(s)}>
                          Löschen
                        </Button>
                      )}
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

/** Small facts under the car name, separated by dots; nothing when there are none. */
function CarDetails({ parts }: { parts: (ReactNode | false | null | undefined)[] }) {
  const shown = parts.filter(Boolean);
  if (shown.length === 0) return null;
  return (
    <div className="text-xs tabular-nums text-white/45">
      {shown.map((p, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed, ordered list
        <Fragment key={i}>
          {i > 0 && <span className="px-1 text-white/25">·</span>}
          {p}
        </Fragment>
      ))}
    </div>
  );
}
