import { Fragment, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useApi, type Customer, type CustomerDetail } from '../lib/api.ts';
import { date, money } from '../lib/format.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty, ErrorState, Loading, PageHeader } from '../ui/display.tsx';
import { SearchInput } from '../ui/fields.tsx';
import { panel, row, table, td, th } from '../ui/styles.ts';
import { CustomerSales, DeleteCustomerButton, EditDialog } from './CustomerParts.tsx';

type Key = 'name' | 'phone' | 'purchases' | 'revenue' | 'profit' | 'avgDiscount' | 'lastPurchase';
interface Sort { key: Key; desc: boolean }

const COLUMNS: { key: Key; label: string; numeric?: boolean }[] = [
  { key: 'name', label: 'Kunde' },
  { key: 'phone', label: 'Telefon' },
  { key: 'purchases', label: 'Käufe', numeric: true },
  { key: 'revenue', label: 'Umsatz', numeric: true },
  { key: 'profit', label: 'Gewinn', numeric: true },
  { key: 'avgDiscount', label: 'Ø Rabatt', numeric: true },
  { key: 'lastPurchase', label: 'Letzter Kauf' },
];

/** Customers without a value (no purchase yet) go last in both directions. */
function compare(a: Customer, b: Customer, { key, desc }: Sort) {
  const x = a[key];
  const y = b[key];
  if (x === null || x === '') return y === null || y === '' ? 0 : 1;
  if (y === null || y === '') return -1;
  const order = typeof x === 'number' ? x - (y as number) : String(x).localeCompare(String(y), 'de');
  return desc ? -order : order;
}

/**
 * All customers, searchable by name, phone or Kennzeichen, sorted by a click on a column header.
 * A row opens in place with the customer's cars; the separate page is for links from Verkäufe.
 */
export function Customers() {
  const { data, error, loading } = useApi<Customer[]>('customers');
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState('');
  const [sort, setSort] = useState<Sort>({ key: 'lastPurchase', desc: true });
  const openId = Number(params.get('kunde')) || null;

  const shown = useMemo(() => {
    const q = text.trim().toLowerCase();
    return (data ?? [])
      .filter((c) => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q)
        || c.plates.some((p) => p.toLowerCase().includes(q)))
      .sort((a, b) => compare(a, b, sort) || a.name.localeCompare(b.name, 'de'));
  }, [data, text, sort]);

  /** A click on the active column reverses it; another column starts with names A–Z, numbers and dates high first. */
  const sortBy = (key: Key) => setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'name' && key !== 'phone' }));
  const toggle = (id: number) => setParams((p) => {
    const next = new URLSearchParams(p);
    if (openId === id) next.delete('kunde'); else next.set('kunde', String(id));
    return next;
  }, { replace: true });

  return (
    <>
      <PageHeader title="Kunden" subtitle={data ? `${data.length} Kunden` : undefined} />
      <div className="mb-6 max-w-md">
        <SearchInput autoFocus value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Name, Telefon oder Kennzeichen …" aria-label="Kunden suchen" />
      </div>
      {error ? <ErrorState text={error} />
        : loading || !data ? <Loading />
        : shown.length === 0 ? <Empty text={text ? 'Keine Treffer.' : 'Noch keine Kunden. Sie entstehen mit dem ersten Verkauf.'} />
        : (
          <section className={`${panel} overflow-x-auto`}>
            <table className={table}>
              <thead>
                <tr>
                  {COLUMNS.map((col) => {
                    const active = sort.key === col.key;
                    return (
                      <th key={col.key} className={`${th} ${col.numeric ? 'text-right' : ''}`}
                        aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
                        <button type="button" onClick={() => sortBy(col.key)}
                          className={`inline-flex items-center gap-1 uppercase tracking-[inherit] transition hover:text-white ${
                            active ? 'text-gold' : ''} ${col.numeric ? 'flex-row-reverse' : ''}`}>
                          {col.label}
                          <span aria-hidden className={`text-[9px] ${active ? '' : 'opacity-0'}`}>{active && !sort.desc ? '▲' : '▼'}</span>
                        </button>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {shown.map((c) => {
                  const open = openId === c.id;
                  return (
                    <Fragment key={c.id}>
                      <tr className={`${row} cursor-pointer ${open ? 'bg-white/[0.04]' : ''}`} onClick={() => toggle(c.id)}>
                        <td className={td}>
                          <button type="button" aria-expanded={open} aria-controls={`kunde-${c.id}`}
                            onClick={(e) => { e.stopPropagation(); toggle(c.id); }}
                            className="flex items-center gap-2 text-left text-white hover:text-gold focus-visible:outline-2 focus-visible:outline-gold">
                            <span aria-hidden className={`text-[10px] text-white/40 transition ${open ? 'rotate-90' : ''}`}>▶</span>
                            {c.name}
                          </button>
                          {c.note && !open && <div className="ml-[18px] max-w-[18rem] truncate text-xs text-white/40">{c.note}</div>}
                        </td>
                        <td className={`${td} tabular-nums text-white/70`}>{c.phone || '–'}</td>
                        <td className={`${td} text-right tabular-nums`}>
                          {c.purchases}
                          {c.reserved > 0 && <span className="ml-1.5 text-xs text-violet-300" title="Offene Reservierung">+{c.reserved}</span>}
                        </td>
                        <td className={`${td} text-right tabular-nums`}>{money(c.revenue)}</td>
                        <td className={`${td} text-right tabular-nums text-white/70`}>{money(c.profit)}</td>
                        <td className={`${td} text-right tabular-nums text-white/70`}>
                          {c.avgDiscount === null ? '–' : `${c.avgDiscount.toLocaleString('de-DE')} %`}
                        </td>
                        <td className={`${td} tabular-nums text-white/60`}>{c.lastPurchase ? date(c.lastPurchase) : '–'}</td>
                      </tr>
                      {open && (
                        <tr id={`kunde-${c.id}`}>
                          <td colSpan={COLUMNS.length} className="border-b border-white/[0.06] bg-black/20 px-3 py-4">
                            <CustomerPanel id={c.id} onDeleted={() => toggle(c.id)} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}
    </>
  );
}

/** The opened row: note, the customer's cars, editing and a link to the separate page. */
function CustomerPanel({ id, onDeleted }: { id: number; onDeleted: () => void }) {
  const { user } = useSession();
  const { data, error, loading } = useApi<CustomerDetail>(`customers/${id}`);
  const [editing, setEditing] = useState(false);
  if (error) return <ErrorState text={error} />;
  if (loading || !data) return <Loading />;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-sm text-white/70">{data.note || <span className="text-white/35">Keine Notiz.</span>}</p>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>Bearbeiten</Button>
          {isManagement(user) && <DeleteCustomerButton customer={data} onDeleted={onDeleted} />}
          <Link to={`/kunden/${id}`} className="rounded-full px-3 py-1.5 text-xs text-white/60 transition hover:bg-white/[0.06] hover:text-white">
            Seite ↗
          </Link>
        </div>
      </div>
      <div className="overflow-hidden rounded-[4px] border border-white/10">
        <CustomerSales customer={data} management={isManagement(user)} />
      </div>
      {editing && <EditDialog customer={data} onClose={() => setEditing(false)} />}
    </div>
  );
}
