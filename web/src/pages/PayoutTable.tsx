import { useState } from 'react';
import { RANK_LABEL } from '../../../src/domain/rules.ts';
import { api, type PayoutBody, type Provision as ProvisionData } from '../lib/api.ts';
import { kwLabel } from '../lib/expenses.ts';
import { money } from '../lib/format.ts';
import { type Entry, payoutTotals, percentOf, splitBase, type Unit } from '../lib/payout.ts';
import { Button } from '../ui/Button.tsx';
import { DeletedBadge, Empty, Segmented, Switch } from '../ui/display.tsx';
import { NumberField, TextField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { IbanIcon, PayoutIcon, ResetIcon } from '../ui/icons.ts';
import { toast, useAct, useConfirm } from '../ui/overlays.tsx';
import { panel, row, table, td, th } from '../ui/styles.ts';

const percentText = (amount: number, pool: number) =>
  pool > 0 ? `${percentOf(amount, pool).toLocaleString('de-DE', { maximumFractionDigits: 1 })} %` : '– %';

/** The payout form for one KW: Grundgehalt, Provision (the pool), Bonus per member. */
export function PayoutTable({ data, week }: { data: ProvisionData; week: string }) {
  const members = data.members ?? [];
  const rates = data.rates;
  const [payPool, setPayPool] = useState(true);
  const [entries, setEntries] = useState<Record<number, Entry>>({});
  const [baseEdits, setBaseEdits] = useState<Record<number, number | null>>({});
  const [bonus, setBonus] = useState<Record<number, number>>({});
  const [notes, setNotes] = useState<Record<number, string>>({});
  const [unit, setUnit] = useState<Unit>('$');
  const { act, busy } = useAct();
  const confirm = useConfirm();

  const sellerIds = new Set((data.sellers ?? []).map((s) => s.userId));
  const pool = payPool ? data.pool : 0;
  const baseOf = (m: (typeof members)[number]) => (m.dueWeeks.length ? (baseEdits[m.userId] ?? m.base) : 0);
  const totals = payoutTotals(
    members.map((m) => ({ userId: m.userId, base: baseOf(m), seller: sellerIds.has(m.userId) })),
    entries,
    bonus,
    pool,
  );
  const provisionSum = members.reduce((sum, m) => sum + (totals.perMember[m.userId]?.provision ?? 0), 0);
  const over = provisionSum > pool;
  const manual = Object.keys(entries).length > 0;
  const dirty = manual || Object.keys(baseEdits).length > 0 || Object.keys(bonus).length > 0;

  /** What the provision field shows: the typed value in this unit, otherwise the amount converted. */
  const provisionValue = (userId: number) => {
    const e = entries[userId];
    if (e && e.unit === unit) return e.value;
    const amount = totals.perMember[userId]?.provision ?? 0;
    return unit === '$' ? amount : percentOf(amount, pool);
  };

  const reset = () => {
    setEntries({});
    setBaseEdits({});
    setBonus({});
    setNotes({});
  };

  const pay = async () => {
    if (
      !(await confirm(`${money(totals.total)} für ${kwLabel(week)} als ausgezahlt markieren?`, {
        confirmLabel: 'Auszahlen',
      }))
    )
      return;
    const lines: PayoutBody['lines'] = [];
    for (const m of members) {
      const mine = totals.perMember[m.userId];
      if (!mine) continue;
      const rate = m.dueWeeks.length ? m.base / m.dueWeeks.length : 0;
      for (const l of splitBase(m.dueWeeks, rate, mine.base)) {
        lines.push({ userId: m.userId, kind: 'base', weekStart: l.weekStart, amount: l.amount });
      }
      if (payPool && mine.provision > 0) lines.push({ userId: m.userId, kind: 'provision', amount: mine.provision });
      if (mine.bonus > 0) {
        const note = notes[m.userId]?.trim();
        lines.push({ userId: m.userId, kind: 'bonus', amount: mine.bonus, ...(note ? { note } : {}) });
      }
    }
    const body: PayoutBody = { weekStart: week, payPool, pool: data.pool, lines };
    const ok = await act(async () => {
      const result = await api<{ warning?: string }>('payouts', 'POST', body);
      if (result?.warning === 'week_has_payout') toast.warning(`Für ${kwLabel(week)} gab es schon eine Auszahlung.`);
    }, 'Auszahlung gespeichert.');
    if (ok) reset();
  };

  return (
    <section className={`${panel} mb-8`}>
      <div className="flex flex-wrap items-end justify-between gap-4 px-4 pt-4">
        <div>
          <h2 className="font-display text-2xl">Auszahlung {kwLabel(week)}</h2>
          <p className="mt-2 text-xs font-semibold uppercase tracking-[0.14em] text-white/45">Provisionstopf</p>
          <p className="font-display text-3xl tabular-nums text-gold">{money(data.pool)}</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          <Switch checked={payPool} onCheckedChange={setPayPool}>
            Topf auszahlen
          </Switch>
          {payPool && sellerIds.size > 0 && (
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
          {payPool && (
            <p className={`text-sm tabular-nums ${over ? 'text-red-300' : 'text-white/60'}`}>
              Verteilt: {money(provisionSum)} von {money(data.pool)}
            </p>
          )}
        </div>
      </div>
      {members.length === 0 ? (
        <div className="p-4">
          <Empty text="Niemand hat etwas zu bekommen." />
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className={`${table} mt-2`}>
            <thead>
              <tr>
                <th className={th}>Mitarbeiter</th>
                <th className={`${th} w-40`}>Grundgehalt</th>
                {payPool && <th className={`${th} w-44`}>Provision</th>}
                <th className={`${th} w-36`}>Bonus</th>
                <th className={`${th} w-44`}>Notiz</th>
                <th className={`${th} text-right`}>Summe</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const mine = totals.perMember[m.userId];
                const seller = sellerIds.has(m.userId);
                const provision = mine?.provision ?? 0;
                const weeksText = m.dueWeeks.map(kwLabel).join(' + ');
                return (
                  <tr key={m.userId} className={row}>
                    <td className={td}>
                      {m.name}
                      {m.deleted && <DeletedBadge />}
                      <p className="text-xs text-white/45">{RANK_LABEL[m.rank]}</p>
                      <p
                        className={`flex items-center gap-1 text-xs tabular-nums ${m.iban ? 'text-white/60' : 'text-white/35'}`}
                      >
                        <Icon icon={IbanIcon} size={14} className="text-white/40" />
                        {m.iban ? `IBAN ${m.iban}` : 'IBAN fehlt'}
                      </p>
                    </td>
                    <td className={td} title={weeksText || undefined}>
                      {m.dueWeeks.length === 0 ? (
                        <span className="text-white/35">–</span>
                      ) : (
                        <NumberField
                          label={`Grundgehalt ${m.name}`}
                          className="[&>label]:sr-only"
                          min={0}
                          step={100}
                          suffix="$"
                          hint={weeksText || undefined}
                          value={baseEdits[m.userId] ?? m.base}
                          onValueChange={(v) => setBaseEdits((e) => ({ ...e, [m.userId]: v }))}
                        />
                      )}
                    </td>
                    {payPool && (
                      <td className={td}>
                        {seller ? (
                          <NumberField
                            label={`Provision ${m.name} in ${unit === '$' ? 'Dollar' : 'Prozent'}`}
                            className="[&>label]:sr-only"
                            min={0}
                            max={unit === '%' ? 100 : undefined}
                            step={unit === '$' ? 100 : 1}
                            suffix={unit}
                            format={unit === '%' ? { maximumFractionDigits: 1 } : undefined}
                            hint={`${unit === '$' ? percentText(provision, pool) : money(provision)} · ${entries[m.userId] ? 'fest' : 'automatisch'}`}
                            value={provisionValue(m.userId)}
                            onValueChange={(v) => setEntries((e) => ({ ...e, [m.userId]: { unit, value: v } }))}
                          />
                        ) : (
                          <span className="text-white/35">–</span>
                        )}
                      </td>
                    )}
                    <td className={td}>
                      <NumberField
                        label={`Bonus ${m.name}`}
                        className="[&>label]:sr-only"
                        min={0}
                        step={100}
                        suffix="$"
                        value={bonus[m.userId] ?? null}
                        onValueChange={(v) => setBonus((b) => ({ ...b, [m.userId]: Math.max(0, v ?? 0) }))}
                      />
                    </td>
                    <td className={td}>
                      <TextField
                        label={`Notiz ${m.name}`}
                        className="[&>label]:sr-only"
                        maxLength={200}
                        placeholder="Grund"
                        value={notes[m.userId] ?? ''}
                        onChange={(e) => setNotes((n) => ({ ...n, [m.userId]: e.target.value }))}
                      />
                    </td>
                    <td className={`${td} text-right tabular-nums text-gold`}>{money(mine?.total ?? 0)}</td>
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
        <p className="mr-auto text-sm tabular-nums text-white/70">Gesamt: {money(totals.total)}</p>
        {dirty && (
          <Button variant="ghost" icon={ResetIcon} onClick={reset}>
            Zurücksetzen
          </Button>
        )}
        <Button icon={PayoutIcon} disabled={busy || members.length === 0 || over || !rates} onClick={pay}>
          Als ausgezahlt markieren
        </Button>
      </div>
    </section>
  );
}
