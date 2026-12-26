import { useEffect, useState } from 'react';
import { orderOnly, unitOnly } from '../../../src/domain/rules.ts';
import { api, type CatalogCar } from '../lib/api.ts';
import { CATEGORY, money } from '../lib/format.ts';
import { Button } from '../ui/Button.tsx';
import { Badge, CarImage } from '../ui/display.tsx';
import { NumberField } from '../ui/fields.tsx';
import { Icon } from '../ui/Icon.tsx';
import { BackIcon, ForwardIcon } from '../ui/icons.ts';
import { useAct, useConfirm } from '../ui/overlays.tsx';
import { unitPriceRange, unitPriceText } from './UnitParts.tsx';

const thumb = 'h-11 w-16 shrink-0 overflow-hidden rounded-[3px] border border-white/10';

/**
 * A car not yet in this week's catalogue; clicking adds it with the default quota.
 * A Sondermodell or Börse car only goes in with a free unit.
 */
export function AvailableRow({ car }: { car: CatalogCar }) {
  const { act, busy } = useAct();
  const only = unitOnly(car.category, car.van);
  const noUnit = only && car.units.length === 0;
  const range = only ? unitPriceRange(car) : null;
  return (
    <li>
      <button
        type="button"
        disabled={busy || noUnit}
        title={noUnit ? 'Kein freies Fahrzeug vorhanden' : undefined}
        onClick={() => act(() => api(`weekly/${car.id}`, 'PUT', {}))}
        className="group flex w-full items-center gap-3 rounded-[3px] px-2 py-2 text-left transition enabled:hover:bg-white/[0.05] focus-visible:bg-white/[0.05] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40"
      >
        <CarImage car={car} className={`${thumb} !w-16`} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-white">{car.name}</span>
          <span className="block truncate text-xs text-white/45">
            {noUnit ? 'Kein freies Fahrzeug vorhanden' : only ? `${car.units.length} frei · ${car.maker}` : car.maker}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="text-sm tabular-nums text-white/80">
            {only ? (range ? unitPriceText(range) : '—') : money(car.weekPrice)}
          </span>
          <Badge>{CATEGORY[car.category]}</Badge>
        </span>
        <Icon icon={ForwardIcon} className="text-gold opacity-0 transition group-hover:opacity-100" />
      </button>
    </li>
  );
}

/**
 * A car in this week's catalogue: quota and removal. The restock price follows from the category.
 * A Sondermodell or Börse car has no quota and no restock: it shows its free units.
 */
export function ChosenRow({ car }: { car: CatalogCar }) {
  const only = unitOnly(car.category, car.van);
  /** A van is ordered without quota, in the week or not. */
  const order = orderOnly(car.category, car.van);
  const { act, busy } = useAct();
  const confirm = useConfirm();
  const [quota, setQuota] = useState<number | null>(car.quota);

  // Take over new values after a reload.
  useEffect(() => setQuota(car.quota), [car.quota]);

  const sold = car.soldInWeek;

  const commitQuota = (v: number | null) => {
    if (v === null) {
      setQuota(car.quota);
      return;
    } // empty quota: keep the old one
    if (v === car.quota) return;
    void act(() => api(`weekly/${car.id}`, 'PUT', { quota: v })).then((ok) => {
      if (!ok) setQuota(car.quota);
    });
  };

  const remove = async () => {
    if (
      sold > 0 &&
      !(await confirm(`${car.name} hat diese Woche schon ${sold} Verkäufe. Trotzdem entfernen?`, {
        confirmLabel: 'Entfernen',
        danger: true,
      }))
    )
      return;
    await act(() => api(`weekly/${car.id}`, 'DELETE'));
  };

  return (
    <li className="flex flex-wrap items-center gap-3 border-b border-white/[0.06] px-2 py-3 last:border-b-0">
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        icon={BackIcon}
        aria-label="Aus Sortiment entfernen"
        disabled={busy}
        onClick={() => void remove()}
      />
      <CarImage car={car} className={`${thumb} !w-16`} />
      <div className="min-w-0 flex-1 basis-40">
        <p className="truncate text-sm text-white">{car.name}</p>
        <p className="truncate text-xs text-white/45">{car.maker}</p>
        <p className="mt-1">
          {order ? (
            <span className="text-xs text-white/60">Van · auf Bestellung, ohne Kontingent und Restock</span>
          ) : only ? (
            car.units.length > 0 ? (
              <span className="text-xs text-white/60">{CATEGORY[car.category]} · ohne Kontingent und Restock</span>
            ) : (
              <Badge>Ausverkauft</Badge>
            )
          ) : car.quotaLeft <= 0 ? (
            <Badge tone="red">Kontingent erschöpft{car.restock && ` · Restock +${money(car.restockShare)}`}</Badge>
          ) : (
            <span className="text-xs text-white/60">
              noch {car.quotaLeft} von {car.quota} · Restock danach +{money(car.restockShare)}
            </span>
          )}
        </p>
      </div>
      {order ? null : only ? (
        <span className="w-24 text-right text-sm tabular-nums text-white/80">{car.units.length} frei</span>
      ) : (
        <div className="flex items-end gap-2">
          <NumberField
            label="Kontingent"
            className="w-24"
            min={0}
            value={quota}
            onValueChange={setQuota}
            onValueCommitted={commitQuota}
          />
        </div>
      )}
    </li>
  );
}
