import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Provision as ProvisionData } from '../lib/api.ts';
import { date, money } from '../lib/format.ts';
import { distribute, type Entry, entryAmount, percentOf, type Unit } from '../lib/payout.ts';
import { apiQuery } from '../lib/query.ts';
import { Button } from '../ui/Button.tsx';
import { DeletedBadge, Empty, ErrorState, Loading, PageHeader, Segmented } from '../ui/display.tsx';
import { NumberField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { IbanIcon, PayoutIcon, ResetIcon } from '../ui/icons.ts';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { panel, row, table, td, th } from '../ui/styles.ts';

/** Buchhaltung (management): share the pool out among the sellers and keep the record of past payouts. */
export function Accounting() {
  const { data, error, isLoading } = useQuery(apiQuery<ProvisionData>('provision'));
  return (
    <>
      <PageHeader
        title="Buchhaltung"
        subtitle="Provisionstopf auf die Verkäufer verteilen und als ausgezahlt markieren"
      />
      {error ? <ErrorState text={error.message} /> : isLoading || !data ? <Loading /> : <Payout data={data} />}
    </>
  );
}

const percentText = (amount: number, pool: number) =>
  pool > 0 ? `${percentOf(amount, pool).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %` : '– %';

function Payout({ data }: { data: ProvisionData }) {
  const sellers = data.sellers ?? [];
  const history = data.history ?? [];
  const [entries, setEntries] = useState<Record<number, Entry>>({});
  const [unit, setUnit] = useState<Unit>('$');
  const { act, busy } = useAct();
  const confirm = useConfirm();

  const manual = Object.keys(entries).length > 0;
  const fixed = Object.fromEntries(Object.entries(entries).map(([id, e]) => [id, entryAmount(e, data.pool)]));
  // Without hand-set shares the equal split comes straight from the API.
  const amounts: Record<number, number> = manual
    ? distribute(
        data.pool,
        sellers.map((s) => s.userId),
        fixed,
      )
    : Object.fromEntries(sellers.map((s) => [s.userId, s.share]));
  const total = sellers.reduce((sum, s) => sum + (amounts[s.userId] ?? 0), 0);
  const over = total > data.pool;

  /** What the field shows: the typed value if it was typed in this unit, otherwise the amount converted. */
  const fieldValue = (userId: number) => {
    const e = entries[userId];
    if (e && e.unit === unit) return e.value;
    const amount = amounts[userId] ?? 0;
    return unit === '$' ? amount : percentOf(amount, data.pool);
  };

  const pay = async () => {
    if (!(await confirm(`${money(total)} als ausgezahlt markieren?`, { confirmLabel: 'Auszahlen' }))) return;
    const ok = await act(
      () =>
        api('payouts', 'POST', {
          pool: data.pool,
          shares: sellers.map((s) => ({ userId: s.userId, amount: amounts[s.userId] ?? 0 })),
        }),
      'Auszahlung gespeichert.',
    );
    if (ok) setEntries({});
  };

  return (
    <>
      <section className={`${panel} mb-8`}>
        <div className="flex flex-wrap items-end justify-between gap-4 px-4 pt-4">
          <div>
            <h2 className="font-display text-2xl">Anteile</h2>
            <p className="mt-2 text-xs font-semibold uppercase tracking-[0.14em] text-white/45">Provisionstopf</p>
            <p className="font-display text-3xl tabular-nums text-gold">{money(data.pool)}</p>
          </div>
          <div className="flex flex-col items-end gap-2">
            {sellers.length > 0 && (
              <Segmented
                label="Anteile eingeben in"
                value={unit}
                onValueChange={setUnit}
                options={[
                  { value: '$', label: 'Betrag $' },
                  { value: '%', label: 'Prozent %' },
                ]}
              />
            )}
            <p className={`text-sm tabular-nums ${over ? 'text-red-300' : 'text-white/60'}`}>
              Verteilt: {money(total)} von {money(data.pool)}
            </p>
          </div>
        </div>
        {sellers.length === 0 ? (
          <div className="p-4">
            <Empty text="Keine offenen Verkäufe im Topf." />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className={`${table} mt-2`}>
              <thead>
                <tr>
                  <th className={th}>Verkäufer</th>
                  <th className={`${th} text-right`}>Verkäufe</th>
                  <th className={`${th} text-right`}>Umsatz</th>
                  <th className={`${th} text-right`}>Gewinn</th>
                  <th className={`${th} w-52`}>Anteil</th>
                </tr>
              </thead>
              <tbody>
                {sellers.map((s) => {
                  const amount = amounts[s.userId] ?? 0;
                  const other = unit === '$' ? percentText(amount, data.pool) : money(amount);
                  return (
                    <tr key={s.userId} className={row}>
                      <td className={td}>
                        {s.name}
                        {s.deleted && <DeletedBadge />}
                        <p
                          className={`flex items-center gap-1 text-xs tabular-nums ${s.iban ? 'text-white/60' : 'text-white/35'}`}
                        >
                          <Icon icon={IbanIcon} size={14} className="text-white/40" />
                          {s.iban ? `IBAN ${s.iban}` : 'IBAN fehlt'}
                        </p>
                      </td>
                      <td className={`${td} text-right tabular-nums`}>{s.count}</td>
                      <td className={`${td} text-right tabular-nums`}>{money(s.revenue)}</td>
                      <td className={`${td} text-right tabular-nums`}>{money(s.profit)}</td>
                      <td className={td}>
                        <NumberField
                          label={`Anteil ${s.name} in ${unit === '$' ? 'Dollar' : 'Prozent'}`}
                          className="[&>label]:sr-only"
                          min={0}
                          max={unit === '%' ? 100 : undefined}
                          step={unit === '$' ? 100 : 1}
                          suffix={unit}
                          format={unit === '%' ? { maximumFractionDigits: 1 } : undefined}
                          hint={`${other} · ${entries[s.userId] ? 'fest' : 'automatisch'}`}
                          value={fieldValue(s.userId)}
                          onValueChange={(v) => setEntries((e) => ({ ...e, [s.userId]: { unit, value: v } }))}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-end gap-3 p-4">
          {over && (
            <p className="text-sm text-red-300" role="alert">
              Die Summe der Anteile ist größer als der Topf.
            </p>
          )}
          {manual && (
            <Button variant="ghost" icon={ResetIcon} onClick={() => setEntries({})}>
              Zurücksetzen
            </Button>
          )}
          <Button icon={PayoutIcon} disabled={busy || sellers.length === 0 || over} onClick={pay}>
            Als ausgezahlt markieren
          </Button>
        </div>
      </section>

      <section>
        <h2 className="mb-3 font-display text-2xl">Auszahlungen</h2>
        {history.length === 0 ? (
          <Empty text="Noch keine Auszahlungen." icon={PayoutIcon} />
        ) : (
          <ul className={`${panel} divide-y divide-white/[0.06]`}>
            {history.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline gap-x-6 gap-y-1 px-4 py-3 text-sm">
                <span className="w-24 tabular-nums text-white/60">{date(p.createdAt)}</span>
                <span className="w-40">
                  Topf <span className="tabular-nums text-gold">{money(p.pool)}</span>
                </span>
                <span className="flex-1 text-white/70">
                  {p.shares.map((s) => `${s.name}: ${money(s.amount)}`).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
