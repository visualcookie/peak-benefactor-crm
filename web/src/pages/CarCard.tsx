import { orderOnly, unitOnly } from '../../../src/domain/rules.ts';
import type { CatalogCar } from '../lib/api.ts';
import { CAR_GROUP, groupOf } from '../lib/carGroups.ts';
import { money } from '../lib/format.ts';
import { Badge, CarImage } from '../ui/display.tsx';
import { Icon } from '../ui/Icon.tsx';
import { ShowroomIcon } from '../ui/icons.ts';
import { AnkaufTag, soldOut, unitPriceRange, unitPriceText } from './UnitParts.tsx';

/** In this week's catalogue with quota left (for Sondermodell/Börse cars: with a free unit). */
export const orderable = (car: CatalogCar) => car.inWeek && car.quotaLeft > 0;

/**
 * What a salesman sees: a week car (with quota left, as a restock, or a sold-out Sondermodell/Börse car),
 * a car with a free showroom unit, or a van (always ordered).
 */
export const sellable = (car: CatalogCar) => car.inWeek || car.units.length > 0 || orderOnly(car.category, car.van);

/**
 * Not in the week and no showroom unit: only management can order it. Never a Sondermodell or Börse car,
 * never a van (anyone orders a van).
 */
export const onRequest = (car: CatalogCar) =>
  !car.inWeek && car.units.length === 0 && !unitOnly(car.category, car.van) && !orderOnly(car.category, car.van);

/** The car's display group (Sortiment, Van, Sondermodell, Börse) in its colour. Sellers never see the category. */
export function GroupBadge({ car }: { car: Pick<CatalogCar, 'category' | 'van'> }) {
  const group = groupOf(car);
  return <Badge tone={group.tone}>{group.label}</Badge>;
}

/** The group and availability badges of a car (week state and showroom units); `group={false}` leaves out the group. */
export function CarBadges({ car, group = true }: { car: CatalogCar; group?: boolean }) {
  const units = car.units.length;
  const only = unitOnly(car.category, car.van);
  // A van has no quota: no week or quota badges.
  const quota = !only && !orderOnly(car.category, car.van);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {group && <GroupBadge car={car} />}
      {only && car.inWeek && units > 0 && <Badge tone="gold">Woche</Badge>}
      {quota && car.inWeek && car.quotaLeft > 0 && (
        <Badge tone="gold">
          Woche · noch {car.quotaLeft}/{car.quota}
        </Badge>
      )}
      {car.restock && <Badge tone="red">Kontingent erschöpft · Restock</Badge>}
      {quota && car.inWeek && car.quotaLeft === 0 && !car.restock && <Badge>Kontingent erschöpft</Badge>}
      {soldOut(car) && <Badge>Ausverkauft</Badge>}
      {units > 0 && (
        <Badge tone="green">
          <Icon icon={ShowroomIcon} size={12} />
          {only ? `${units} frei` : <>Aussteller vor Ort{units > 1 && ` · ${units}`}</>}
        </Badge>
      )}
      {car.units.some((u) => u.usedPurchase) && <AnkaufTag />}
      {onRequest(car) && <Badge>Auf Anfrage</Badge>}
    </div>
  );
}

/** One card per car in Verkaufen. */
export function CarCard({ car, selected, onSelect }: { car: CatalogCar; selected: boolean; onSelect: () => void }) {
  const only = unitOnly(car.category, car.van);
  const gone = soldOut(car);
  const range = only ? unitPriceRange(car) : null;
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={gone}
      aria-current={selected ? 'true' : undefined}
      title={gone ? 'Ausverkauft: kein freies Fahrzeug vorhanden.' : undefined}
      className={
        'group flex flex-col overflow-hidden rounded-[4px] border bg-white/[0.025] text-left transition ' +
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold ' +
        (gone ? 'cursor-not-allowed ' : 'hover:border-gold/50 hover:bg-white/[0.045] ') +
        (selected ? 'border-gold ring-1 ring-gold' : 'border-white/10')
      }
    >
      {/* A restock is still for sale, at a raised price: faded, not hidden. A sold-out Sondermodell/Börse car is faded and not for sale. */}
      <div
        className={`overflow-hidden border-b border-white/[0.06] transition ${
          gone ? 'opacity-35 grayscale' : car.restock ? 'opacity-45 grayscale-[60%] group-hover:opacity-80' : ''
        }`}
      >
        <CarImage car={car} className={gone ? '' : 'transition duration-300 group-hover:scale-[1.03]'} />
      </div>
      <div className={`flex flex-1 flex-col gap-2.5 p-3.5 ${gone ? 'opacity-60' : ''}`}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate font-display text-xl leading-tight text-white" title={car.name}>
              {car.name}
            </h3>
            <p className="truncate text-xs text-white/50">{car.maker}</p>
          </div>
          <span className="flex shrink-0 flex-col items-end pt-0.5">
            {gone ? (
              <span className="text-sm text-white/40">–</span>
            ) : range ? (
              <span className="text-sm font-semibold tabular-nums text-gold">{unitPriceText(range)}</span>
            ) : (
              <span className={`text-sm font-semibold tabular-nums ${car.restock ? 'text-red-200' : 'text-gold'}`}>
                {money(car.listPrice)}
              </span>
            )}
            {car.restock && (
              <span className="text-[11px] tabular-nums text-white/45">inkl. {money(car.restockShare)} Restock</span>
            )}
            {/* A van also sells to a business, at VK Gewerbe (the price above is VK Woche, for private customers). */}
            {!gone && groupOf(car) === CAR_GROUP.van && car.businessPrice !== null && (
              <span className="text-[11px] tabular-nums text-white/45">
                {car.saleTo === 'business' ? 'Nur Gewerbe' : 'Gewerbe'} {money(car.businessPrice)}
              </span>
            )}
          </span>
        </div>
        <div className="mt-auto">
          <CarBadges car={car} />
        </div>
      </div>
    </button>
  );
}
