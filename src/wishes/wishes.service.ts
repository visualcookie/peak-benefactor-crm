import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, eq, inArray, SQL } from 'drizzle-orm';
import { SessionUser } from '../auth/auth.service.js';
import { CatalogService, listed } from '../catalog.service.js';
import { CustomersService } from '../customers/customers.service.js';
import { Database } from '../db/database.js';
import { isUniqueViolation } from '../db/errors.js';
import { cars, customers, users, wishCars, wishes } from '../db/schema.js';
import { berlinDay, carAvailable, wishDue, wishOpen, type WishStatus } from '../domain/rules.js';

/** A database transaction, or the database itself. */
type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** One Merkliste entry as the API returns it. */
export interface WishEntry {
  id: number;
  customerId: number;
  customerName: string;
  phone: string;
  sellerId: number | null;
  sellerName: string | null;
  /** In position order; a removed car keeps its name and is never available. */
  cars: { id: number; name: string; available: boolean }[];
  budget: number | null;
  status: WishStatus;
  callbackOn: string | null;
  note: string;
  createdAt: string;
  due: 'callback' | 'available' | null;
}

export interface NewWish {
  /** An existing customer; otherwise customerName finds or creates one. */
  customerId?: number;
  customerName: string;
  phone?: string;
  carIds: number[];
  budget?: number;
  callbackOn?: string;
  note?: string;
}

/** null clears budget or callbackOn. */
export interface WishChanges {
  carIds?: number[];
  budget?: number | null;
  status?: WishStatus;
  callbackOn?: string | null;
  note?: string;
}

const EXISTS = 'Für diesen Kunden gibt es schon einen Eintrag.';
const NOT_FOUND = 'Eintrag nicht gefunden.';

