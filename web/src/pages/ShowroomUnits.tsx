import { useState } from 'react';
import { unitOnly, unitPrice } from '../../../src/domain/rules.ts';
import { api, type CatalogCar } from '../lib/api.ts';
import { date, money } from '../lib/format.ts';
import { Button } from '../ui/Button.tsx';
import { Checkbox, Empty } from '../ui/display.tsx';
import { AddIcon, DeleteIcon, ShowroomIcon } from '../ui/icons.ts';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { panel } from '../ui/styles.ts';
import { UnitFields, UnitTags, unitBody, validateUnit, type UnitDraft, type UnitErrors } from './UnitParts.tsx';

/** The car's free showroom units (Aussteller): add and remove. Each has a Kennzeichen and a Tuningstand. */
export function ShowroomUnits({ car }: { car: CatalogCar }) {
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const only = unitOnly(car.category);
  const exchange = car.category === 'exchange';
  const fresh = (): UnitDraft => ({
    cost: car.costPrice ?? null,
    plate: '',
    tuning: 'stock',
    usedPurchase: false,
    margin: car.margin / 10,
  });
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<UnitDraft>(fresh);
  const [errors, setErrors] = useState<UnitErrors>({});

  const set = <K extends keyof UnitDraft>(key: K, value: UnitDraft[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => (key in e ? { ...e, [key]: undefined } : e));
  };

  const startAdding = () => {
    setDraft(fresh());
    setErrors({});
    setAdding(true);
  };

  const add = async () => {
    const found = validateUnit(draft, exchange);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    const ok = await act(() => api('showroom', 'POST', unitBody(car.id, draft, exchange)), 'Aussteller hinzugefügt.');
    if (ok) setAdding(false);
  };

  const remove = async (unitId: number, label: string) => {
    if (!(await confirm(`Aussteller ${label} entfernen?`, { confirmLabel: 'Entfernen', danger: true }))) return;
    await act(() => api(`showroom/${unitId}`, 'DELETE'), 'Aussteller entfernt.');
  };

  // What the new unit will sell at: Sondermodelle from its own EK and the model's margin,
  // regular cars at the model's VK Woche. Börse units set their own margin below.
  const preview =
    draft.cost === null
      ? null
      : only
        ? unitPrice({ costPrice: Math.round(draft.cost), margin: null }, car)
        : car.weekPrice;

  return (
    <section className={`${panel} p-5`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl">Aussteller</h2>
          <p className="text-xs text-white/45">
            {only
              ? 'Nur als Aussteller verkaufbar: jedes Fahrzeug mit eigenem EK und VK.'
              : 'Freie Fahrzeuge im Showroom, ohne Kontingent bestellbar.'}
          </p>
        </div>
        {!adding && (
          <Button variant="outline" size="sm" icon={AddIcon} onClick={startAdding}>
            Aussteller hinzufügen
          </Button>
        )}
      </div>

      {adding && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
          noValidate
          className="mb-4 flex flex-col gap-3 rounded-[4px] border border-gold/25 bg-gold/[0.04] p-3"
        >
          <UnitFields
            draft={draft}
            set={set}
            errors={errors}
            exchange={exchange}
            preview={preview}
            previewHint={only ? 'EK + Marge des Modells' : 'VK Woche des Modells'}
            costLabel="EK"
            costHint={draft.usedPurchase ? 'Bei Ankauf: der Ankaufspreis.' : undefined}
          />
          <Checkbox checked={draft.usedPurchase} onCheckedChange={(c) => set('usedPurchase', c)} name="usedPurchase">
            Ankauf (gebraucht)
          </Checkbox>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)} disabled={busy}>
              Abbrechen
            </Button>
            <Button type="submit" icon={AddIcon} disabled={busy}>
              Hinzufügen
            </Button>
          </div>
        </form>
      )}

      {car.units.length === 0 ? (
        <Empty text="Kein freier Aussteller." icon={ShowroomIcon} />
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
              {unit.removable === false ? (
                <span className="text-xs text-white/45" title="Ein Verkauf verweist auf diesen Aussteller.">
                  Mit Verkauf verknüpft
                </span>
              ) : (
                <Button
                  variant="danger"
                  size="sm"
                  icon={DeleteIcon}
                  disabled={busy}
                  onClick={() => void remove(unit.id, unit.plate || `vom ${date(unit.boughtAt)}`)}
                >
                  Entfernen
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
