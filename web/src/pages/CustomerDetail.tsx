import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useApi, type CustomerDetail as Detail } from '../lib/api.ts';
import { date, money } from '../lib/format.ts';
import { isManagement, useSession } from '../lib/session.tsx';
import { Button } from '../ui/Button.tsx';
import { ErrorState, Loading, PageHeader, StatCard } from '../ui/display.tsx';
import { panel } from '../ui/styles.ts';
import { CustomerSales, DeleteCustomerButton, EditDialog } from './CustomerParts.tsx';

/** One customer: contact, what they bought and what we earned, to judge loyalty and a Rabatt. */
export function CustomerDetail() {
  const { id } = useParams();
  const { user } = useSession();
  const { data, error, loading } = useApi<Detail>(`customers/${id}`);
  const [editing, setEditing] = useState(false);
  const navigate = useNavigate();

  if (error) return <ErrorState text={error} />;
  if (loading || !data) return <Loading />;

  return (
    <>
      <p className="mb-2 text-sm"><Link to="/kunden" className="text-white/50 hover:text-gold">← Alle Kunden</Link></p>
      <PageHeader
        title={data.name}
        subtitle={[data.phone || 'Keine Telefonnummer', `Kunde seit ${date(data.createdAt)}`].join(' · ')}
        actions={<>
          <Button variant="outline" onClick={() => setEditing(true)}>Bearbeiten</Button>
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

      <h2 className="mb-3 font-display text-2xl">Fahrzeuge</h2>
      <section className={panel}>
        <CustomerSales customer={data} management={isManagement(user)} />
      </section>

      {editing && <EditDialog customer={data} onClose={() => setEditing(false)} />}
    </>
  );
}