/** The client wish list (Merkliste): everyone sees and edits every entry. */
@Injectable()
export class WishesService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly catalog: CatalogService,
    private readonly customers: CustomersService,
  ) {}

  /** All entries, due ones first, then the longest waiting; and the most wanted cars among open entries. */
  async list() {
    const entries = await this.entries();
    const rank = (e: WishEntry) => (e.due ? 0 : 1);
    entries.sort((a, b) => rank(a) - rank(b) || a.createdAt.localeCompare(b.createdAt) || a.id - b.id);

    const counts = new Map<number, { carId: number; name: string; count: number }>();
    for (const e of entries.filter((e) => wishOpen(e.status))) {
      for (const car of e.cars) {
        const seen = counts.get(car.id) ?? { carId: car.id, name: car.name, count: 0 };
        seen.count++;
        counts.set(car.id, seen);
      }
    }
    const mostWanted = [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'de'));
    return { entries, mostWanted };
  }

  async forCustomer(customerId: number): Promise<WishEntry | null> {
    const [entry] = await this.entries(eq(wishes.customerId, customerId));
    return entry ?? null;
  }

  async create(user: SessionUser, input: NewWish): Promise<{ id: number }> {
    await this.checkCars(input.carIds);
    const customer = await this.customers.resolve(input.customerId, input.customerName, (input.phone ?? '').trim());
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx.insert(wishes).values({
          customerId: customer.id,
          sellerId: user.id,
          budget: input.budget ?? null,
          callbackOn: input.callbackOn ?? null,
          note: (input.note ?? '').trim(),
          createdAt: new Date().toISOString(),
        }).returning({ id: wishes.id });
        await this.setCars(tx, row.id, input.carIds);
        return row;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException(EXISTS);
      throw e;
    }
  }

  async update(id: number, changes: WishChanges): Promise<void> {
    if (changes.carIds !== undefined) await this.checkCars(changes.carIds);
    const set: Partial<typeof wishes.$inferInsert> = {};
    if (changes.budget !== undefined) set.budget = changes.budget;
    if (changes.status !== undefined) set.status = changes.status;
    if (changes.callbackOn !== undefined) set.callbackOn = changes.callbackOn;
    if (changes.note !== undefined) set.note = changes.note.trim();
    await this.db.transaction(async (tx) => {
      const [row] = Object.keys(set).length
        ? await tx.update(wishes).set(set).where(eq(wishes.id, id)).returning({ id: wishes.id })
        : await tx.select({ id: wishes.id }).from(wishes).where(eq(wishes.id, id));
      if (!row) throw new NotFoundException(NOT_FOUND);
      if (changes.carIds !== undefined) {
        await tx.delete(wishCars).where(eq(wishCars.wishId, id));
        await this.setCars(tx, id, changes.carIds);
      }
    });
  }

  /** Management only (the controller checks); everyone else sets "Abgesagt". */
  async remove(id: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      // The connection doesn't enforce the cascade, so the cars go first, explicitly.
      await tx.delete(wishCars).where(eq(wishCars.wishId, id));
      const [row] = await tx.delete(wishes).where(eq(wishes.id, id)).returning({ id: wishes.id });
      if (!row) throw new NotFoundException(NOT_FOUND);
    });
  }

  /** A sale of carId to the customer: their open or contacted entry that lists the car is sold. */
  async markSold(customerId: number, carId: number, tx: Database | Tx = this.db): Promise<void> {
    const listing = tx.select({ id: wishCars.wishId }).from(wishCars).where(eq(wishCars.carId, carId));
    await tx.update(wishes).set({ status: 'sold' }).where(and(
      eq(wishes.customerId, customerId),
      inArray(wishes.status, ['open', 'contacted']),
      inArray(wishes.id, listing),
    ));
  }

  /** Only cars in the list (not removed); the DTO already refuses none, more than 3 and duplicates. */
  private async checkCars(carIds: number[]) {
    const found = await this.db.select({ id: cars.id }).from(cars).where(and(inArray(cars.id, carIds), listed));
    if (found.length !== new Set(carIds).size) throw new BadRequestException('Fahrzeug nicht gefunden.');
  }

  private async setCars(tx: Tx, wishId: number, carIds: number[]) {
    await tx.insert(wishCars).values(carIds.map((carId, position) => ({ wishId, carId, position })));
  }

  private async entries(where?: SQL): Promise<WishEntry[]> {
    const rows = await this.db
      .select({ wish: wishes, customerName: customers.name, phone: customers.phone, sellerName: users.name })
      .from(wishes)
      .innerJoin(customers, eq(wishes.customerId, customers.id))
      .leftJoin(users, eq(wishes.sellerId, users.id))
      .where(where);
    if (rows.length === 0) return [];
    const [carRows, catalog] = await Promise.all([
      this.db.select({ wishId: wishCars.wishId, id: cars.id, name: cars.name })
        .from(wishCars)
        .innerJoin(cars, eq(wishCars.carId, cars.id))
        .where(inArray(wishCars.wishId, rows.map((r) => r.wish.id)))
        .orderBy(asc(wishCars.position)),
      this.catalog.entries(),
    ]);
    // A removed car is not in the catalogue, so it is never available.
    const available = new Set(catalog
      .filter((c) => carAvailable({ category: c.category, inWeek: c.inWeek, freeUnits: c.units.length }))
      .map((c) => c.id));
    const today = berlinDay();
    return rows.map(({ wish, customerName, phone, sellerName }) => {
      const wished = carRows.filter((c) => c.wishId === wish.id)
        .map(({ id, name }) => ({ id, name, available: available.has(id) }));
      return {
        id: wish.id,
        customerId: wish.customerId,
        customerName,
        phone,
        sellerId: wish.sellerId,
        sellerName,
        cars: wished,
        budget: wish.budget,
        status: wish.status,
        callbackOn: wish.callbackOn,
        note: wish.note,
        createdAt: wish.createdAt,
        due: wishDue({ status: wish.status, callbackOn: wish.callbackOn, anyAvailable: wished.some((c) => c.available) }, today),
      };
    });
  }
}
