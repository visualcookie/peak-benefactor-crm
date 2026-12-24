import type { CatalogCar } from '../lib/api.ts';
import { CATEGORY, money } from '../lib/format.ts';
import { Badge, CarImage } from '../ui/display.tsx';

/** In this week's catalogue with quota left. */
export const orderable = (car: CatalogCar) => car.inWeek && car.quotaLeft > 0;

/** What a salesman may sell: a week car (with quota left or as a restock), or a car with a free showroom unit. */
export const sellable = (car: CatalogCar) => car.inWeek || car.units.length > 0;

/** Not in the week and no showroom unit: only management can order it. */
export const onRequest = (car: CatalogCar) => !car.inWeek && car.units.length === 0;

/** The availability badges of a car (week state and showroom units). */
export function CarBadges({ car }: { car: CatalogCar }) {
  const units = car.units.length;
  return (
    <div className="flex flex-wrap gap-1.5">
      {car.inWeek && car.quotaLeft > 0 && <Badge tone="gold">Woche · noch {car.quotaLeft}/{car.quota}</Badge>}
      {car.restock && <Badge tone="red">Kontingent erschöpft · Restock</Badge>}
      {car.inWeek && car.quotaLeft === 0 && !car.restock && <Badge>Kontingent erschöpft</Badge>}
      {units > 0 && <Badge tone="green">Aussteller vor Ort{units > 1 && ` · ${units}`}</Badge>}
      {onRequest(car) && <Badge>Auf Anfrage</Badge>}
    </div>
  );
}

export function CarCard({ car, selected, onSelect }: { car: CatalogCar; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? 'true' : undefined}
      className={
        'group flex flex-col overflow-hidden rounded-[4px] border bg-white/[0.025] text-left transition ' +
        'hover:border-gold/50 hover:bg-white/[0.045] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold ' +
        (selected ? 'border-gold ring-1 ring-gold' : 'border-white/10')
      }
    >
      {/* A restock is still for sale, at a raised price: faded, not hidden. */}
      <div className={`overflow-hidden border-b border-white/[0.06] transition ${car.restock ? 'opacity-45 grayscale-[60%] group-hover:opacity-80' : ''}`}>
        <CarImage car={car} className="transition duration-300 group-hover:scale-[1.03]" />
      </div>
      <div className="flex flex-1 flex-col gap-2.5 p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate font-display text-xl leading-tight text-white" title={car.name}>{car.name}</h3>
            <p className="truncate text-xs text-white/50">
              {car.maker}{car.category !== 'none' && <span className="text-white/30"> · {CATEGORY[car.category]}</span>}
            </p>
          </div>
          <span className="flex shrink-0 flex-col items-end pt-0.5">
            <span className={`text-sm font-semibold tabular-nums ${car.restock ? 'text-red-200' : 'text-gold'}`}>{money(car.listPrice)}</span>
            {car.restock && <span className="text-[11px] tabular-nums text-white/45">inkl. {money(car.restockShare)} Restock</span>}
          </span>
        </div>
        <div className="mt-auto">
          <CarBadges car={car} />
        </div>
      </div>
    </button>
  );
}
