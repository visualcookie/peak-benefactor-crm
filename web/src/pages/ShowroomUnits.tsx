import { useState } from 'react';
import { TUNINGS, unitOnly, unitPrice, type Tuning } from '../../../src/domain/rules.ts';
import { api, type CatalogCar } from '../lib/api.ts';
import { date, money, TUNING } from '../lib/format.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox, Empty } from '../ui/display.tsx';
import { NumberField, Select, TextField } from '../ui/fields.tsx';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { panel } from '../ui/styles.ts';
import { MarginPriceFields, UnitTags } from './UnitParts.tsx';

const TUNING_OPTIONS = TUNINGS.map((value) => ({ value, label: TUNING[value] }));
/** Kennzeichen as stored by the API (upper case, at most 12 characters). */
const PLATE_MAX = 12;

interface Draft {
  cost: number | null; plate: string; tuning: Tuning; usedPurchase: boolean;
  /** Börse only: the unit's own margin in percent as typed (22.5). */
  margin: number | null;
}
type DraftErrors = Partial<Record<'cost' | 'plate' | 'margin', string>>;

function validate(d: Draft, exchange: boolean): DraftErrors {
  const errors: DraftErrors = {};
  if (d.cost === null) errors.cost = 'Bitte einen EK eingeben.';
  else if (d.cost < 0) errors.cost = 'Der EK darf nicht negativ sein.';
  if (!d.plate.trim()) errors.plate = 'Bitte das Kennzeichen angeben.';
  if (exchange) {
    if (d.margin === null) errors.margin = 'Bitte eine Marge angeben.';
    else if (d.margin < 0) errors.margin = 'Der VK liegt unter dem EK.';
    else if (d.margin > 1000) errors.margin = 'Höchstens 1.000 %.';
  }
  return errors;
}

/** The car's free showroom units (Aussteller): add and remove. Each has a Kennzeichen and a Tuningstand. */
export function ShowroomUnits({ car }: { car: CatalogCar }) {
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const only = unitOnly(car.category);
  const exchange = car.category === 'exchange';
  const fresh = (): Draft => ({ cost: car.costPrice ?? null, plate: '', tuning: 'stock', usedPurchase: false, margin: car.margin / 10 });
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<Draft>(fresh);
  const [errors, setErrors] = useState<DraftErrors>({});

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => (key in e ? { ...e, [key]: undefined } : e));
  };

  const startAdding = () => {
    setDraft(fresh());
    setErrors({});
    setAdding(true);
  };

  const add = async () => {
    const found = validate(draft, exchange);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    const ok = await act(() => api('showroom', 'POST', {
      carId: car.id, costPrice: Math.round(draft.cost!), plate: draft.plate.trim().toUpperCase(), tuning: draft.tuning,
      margin: exchange ? Math.round(draft.margin! * 10) : undefined,
      usedPurchase: draft.usedPurchase,
    }), 'Aussteller hinzugefügt.');
    if (ok) setAdding(false);
  };

  const remove = async (unitId: number, label: string) => {
    if (!(await confirm(`Aussteller ${label} entfernen?`, { confirmLabel: 'Entfernen', danger: true }))) return;
    await act(() => api(`showroom/${unitId}`, 'DELETE'), 'Aussteller entfernt.');
  };

  // What the new unit will sell at: Sondermodelle from its own EK and the model's margin,
  // regular cars at the model's VK Woche. Börse units set their own margin below.
  const preview = draft.cost === null ? null
    : only ? unitPrice({ costPrice: Math.round(draft.cost), margin: null }, car) : car.weekPrice;

  return (
    <section className={`${panel} p-5`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl">Aussteller</h2>
          <p className="text-xs text-white/45">
            {only ? 'Nur als Aussteller verkaufbar: jedes Fahrzeug mit eigenem EK und VK.'
              : 'Freie Fahrzeuge im Showroom, ohne Kontingent bestellbar.'}
          </p>
        </div>
        {!adding && <Button variant="outline" size="sm" onClick={startAdding}>Aussteller hinzufügen</Button>}
      </div>

      {adding && (
        <form onSubmit={(e) => { e.preventDefault(); void add(); }} noValidate
          className="mb-4 flex flex-col gap-3 rounded-[4px] border border-gold/25 bg-gold/[0.04] p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <NumberField label="EK" value={draft.cost} onValueChange={(v) => set('cost', v)} min={0} step={1000} suffix="$"
              error={errors.cost} required hint={draft.usedPurchase ? 'Bei Ankauf: der Ankaufspreis.' : undefined} />
            <TextField label="Kennzeichen" name="unitPlate" value={draft.plate} maxLength={PLATE_MAX} autoComplete="off" required
              onChange={(e) => set('plate', e.target.value.toUpperCase())} error={errors.plate} />
            <Select label="Tuningstand" value={draft.tuning} onValueChange={(v) => set('tuning', v)} options={TUNING_OPTIONS} />
            {!exchange && (
              <div className="flex flex-col justify-end gap-0.5 pb-1">
                <span className="text-xs text-white/50">VK</span>
                <span className="font-semibold tabular-nums text-white">{preview === null ? '—' : money(preview)}</span>
                <span className="text-[11px] text-white/40">{only ? 'EK + Marge des Modells' : 'VK Woche des Modells'}</span>
              </div>
            )}
          </div>
          {exchange && (
            <MarginPriceFields costPrice={draft.cost} margin={draft.margin} error={errors.margin}
              onMarginChange={(m) => set('margin', m)} />
          )}
          <Checkbox checked={draft.usedPurchase} onCheckedChange={(c) => set('usedPurchase', c)} name="usedPurchase">
            Ankauf (gebraucht)
          </Checkbox>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)} disabled={busy}>Abbrechen</Button>
            <Button type="submit" disabled={busy}>Hinzufügen</Button>
          </div>
        </form>
      )}

      {car.units.length === 0 ? (
        <Empty text="Kein freier Aussteller." />
      ) : (
        <ul className="divide-y divide-white/[0.06]">
          {car.units.map((unit) => (
            <li key={unit.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-sm">
              <span className="flex min-w-0 flex-col gap-1">
                <UnitTags unit={unit} />
                <span className="text-[11px] text-white/40">Gekauft am {date(unit.boughtAt)}</span>
              </span>
              <span className="ml-auto flex flex-col items-end text-xs tabular-nums">
                <span className="text-white/50">EK {unit.costPrice === undefined ? '—' : money(unit.costPrice)}</span>
                <span className="text-sm text-white">VK {money(unit.listPrice)}</span>
              </span>
              {unit.removable === false
                ? <span className="text-xs text-white/45" title="Ein Verkauf verweist auf diesen Aussteller.">Mit Verkauf verknüpft</span>
                : <Button variant="danger" size="sm" disabled={busy}
                    onClick={() => void remove(unit.id, unit.plate || `vom ${date(unit.boughtAt)}`)}>Entfernen</Button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
