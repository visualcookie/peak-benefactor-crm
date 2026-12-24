import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { phoneLooksWrong } from '../../../src/domain/rules.ts';
import { useApi, type CustomerDetail as Detail } from '../lib/api.ts';
import { date, money } from '../lib/format.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { ErrorState, Loading, PageHeader, StatCard } from '../ui/display.tsx';
import { panel } from '../ui/styles.ts';
import { CustomerSales, DeleteCustomerButton, EditDialog } from './CustomerParts.tsx';
import { MergeDialog } from './MergeDialog.tsx';
import { WishDialog } from './WishDialog.tsx';
import { dayText, dueText, WishCars, WishStatusBadge } from './WishParts.tsx';

/** One customer: contact, what they bought and what we earned, to judge loyalty and a Rabatt. */
export function CustomerDetail() {
  const { id } = useParams();
  const { user } = useSession();
  const { data, error, loading } = useApi<Detail>(`customers/${id}`);
  const [editing, setEditing] = useState(false);
  const [wishing, setWishing] = useState(false);
  const [merging, setMerging] = useState(false);
  const navigate = useNavigate();

  if (error) return <ErrorState text={error} />;
  if (loading || !data) return <Loading />;

  return (
    <>
      <p className="mb-2 text-sm"><Link to="/kunden" className="text-white/50 hover:text-gold">← Alle Kunden</Link></p>
      <PageHeader
        title={data.name}
        subtitle={[data.phone ? data.phone + (phoneLooksWrong(data.phone) ? ' (Format?)' : '') : 'Keine Telefonnummer', `Kunde seit ${date(data.createdAt)}`].join(' · ')}
        actions={<>
          <Button variant="outline" onClick={() => setEditing(true)}>Bearbeiten</Button>
          {isManagement(user) && <Button variant="outline" onClick={() => setMerging(true)}>Kunde zusammenführen</Button>}
          {isManagement(user) && <DeleteCustomerButton customer={data} onDeleted={() => navigate('/kunden', { replace: true })} />}
        </>}
      />
      {data.note && <p className={`${panel} mb-6 px-4 py-3 text-sm text-white/75`}>{data.note}</p>}

      <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Käufe" value={data.purchases}
          hint={data.reserved ? `+ ${data.reserved} offene Reservierung` : data.lastPurchase ? `zuletzt ${date(data.lastPurchase)}` : undefined} />
        <StatCard label="Umsatz" value={money(data.revenue)} />
        <StatCard label="Gewinn" value={money(data.profit)} />
        <StatCard label="Ø Rabatt" value={data.avgDiscount === null ? '–' : `${data.avgDiscount.toLocaleString('de-DE')} %`} />
      </div>

      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-display text-2xl">Merkliste</h2>
        {data.wish && <Button size="sm" variant="outline" onClick={() => setWishing(true)}>Bearbeiten</Button>}
      </div>
      <section className={`${panel} mb-8 px-4 py-3`}>
        {data.wish ? (
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-5">
            <div className="sm:col-span-2">
              <dt className="mb-1 text-xs text-white/45">Wunschautos</dt>
              <dd><WishCars wish={data.wish} /></dd>
            </div>
            <div>
              <dt className="mb-1 text-xs text-white/45">Status</dt>
              <dd className="flex flex-wrap items-center gap-2">
                <WishStatusBadge status={data.wish.status} />
                {data.wish.due && <span className="text-xs text-gold">{dueText(data.wish)}</span>}
              </dd>
            </div>
            <div>
              <dt className="mb-1 text-xs text-white/45">Budget</dt>
              <dd className="tabular-nums">{data.wish.budget === null ? '—' : money(data.wish.budget)}</dd>
            </div>
            <div>
              <dt className="mb-1 text-xs text-white/45">Rückruf am</dt>
              <dd className="tabular-nums">{data.wish.callbackOn ? dayText(data.wish.callbackOn) : '—'}</dd>
            </div>
            {data.wish.note && (
              <div className="sm:col-span-2 lg:col-span-5">
                <dt className="mb-1 text-xs text-white/45">Notiz</dt>
                <dd className="whitespace-pre-line text-white/75">{data.wish.note}</dd>
              </div>
            )}
          </dl>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 py-1">
            <p className="text-sm text-white/45">Kein Eintrag auf der Merkliste.</p>
            <Button size="sm" variant="outline" onClick={() => setWishing(true)}>Auf die Merkliste</Button>
          </div>
        )}
      </section>

      <h2 className="mb-3 font-display text-2xl">Fahrzeuge</h2>
      <section className={panel}>
        <CustomerSales customer={data} management={isManagement(user)} />
      </section>

      {editing && <EditDialog customer={data} onClose={() => setEditing(false)} />}
      {merging && <MergeDialog customer={data} onClose={() => setMerging(false)} />}
      {wishing && (data.wish
        ? <WishDialog wish={data.wish} onClose={() => setWishing(false)} />
        : <WishDialog customer={{ id: data.id, name: data.name }} onClose={() => setWishing(false)} />)}
    </>
  );
}
