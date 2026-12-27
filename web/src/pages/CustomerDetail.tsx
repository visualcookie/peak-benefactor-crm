import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useState } from 'react';
import { phoneLooksWrong } from '../../../src/domain/rules.ts';
import { type CustomerDetail as Detail } from '../lib/api.ts';
import { date, money, openSalesText } from '../lib/format.ts';
import { apiQuery } from '../lib/query.ts';
import { isManagement, useSession } from '../lib/session.ts';
import { Button } from '../ui/Button.tsx';
import { ErrorState, Loading, PageHeader, StatCard } from '../ui/display.tsx';
import { Icon } from '../ui/Icon.tsx';
import { EditIcon, MergeIcon, PhoneIcon, WishAddIcon } from '../ui/icons.ts';
import { panel } from '../ui/styles.ts';
import { CustomerSales, DeleteCustomerButton, EditDialog } from './CustomerParts.tsx';
import { MergeDialog } from './MergeDialog.tsx';
import { WishDialog } from './WishDialog.tsx';
import { WishCarRows } from './WishParts.tsx';

/** One customer: contact, what they bought and what we earned, to judge loyalty and a Rabatt. */
export function CustomerDetail() {
  const { id } = useParams({ strict: false });
  const { user } = useSession();
  const { data, error, isLoading } = useQuery(apiQuery<Detail>(`customers/${id}`));
  const [editing, setEditing] = useState(false);
  const [wishing, setWishing] = useState(false);
  const [merging, setMerging] = useState(false);
  const navigate = useNavigate();

  if (error) return <ErrorState text={error.message} />;
  if (isLoading || !data) return <Loading />;

  return (
    <>
      <p className="mb-2 text-sm">
        <Link to="/kunden" className="text-white/50 hover:text-gold">
          ← Alle Kunden
        </Link>
      </p>
      <PageHeader
        title={data.name}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-x-1.5">
            <Icon icon={PhoneIcon} size={14} className="text-white/40" />
            {data.phone ? data.phone + (phoneLooksWrong(data.phone) ? ' (Format?)' : '') : 'Keine Telefonnummer'}
            {` · Kunde seit ${date(data.createdAt)}`}
          </span>
        }
        actions={
          <>
            <Button variant="outline" icon={EditIcon} onClick={() => setEditing(true)}>
              Bearbeiten
            </Button>
            {isManagement(user) && (
              <Button variant="outline" icon={MergeIcon} onClick={() => setMerging(true)}>
                Kunde zusammenführen
              </Button>
            )}
            {isManagement(user) && (
              <DeleteCustomerButton customer={data} onDeleted={() => navigate({ to: '/kunden', replace: true })} />
            )}
          </>
        }
      />
      {data.note && <p className={`${panel} mb-6 px-4 py-3 text-sm text-white/75`}>{data.note}</p>}

      <div className="mb-8 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Käufe"
          value={data.purchases}
          hint={
            openSalesText(data)
              ? `+ ${openSalesText(data)}`
              : data.lastPurchase
                ? `zuletzt ${date(data.lastPurchase)}`
                : undefined
          }
        />
        <StatCard label="Umsatz" value={money(data.revenue)} />
        <StatCard label="Gewinn" value={money(data.profit)} />
        <StatCard
          label="Ø Rabatt"
          value={data.avgDiscount === null ? '–' : `${data.avgDiscount.toLocaleString('de-DE')} %`}
        />
      </div>

      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className="font-display text-2xl">Merkliste</h2>
        {data.wish && (
          <Button size="sm" variant="outline" icon={EditIcon} onClick={() => setWishing(true)}>
            Bearbeiten
          </Button>
        )}
      </div>
      <section className={`${panel} mb-8 px-4 py-3`}>
        {data.wish ? (
          <div className="flex flex-col gap-3 text-sm">
            <WishCarRows wish={data.wish} />
            {data.wish.note && (
              <div className="border-t border-white/[0.06] pt-3">
                <p className="mb-1 text-xs text-white/45">Notiz</p>
                <p className="whitespace-pre-line text-white/75">{data.wish.note}</p>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 py-1">
            <p className="text-sm text-white/45">Kein Eintrag auf der Merkliste.</p>
            <Button size="sm" variant="outline" icon={WishAddIcon} onClick={() => setWishing(true)}>
              Auf die Merkliste
            </Button>
          </div>
        )}
      </section>

      <h2 className="mb-3 font-display text-2xl">Fahrzeuge</h2>
      <section className={panel}>
        <CustomerSales customer={data} management={isManagement(user)} />
      </section>

      {editing && <EditDialog customer={data} onClose={() => setEditing(false)} />}
      {merging && <MergeDialog customer={data} onClose={() => setMerging(false)} />}
      {wishing &&
        (data.wish ? (
          <WishDialog wish={data.wish} onClose={() => setWishing(false)} />
        ) : (
          <WishDialog customer={{ id: data.id, name: data.name }} onClose={() => setWishing(false)} />
        ))}
    </>
  );
}
