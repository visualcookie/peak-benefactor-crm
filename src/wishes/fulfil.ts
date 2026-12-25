import { and, eq, exists, gte, inArray, ne, notExists, sql } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { cars, customers, sales, wishCars, wishContacts, wishes } from '../db/schema.js';

/** A Merkliste car the client has bought since the entry was made. */
export interface FulfilledCar {
  wishId: number;
  carId: number;
  customerName: string;
  carName: string;
}

/**
 * One-time cleanup (the rule of migration 0015, also run after the trial import): a car on a client's entry
 * is fulfilled when the client has a sale of it, not rejected, made on or after the entry's creation. The car
 * leaves the entry; its contacts stay. An entry left without cars goes too, with its contacts. Entries that
 * had no cars before (imported ones) stay.
 */
export async function fulfilWishes(db: Database): Promise<FulfilledCar[]> {
  const bought = exists(
    db
      .select({ one: sql`1` })
      .from(sales)
      .where(
        and(
          eq(sales.customerId, wishes.customerId),
          eq(sales.carId, wishCars.carId),
          ne(sales.approval, 'rejected'),
          gte(sales.createdAt, wishes.createdAt),
        ),
      ),
  );
  const found = await db
    .select({ wishId: wishCars.wishId, carId: wishCars.carId, customerName: customers.name, carName: cars.name })
    .from(wishCars)
    .innerJoin(wishes, eq(wishes.id, wishCars.wishId))
    .innerJoin(customers, eq(customers.id, wishes.customerId))
    .innerJoin(cars, eq(cars.id, wishCars.carId))
    .where(bought)
    .orderBy(customers.name, cars.name);
  if (!found.length) return found;

  await db.transaction(async (tx) => {
    for (const f of found) {
      await tx.delete(wishCars).where(and(eq(wishCars.wishId, f.wishId), eq(wishCars.carId, f.carId)));
    }
    const touched = [...new Set(found.map((f) => f.wishId))];
    const empty = (
      await tx
        .select({ id: wishes.id })
        .from(wishes)
        .where(
          and(
            inArray(wishes.id, touched),
            notExists(tx.select({ one: sql`1` }).from(wishCars).where(eq(wishCars.wishId, wishes.id))),
          ),
        )
    ).map((w) => w.id);
    if (!empty.length) return;
    // The connection doesn't enforce the cascade: contacts first, then the entry.
    await tx.delete(wishContacts).where(inArray(wishContacts.wishId, empty));
    await tx.delete(wishes).where(inArray(wishes.id, empty));
  });
  return found;
}
