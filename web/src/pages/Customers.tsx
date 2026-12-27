import { useQuery } from '@tanstack/react-query';
import { Fragment, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { phoneLooksWrong } from '../../../src/domain/rules.ts';
import { type Customer, type CustomerDetail } from '../lib/api.ts';
import { findDuplicates } from '../lib/duplicates.ts';
import { date, money } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { Empty, ErrorState, Loading, PageHeader, Segmented } from '../ui/display.tsx';
import { SearchInput } from '../ui/fields.tsx';
import { CustomersIcon, EditIcon, SearchIcon } from '../ui/icons.ts';
import { panel, row, table, td, th } from '../ui/styles.ts';
import { CustomerSales, DeleteCustomerButton, EditDialog } from './CustomerParts.tsx';

type Key = 'name' | 'phone' | 'purchases' | 'revenue' | 'profit' | 'avgDiscount' | 'lastPurchase';
interface Sort {
  key: Key;
  desc: boolean;
}

const COLUMNS: { key: Key; label: string; numeric?: boolean }[] = [
  { key: 'name', label: 'Kunde' },
  { key: 'phone', label: 'Telefon' },
  { key: 'purchases', label: 'Käufe', numeric: true },
  { key: 'revenue', label: 'Umsatz', numeric: true },
  { key: 'profit', label: 'Gewinn', numeric: true },
  { key: 'avgDiscount', label: 'Ø Rabatt', numeric: true },
  { key: 'lastPurchase', label: 'Letzter Kauf' },
];

/** Management only: clients without any sale, and possible duplicates to merge. */
type Filter = 'all' | 'empty' | 'duplicates';

/**
 * No sale at all, not even a reservation. Many come from the Merkliste only: the row shows its "Merkliste"
 * tag, and deleting such a client warns that the entry goes too.
 */
const isEmpty = (c: Customer) => c.saleCount === 0;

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
  const { user } = useSession();
  const management = isManagement(user);
  const { data, error, isLoading } = useQuery(apiQuery<Customer[]>('customers'));
  const [filter, setFilter] = useState<Filter>('all');
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState('');
  const [sort, setSort] = useState<Sort>({ key: 'lastPurchase', desc: true });
  const openId = Number(params.get('kunde')) || null;

  const duplicates = useMemo(() => {
    const byId = new Map((data ?? []).map((c) => [c.id, c]));
    return findDuplicates(data ?? []).map((ids) => ids.map((id) => byId.get(id)!));
  }, [data]);
  const active = management ? filter : 'all';

  /** The rows in groups: one group, or one per possible duplicate (shown whole when one member matches). */
  const groups = useMemo(() => {
    const q = text.trim().toLowerCase();
    const qd = q.replace(/\D/g, '');
    const matches = (c: Customer) =>
      !q ||
      c.name.toLowerCase().includes(q) ||
      c.phone.includes(q) ||
      (qd.length >= 3 && c.phone.replace(/\D/g, '').includes(qd)) ||
      c.plates.some((p) => p.toLowerCase().includes(q));
    const sorted = (list: Customer[]) =>
      [...list].sort((a, b) => compare(a, b, sort) || a.name.localeCompare(b.name, 'de'));
    if (active === 'duplicates') return duplicates.filter((g) => g.some(matches)).map(sorted);
    const list = (data ?? []).filter((c) => matches(c) && (active !== 'empty' || isEmpty(c)));
    return list.length ? [sorted(list)] : [];
  }, [data, duplicates, text, sort, active]);

  /** A click on the active column reverses it; another column starts with names A–Z, numbers and dates high first. */
  const sortBy = (key: Key) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== 'name' && key !== 'phone' }));
  const toggle = (id: number) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (openId === id) next.delete('kunde');
        else next.set('kunde', String(id));
        return next;
      },
      { replace: true },
    );

  return (
    <>
      <PageHeader title="Kunden" subtitle={data ? `${data.length} Kunden` : undefined} />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <SearchInput
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="w-full max-w-md"
          placeholder="Name, Telefon oder Kennzeichen …"
          aria-label="Kunden suchen"
        />
        {management && data && (
          <Segmented
            label="Kunden filtern"
            value={filter}
            onValueChange={setFilter}
            options={[
              { value: 'all', label: 'Alle' },
              { value: 'empty', label: 'Ohne Käufe', count: data.filter(isEmpty).length },
              { value: 'duplicates', label: 'Mögliche Duplikate', count: duplicates.length },
            ]}
          />
        )}
      </div>
      {error ? (
        <ErrorState text={error.message} />
      ) : isLoading || !data ? (
        <Loading />
      ) : groups.length === 0 ? (
        <Empty
          icon={text ? SearchIcon : CustomersIcon}
          text={
            text
              ? 'Keine Treffer.'
              : active === 'empty'
                ? 'Jeder Kunde hat mindestens einen Verkauf.'
                : active === 'duplicates'
                  ? 'Keine möglichen Duplikate.'
                  : 'Noch keine Kunden. Sie entstehen mit dem ersten Verkauf.'
          }
        />
      ) : (
        <section className={`${panel} overflow-x-auto`}>
          <table className={table}>
            <thead>
              <tr>
                {COLUMNS.map((col) => {
                  const sorted = sort.key === col.key;
                  return (
                    <th
                      key={col.key}
                      className={`${th} ${col.numeric ? 'text-right' : ''}`}
                      aria-sort={sorted ? (sort.desc ? 'descending' : 'ascending') : 'none'}
                    >
                      <button
                        type="button"
                        onClick={() => sortBy(col.key)}
                        className={`inline-flex items-center gap-1 uppercase tracking-[inherit] transition hover:text-white ${
                          sorted ? 'text-gold' : ''
                        } ${col.numeric ? 'flex-row-reverse' : ''}`}
                      >
                        {col.label}
                        <span aria-hidden className={`text-[9px] ${sorted ? '' : 'opacity-0'}`}>
                          {sorted && !sort.desc ? '▲' : '▼'}
                        </span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {groups.map((group, g) =>
                group.map((c, i) => {
                  const open = openId === c.id;
                  return (
                    <Fragment key={c.id}>
                      {g > 0 && i === 0 && (
                        <tr aria-hidden>
                          <td colSpan={COLUMNS.length} className="h-2 border-t border-white/25 p-0" />
                        </tr>
                      )}
                      <tr
                        className={`${row} cursor-pointer ${open ? 'bg-white/[0.04]' : ''}`}
                        onClick={() => toggle(c.id)}
                      >
                        <td className={td}>
                          <button
                            type="button"
                            aria-expanded={open}
                            aria-controls={`kunde-${c.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              toggle(c.id);
                            }}
                            className="flex items-center gap-2 text-left text-white hover:text-gold focus-visible:outline-2 focus-visible:outline-gold"
                          >
                            <span
                              aria-hidden
                              className={`text-[10px] text-white/40 transition ${open ? 'rotate-90' : ''}`}
                            >
                              ▶
                            </span>
                            {c.name}
                            {c.hasWish && (
                              <span
                                className="rounded-full bg-gold/15 px-1.5 py-0.5 text-[10px] text-gold"
                                title="Hat einen Merkliste-Eintrag"
                              >
                                Merkliste
                              </span>
                            )}
                          </button>
                          {c.note && !open && (
                            <div className="ml-[18px] max-w-[18rem] truncate text-xs text-white/40">{c.note}</div>
                          )}
                        </td>
                        <td className={`${td} tabular-nums text-white/70`}>
                          {c.phone || '–'}
                          {phoneLooksWrong(c.phone) && (
                            <span className="ml-1.5 text-xs text-amber-300" title="Nicht im Format 015-433-6060">
                              Format?
                            </span>
                          )}
                        </td>
                        <td className={`${td} text-right tabular-nums`}>
                          {c.purchases}
                          {c.reserved > 0 && (
                            <span className="ml-1.5 text-xs text-violet-300" title="Offene Reservierung">
                              +{c.reserved}
                            </span>
                          )}
                          {c.onHold > 0 && (
                            <span className="ml-1.5 text-xs text-indigo-300" title="Zurückgestellt (Van)">
                              +{c.onHold}
                            </span>
                          )}
                        </td>
                        <td className={`${td} text-right tabular-nums`}>{money(c.revenue)}</td>
                        <td className={`${td} text-right tabular-nums text-white/70`}>{money(c.profit)}</td>
                        <td className={`${td} text-right tabular-nums text-white/70`}>
                          {c.avgDiscount === null ? '–' : `${c.avgDiscount.toLocaleString('de-DE')} %`}
                        </td>
                        <td className={`${td} tabular-nums text-white/60`}>
                          {c.lastPurchase ? date(c.lastPurchase) : '–'}
                        </td>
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
                }),
              )}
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
  const { data, error, isLoading } = useQuery(apiQuery<CustomerDetail>(`customers/${id}`));
  const [editing, setEditing] = useState(false);
  if (error) return <ErrorState text={error.message} />;
  if (isLoading || !data) return <Loading />;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-sm text-white/70">{data.note || <span className="text-white/35">Keine Notiz.</span>}</p>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" icon={EditIcon} onClick={() => setEditing(true)}>
            Bearbeiten
          </Button>
          {isManagement(user) && <DeleteCustomerButton customer={data} onDeleted={onDeleted} />}
          <Link
            to={`/kunden/${id}`}
            className="rounded-full px-3 py-1.5 text-xs text-white/60 transition hover:bg-white/[0.06] hover:text-white"
          >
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
