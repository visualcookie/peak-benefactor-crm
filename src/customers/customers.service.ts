import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { asc, eq, inArray } from 'drizzle-orm';
import { ActivityService } from '../activity/activity.service.js';
import { Database } from '../db/database.js';
import { isUniqueViolation } from '../db/errors.js';
import { customers, sales, wishCars, wishContacts, wishes } from '../db/schema.js';
import { discountPercent, formatPhone, reservationExpired, unpaid, wishOpen } from '../domain/rules.js';

/** How a name is compared: "  vera LOYAL " is Vera Loyal. */
export const nameKey = (name: string) => name.trim().toLowerCase();

type SaleRow = Pick<
  typeof sales.$inferSelect,
  | 'customerId'
  | 'salePrice'
  | 'costPrice'
  | 'listPrice'
  | 'status'
  | 'approval'
  | 'reservedUntil'
  | 'createdAt'
  | 'plate'
  | 'discountKnown'
>;

/**
 * What a customer has bought. A purchase is a sale past "Reserviert" or "Zurückgestellt" (paid); open
 * reservations and vans on hold are counted on their own, rejected or run-out ones not at all.
 */
export function customerStats(rows: SaleRow[]) {
  const bought = rows.filter((s) => !unpaid(s.status));
  const discounts = bought.filter((s) => s.discountKnown).map((s) => discountPercent(s.listPrice, s.salePrice));
  return {
    purchases: bought.length,
    reserved: rows.filter((s) => s.status === 'reserved' && s.approval !== 'rejected' && !reservationExpired(s)).length,
    /** Van sales on hold (Zurückgestellt), not rejected: open like a reservation, but not one. */
    onHold: rows.filter((s) => s.status === 'onHold' && s.approval !== 'rejected').length,
    revenue: bought.reduce((sum, s) => sum + s.salePrice, 0),
    profit: bought.reduce((sum, s) => sum + s.salePrice - s.costPrice, 0),
    /** Average Rabatt in percent, one decimal, over purchases with a known Rabatt; null without any. */
    avgDiscount: discounts.length
      ? Math.round((discounts.reduce((a, b) => a + b, 0) / discounts.length) * 10) / 10
      : null,
    lastPurchase: bought.reduce<string | null>(
      (last, s) => (last === null || s.createdAt > last ? s.createdAt : last),
      null,
    ),
    /** Kennzeichen of their cars, for the search. */
    plates: [...new Set(rows.map((s) => s.plate).filter(Boolean))],
    /** All their sales, reservations included: 0 is a client without any purchase. */
    saleCount: rows.length,
  };
}

