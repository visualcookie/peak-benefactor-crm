import { useState } from 'react';
import { api, type CatalogCar } from '../lib/api.ts';
import { date, money } from '../lib/format.ts';
import { Button } from '../ui/Button.tsx';
import { Empty } from '../ui/display.tsx';
import { NumberField } from '../ui/fields.tsx';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { panel } from '../ui/styles.ts';

/** The car's free showroom units (Aussteller): add and remove. */
export function ShowroomUnits({ car }: { car: CatalogCar }) {
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const [cost, setCost] = useState<number | null>(car.costPrice ?? null);

  const startAdding = () => {
    setCost(car.costPrice ?? null);
    setAdding(true);
  };

  const add = async () => {
    if (cost === null || cost < 0) return;
    const ok = await act(() => api('showroom', 'POST', { carId: car.id, costPrice: Math.round(cost) }), 'Aussteller hinzugefügt.');
    if (ok) setAdding(false);
  };

  const remove = async (unitId: number, boughtAt: string) => {
    if (!(await confirm(`Aussteller vom ${date(boughtAt)} entfernen?`, { confirmLabel: 'Entfernen', danger: true }))) return;
    await act(() => api(`showroom/${unitId}`, 'DELETE'), 'Aussteller entfernt.');
  };

  return (
    <section className={`${panel} p-5`}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl">Aussteller</h2>
          <p className="text-xs text-white/45">Freie Fahrzeuge im Showroom, ohne Kontingent bestellbar.</p>
        </div>
        {!adding && <Button variant="outline" size="sm" onClick={startAdding}>Aussteller hinzufügen</Button>}
      </div>

      {adding && (
        <form onSubmit={(e) => { e.preventDefault(); void add(); }}
          className="mb-4 flex flex-wrap items-end gap-3 rounded-[4px] border border-gold/25 bg-gold/[0.04] p-3">
          <NumberField label="EK" value={cost} onValueChange={setCost} min={0} suffix="$" className="min-w-40 flex-1"
            error={cost === null ? 'Bitte einen EK eingeben.' : undefined} />
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)} disabled={busy}>Abbrechen</Button>
            <Button type="submit" disabled={busy || cost === null}>Hinzufügen</Button>
          </div>
        </form>
      )}

      {car.units.length === 0 ? (
        <Empty text="Kein freier Aussteller." />
      ) : (
        <ul className="divide-y divide-white/[0.06]">
          {car.units.map((unit) => (
            <li key={unit.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <span className="text-white/70">Gekauft am {date(unit.boughtAt)}</span>
              <span className="ml-auto tabular-nums text-white">{unit.costPrice === undefined ? '—' : money(unit.costPrice)}</span>
              {unit.removable === false
                ? <span className="text-xs text-white/45" title="Ein Verkauf verweist auf diesen Aussteller.">Mit Verkauf verknüpft</span>
                : <Button variant="danger" size="sm" disabled={busy} onClick={() => void remove(unit.id, unit.boughtAt)}>Entfernen</Button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
