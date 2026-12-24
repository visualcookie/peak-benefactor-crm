import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { asc, eq, inArray } from 'drizzle-orm';
import { Database } from '../db/database.js';
import { isUniqueViolation } from '../db/errors.js';
import { customers, sales, wishCars, wishes } from '../db/schema.js';
import { discountPercent, reservationExpired } from '../domain/rules.js';

/** How a name is compared: "  vera LOYAL " is Vera Loyal. */
export const nameKey = (name: string) => name.trim().toLowerCase();

type SaleRow = Pick<typeof sales.$inferSelect,
  'customerId' | 'salePrice' | 'costPrice' | 'listPrice' | 'status' | 'approval' | 'reservedUntil' | 'createdAt' | 'plate'>;

/**
 * What a customer has bought. A purchase is a sale past "Reserviert" (paid); open reservations are
 * counted on their own, rejected or run-out ones not at all.
 */
export function customerStats(rows: SaleRow[]) {
  const bought = rows.filter((s) => s.status !== 'reserved');
  const discounts = bought.map((s) => discountPercent(s.listPrice, s.salePrice));
  return {
    purchases: bought.length,
    reserved: rows.filter((s) => s.status === 'reserved' && s.approval !== 'rejected' && !reservationExpired(s)).length,
    revenue: bought.reduce((sum, s) => sum + s.salePrice, 0),
    profit: bought.reduce((sum, s) => sum + s.salePrice - s.costPrice, 0),
    /** Average Rabatt in percent, one decimal; null without purchases. */
    avgDiscount: discounts.length ? Math.round((discounts.reduce((a, b) => a + b, 0) / discounts.length) * 10) / 10 : null,
    lastPurchase: bought.reduce<string | null>((last, s) => (last === null || s.createdAt > last ? s.createdAt : last), null),
    /** Kennzeichen of their cars, for the search. */
    plates: [...new Set(rows.map((s) => s.plate).filter(Boolean))],
  };
}

@Injectable()
export class CustomersService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Every customer with what they bought, the most recent buyer first. Everyone sees everything. */
  async list() {
    const [people, rows] = await Promise.all([
      this.db.select().from(customers).orderBy(asc(customers.name)),
      this.db.select().from(sales),
    ]);
    const byCustomer = new Map<number | null, typeof rows>();
    for (const s of rows) byCustomer.set(s.customerId, [...(byCustomer.get(s.customerId) ?? []), s]);
    return people
      .map(({ nameKey: _k, ...c }) => ({ ...c, ...customerStats(byCustomer.get(c.id) ?? []) }))
      .sort((a, b) => (b.lastPurchase ?? '').localeCompare(a.lastPurchase ?? ''));
  }

  async get(id: number) {
    const [c] = await this.db.select().from(customers).where(eq(customers.id, id));
    if (!c) throw new NotFoundException('Kunde nicht gefunden.');
    const rows = await this.db.select().from(sales).where(eq(sales.customerId, id));
    const { nameKey: _k, ...rest } = c;
    return { ...rest, ...customerStats(rows) };
  }

  /**
   * The customer of a new sale: the chosen one, else the one with this name, else a new one.
   * A phone number given with the sale replaces the known one.
   */
  async resolve(id: number | undefined, name: string, phone: string) {
    let [c] = id !== undefined
      ? await this.db.select().from(customers).where(eq(customers.id, id))
      : await this.db.select().from(customers).where(eq(customers.nameKey, nameKey(name)));
    if (!c && id !== undefined) throw new NotFoundException('Kunde nicht gefunden.');
    if (!c) {
      [c] = await this.db.insert(customers)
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
  async remove(id: number) {
    await this.db.transaction(async (tx) => {
      const own = tx.select({ id: wishes.id }).from(wishes).where(eq(wishes.customerId, id));
      await tx.delete(wishCars).where(inArray(wishCars.wishId, own));
      await tx.delete(wishes).where(eq(wishes.customerId, id));
      await tx.update(sales).set({ customerId: null }).where(eq(sales.customerId, id));
      const [row] = await tx.delete(customers).where(eq(customers.id, id)).returning({ id: customers.id });
      if (!row) throw new NotFoundException('Kunde nicht gefunden.');
    });
  }

  async update(id: number, changes: { name?: string; phone?: string; note?: string }) {
    const set: Partial<typeof customers.$inferInsert> = {};
    if (changes.name !== undefined) {
      if (!changes.name.trim()) throw new BadRequestException('Bitte einen Namen angeben.');
      set.name = changes.name.trim();
      set.nameKey = nameKey(changes.name);
    }
    if (changes.phone !== undefined) set.phone = changes.phone.trim();
    if (changes.note !== undefined) set.note = changes.note.trim();
    if (Object.keys(set).length === 0) {
      await this.get(id);
      return;
    }
    try {
      const [row] = await this.db.update(customers).set(set).where(eq(customers.id, id)).returning({ id: customers.id });
      if (!row) throw new NotFoundException('Kunde nicht gefunden.');
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictException('Einen Kunden mit diesem Namen gibt es schon.');
      throw e;
    }
  }
}