@Injectable()
export class CustomersService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly activity: ActivityService,
  ) {}

  /** Every customer with what they bought, the most recent buyer first. Everyone sees everything. */
  async list() {
    const [people, rows, wished] = await Promise.all([
      this.db.select().from(customers).orderBy(asc(customers.name)),
      this.db.select().from(sales),
      this.db.select({ customerId: wishes.customerId }).from(wishes),
    ]);
    const withWish = new Set(wished.map((w) => w.customerId));
    const byCustomer = new Map<number | null, typeof rows>();
    for (const s of rows) byCustomer.set(s.customerId, [...(byCustomer.get(s.customerId) ?? []), s]);
    return people
      .map(({ nameKey: _k, ...c }) => ({
        ...c,
        hasWish: withWish.has(c.id),
        ...customerStats(byCustomer.get(c.id) ?? []),
      }))
      .sort((a, b) => (b.lastPurchase ?? '').localeCompare(a.lastPurchase ?? ''));
  }

  async get(id: number) {
    const [c] = await this.db.select().from(customers).where(eq(customers.id, id));
    if (!c) throw new NotFoundException('Kunde nicht gefunden.');
    const rows = await this.db.select().from(sales).where(eq(sales.customerId, id));
    const [wish] = await this.db.select({ id: wishes.id }).from(wishes).where(eq(wishes.customerId, id));
    const { nameKey: _k, ...rest } = c;
    return { ...rest, hasWish: !!wish, ...customerStats(rows) };
  }

  /**
   * The customer of a new sale: the chosen one, else the one with this name, else a new one.
   * A phone number given with the sale replaces the known one.
   */
  async resolve(id: number | undefined, name: string, rawPhone: string) {
    const phone = formatPhone(rawPhone);
    let [c] =
      id !== undefined
        ? await this.db.select().from(customers).where(eq(customers.id, id))
        : await this.db
            .select()
            .from(customers)
            .where(eq(customers.nameKey, nameKey(name)));
    if (!c && id !== undefined) throw new NotFoundException('Kunde nicht gefunden.');
    if (!c) {
      [c] = await this.db
        .insert(customers)
        .values({ name: name.trim(), nameKey: nameKey(name), phone, createdAt: new Date().toISOString() })
        .returning();
    } else if (phone && phone !== c.phone) {
      [c] = await this.db.update(customers).set({ phone }).where(eq(customers.id, c.id)).returning();
    }
    return c;
  }

  /**
   * Removes the customer from the list. Their sales stay, with the name as at the sale, unlinked.
   * Their Merkliste entry goes with them (the connection doesn't enforce the cascade, so explicitly).
   */
  async remove(userId: number, id: number) {
    await this.db.transaction(async (tx) => {
      const own = tx.select({ id: wishes.id }).from(wishes).where(eq(wishes.customerId, id));
      await tx.delete(wishContacts).where(inArray(wishContacts.wishId, own));
      await tx.delete(wishCars).where(inArray(wishCars.wishId, own));
      await tx.delete(wishes).where(eq(wishes.customerId, id));
      await tx.update(sales).set({ customerId: null }).where(eq(sales.customerId, id));
      const [row] = await tx.delete(customers).where(eq(customers.id, id)).returning({ name: customers.name });
      if (!row) throw new NotFoundException('Kunde nicht gefunden.');
      await this.activity.log(tx, userId, 'customer.delete', `Kunde ${row.name} gelöscht`);
    });
  }

  /**
   * Merges client `id` into `intoId` and deletes it. The sales move (with the name and phone as at the sale);
   * the Merkliste entry moves, or is combined with the kept one: its car rows first, then the merged entry's open cars,
   * any number; all contacts move to the kept entry, notes joined.
   * An empty phone or note of the kept client is filled from the merged one.
   */
  async merge(userId: number, id: number, intoId: number) {
    if (id === intoId) throw new BadRequestException('Ein Kunde kann nicht mit sich selbst zusammengeführt werden.');
    await this.db.transaction(async (tx) => {
      const [from] = await tx.select().from(customers).where(eq(customers.id, id));
      const [into] = await tx.select().from(customers).where(eq(customers.id, intoId));
      if (!from || !into) throw new NotFoundException('Kunde nicht gefunden.');

      await tx.update(sales).set({ customerId: intoId }).where(eq(sales.customerId, id));

      const [fromWish] = await tx.select().from(wishes).where(eq(wishes.customerId, id));
      const [intoWish] = await tx.select().from(wishes).where(eq(wishes.customerId, intoId));
      if (fromWish && !intoWish) {
        await tx.update(wishes).set({ customerId: intoId }).where(eq(wishes.id, fromWish.id));
      } else if (fromWish && intoWish) {
        const carsOf = (wishId: number) =>
          tx.select().from(wishCars).where(eq(wishCars.wishId, wishId)).orderBy(asc(wishCars.position));
        // The kept entry keeps its car rows; the merged entry's open cars it doesn't list follow, with their
        // own state. Sold or cancelled cars of the merged entry are no wish any more.
        const kept = await carsOf(intoWish.id);
        const fresh = (await carsOf(fromWish.id)).filter(
          (c) => wishOpen(c.status) && !kept.some((k) => k.carId === c.carId),
        );
        await tx.delete(wishCars).where(eq(wishCars.wishId, fromWish.id));
        // Imported entries may have no cars; an empty insert would fail.
        if (fresh.length) {
          await tx
            .insert(wishCars)
            .values(
              fresh.map((c, i) => ({ ...c, wishId: intoWish.id, position: (kept.at(-1)?.position ?? -1) + 1 + i })),
            );
        }
        await tx.update(wishContacts).set({ wishId: intoWish.id }).where(eq(wishContacts.wishId, fromWish.id));
        const note = [intoWish.note, fromWish.note]
          .map((n) => n.trim())
          .filter(Boolean)
          .join(' / ');
        await tx.update(wishes).set({ note }).where(eq(wishes.id, intoWish.id));
        await tx.delete(wishes).where(eq(wishes.id, fromWish.id));
      }

      const fill: Partial<typeof customers.$inferInsert> = {};
      if (!into.phone.trim() && from.phone.trim()) fill.phone = from.phone;
      if (!into.note.trim() && from.note.trim()) fill.note = from.note;
      if (Object.keys(fill).length) await tx.update(customers).set(fill).where(eq(customers.id, intoId));

      await tx.delete(customers).where(eq(customers.id, id));
      await this.activity.log(
        tx,
        userId,
        'customer.merge',
        `${from.name} mit ${into.name} zusammengeführt`,
        `/kunden/${intoId}`,
      );
    });
  }

  async update(userId: number, id: number, changes: { name?: string; phone?: string; note?: string }) {
    const set: Partial<typeof customers.$inferInsert> = {};
    if (changes.name !== undefined) {
      if (!changes.name.trim()) throw new BadRequestException('Bitte einen Namen angeben.');
      set.name = changes.name.trim();
      set.nameKey = nameKey(changes.name);
    }
    if (changes.phone !== undefined) set.phone = formatPhone(changes.phone);
    if (changes.note !== undefined) set.note = changes.note.trim();
    if (Object.keys(set).length === 0) {
      await this.get(id);
      return;
    }
    try {
      await this.db.transaction(async (tx) => {
        const [row] = await tx
          .update(customers)
          .set(set)
          .where(eq(customers.id, id))
          .returning({ name: customers.name });
        if (!row) throw new NotFoundException('Kunde nicht gefunden.');
        await this.activity.log(tx, userId, 'customer.update', `Kunde ${row.name} bearbeitet`, `/kunden/${id}`);
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('Einen Kunden mit diesem Namen gibt es schon.');
      throw e;
    }
  }
}
