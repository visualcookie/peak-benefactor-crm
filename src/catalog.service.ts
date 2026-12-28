import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, isNotNull, isNull, notExists, notInArray } from 'drizzle-orm';
import { Database } from './db/database.js';
import { cars, sales, showroomUnits, weeklyCars } from './db/schema.js';
import {
  catalogPrice,
  holdsCar,
  listPrice,
  orderOnly,
  restockShare,
  unitOnly,
  unitPrice,
  weekPrice,
  weekStart,
} from './domain/rules.js';
import { SettingsService } from './settings.service.js';

type Car = typeof cars.$inferSelect;
/** removable: no sale refers to it, not even a rejected one (DELETE /api/showroom/:id would refuse). */
type FreeUnit = typeof showroomUnits.$inferSelect & { removable: boolean };
/** listPrice: what a sale of this unit starts from (own EK and margin for Sondermodell/Börse, else the model's VK Woche). */
type Unit = FreeUnit & { listPrice: number };

/** A car with this week's state and calculated prices, including purchase prices (for everyone). */
export interface CatalogEntry extends Omit<Car, 'image' | 'removedAt'> {
  weekPrice: number;
  catalogPrice: number | null;
  /** Price a sale starts from when not selling the showroom unit itself. */
  listPrice: number;
  /** The weekly quota is used up and no showroom unit is free: a new sale is a restock. Never for unit-only cars. */
  restock: boolean;
  /** What a restock adds to price and EK (category restock price / weekly quota, rounded up to 1,000). */
  restockShare: number;
  imageUrl: string | null;
  inWeek: boolean;
  quota: number;
  /** For unit-only cars in the week: the number of free units. */
  quotaLeft: number;
  /** Sales from this week's quota (may exceed a lowered quota). */
  soldInWeek: number;
  /** Free units that can be sold. */
  units: Unit[];
  /** Free units management keeps (notForSale): never sold, not counted as stock to sell. */
  heldUnits: Unit[];
}

export const imageUrl = (file: string | null) => (file ? `/media/cars/${file}` : null);

/** Cars in the list; removed ones stay in the table only for their sales. */
export const listed = isNull(cars.removedAt);

/**
 * One showroom unit of the car that is not sold: no sale refers to it, or only a reservation or a van on hold (also a
 * rejected or expired one). Undefined when there is none.
 */
export async function unsoldUnit(db: Database, carId: number) {
  const [unit] = await db
    .select({ id: showroomUnits.id })
    .from(showroomUnits)
    .where(
      and(
        eq(showroomUnits.carId, carId),
        notExists(
          db
            .select()
            .from(sales)
            .where(and(eq(sales.showroomUnitId, showroomUnits.id), notInArray(sales.status, ['reserved', 'onHold']))),
        ),
      ),
    )
    .limit(1);
  return unit;
}

/**
 * A salesman sees it: in this week (with quota left or as a restock), a free showroom unit (Lagerfahrzeug),
 * or a van (always ordered). A sold-out Sondermodell or Börse car stays in the week (shown as "Ausverkauft");
 * the sale itself is refused.
 */
export const sellableBySalesman = (e: CatalogEntry) => e.inWeek || e.units.length > 0 || orderOnly(e.category, e.van);

@Injectable()
export class CatalogService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly settings: SettingsService,
  ) {}

  /** Showroom units no sale holds (a rejected or expired one frees its unit), oldest purchase first. */
  async freeUnits(): Promise<FreeUnit[]> {
    const units = await this.db.select().from(showroomUnits).orderBy(showroomUnits.boughtAt, showroomUnits.id);
    const referenced = await this.db
      .select({
        id: sales.showroomUnitId,
        approval: sales.approval,
        status: sales.status,
        reservedUntil: sales.reservedUntil,
      })
      .from(sales)
      .where(isNotNull(sales.showroomUnitId));
    const takenIds = new Set(referenced.filter((r) => holdsCar(r)).map((r) => r.id));
    const referencedIds = new Set(referenced.map((r) => r.id));
    return units.filter((u) => !takenIds.has(u.id)).map((u) => ({ ...u, removable: !referencedIds.has(u.id) }));
  }

  async entries(week = weekStart()): Promise<CatalogEntry[]> {
    const [all, weekly, units, used, markup] = await Promise.all([
      this.db.select().from(cars).where(listed).orderBy(cars.name),
      this.db.select().from(weeklyCars).where(eq(weeklyCars.weekStart, week)),
      this.freeUnits(),
      this.db
        .select({
          carId: sales.carId,
          approval: sales.approval,
          status: sales.status,
          reservedUntil: sales.reservedUntil,
        })
        .from(sales)
        .where(and(eq(sales.weekStart, week), eq(sales.fromQuota, true)))
        .then((rows) => rows.filter((r) => holdsCar(r))),
      this.settings.catalogMarkup(),
    ]);
    return all.map(({ image, removedAt: _removed, ...car }) => {
      const w = weekly.find((x) => x.carId === car.id);
      const only = unitOnly(car.category, car.van);
      // A van is ordered without quota: it has neither quota left nor a restock.
      const order = orderOnly(car.category, car.van);
      const prices = {
        weekPrice: weekPrice(car.costPrice, car.margin),
        catalogPrice: catalogPrice(car.costPrice, car.category, markup),
      };
      const mine = units
        .filter((u) => u.carId === car.id)
        .map((u) => ({ ...u, listPrice: only ? unitPrice(u, car) : prices.weekPrice }));
      // Units not for sale are listed apart; for selling, quota and restock they don't exist.
      const own = mine.filter((u) => !u.notForSale);
      const sold = used.filter((u) => u.carId === car.id).length;
      // A unit-only car is never ordered: what is left in the week is its free units.
      const quotaLeft = !w || order ? 0 : only ? own.length : Math.max(0, w.quota - sold);
      const restock = Boolean(w) && !only && !order && quotaLeft === 0 && own.length === 0;
      const share = restockShare(car.category, w?.quota ?? 0);
      return {
        ...car,
        ...prices,
        listPrice: listPrice({
          ...prices,
          inWeek: Boolean(w),
          restock: restock ? share : 0,
          hasFreeUnit: own.length > 0,
          sellsShowroomUnit: false,
        }),
        restock,
        restockShare: share,
        imageUrl: imageUrl(image),
        inWeek: Boolean(w),
        quota: w?.quota ?? 0,
        quotaLeft,
        soldInWeek: sold,
        units: own,
        heldUnits: mine.filter((u) => u.notForSale),
      };
    });
  }
}
