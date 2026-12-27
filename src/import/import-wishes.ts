// Imports the Merkliste from a CSV export of the tab "Reservierungen 2.0".
// Usage: npm run import:merkliste -- <file.csv> [--dry-run]
// Cars are matched by name (case and spaces ignored), sellers by name (case ignored), customers by name.
// A customer who already has an entry (in the database or earlier in the file) gets the new cars merged into it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { nameKey } from '../customers/customers.service.js';
import type { Database } from '../db/database.js';
import { cars, customers, users, wishCars, wishes } from '../db/schema.js';
import { formatPhone } from '../domain/rules.js';
import { isMain } from './cli.js';
import { parseWishesCsv, type WishRow } from './wishes-sheet.js';

/** Writes the Merkliste (unless dryRun, in one transaction) and returns what happened plus the report lines. */
export async function runWishes(db: Database, rows: WishRow[], { dryRun = false } = {}) {
  const carKey = (name: string) => name.toLowerCase().replace(/\s+/g, '');
  const carByKey = new Map(
    (await db.select().from(cars).where(isNull(cars.removedAt))).map((c) => [carKey(c.name), c.id]),
  );
  const userByName = new Map((await db.select().from(users)).map((u) => [u.name.toLowerCase(), u.id]));

  interface CustomerState {
    id: number | null;
    name: string;
    phone: string;
    newPhone: string;
  }
  interface WishState {
    id: number | null;
    carIds: number[];
    added: number[];
    addedRows: Map<number, WishRow>;
    note: string;
    newNote: string;
  }
  const customerByKey = new Map<string, CustomerState>();
  for (const c of await db.select().from(customers)) {
    customerByKey.set(c.nameKey, { id: c.id, name: c.name, phone: c.phone, newPhone: c.phone });
  }
  const wishByCustomer = new Map<number, WishState>(); // existing wishes, by customer id
  const existingCars = await db.select().from(wishCars).orderBy(wishCars.position);
  for (const w of await db.select().from(wishes)) {
    const ids = existingCars.filter((c) => c.wishId === w.id).map((c) => c.carId);
    wishByCustomer.set(w.customerId, {
      id: w.id,
      carIds: ids,
      added: [],
      addedRows: new Map(),
      note: w.note,
      newNote: w.note,
    });
  }

  interface NewWish {
    key: string;
    row: WishRow;
    sellerId: number | null;
    carIds: number[];
    note: string;
    /** The sheet row each car came from: its status, budget and callback go on the car. */
    rowOf: Map<number, WishRow>;
  }
  const mergedLine = (row: { customer: string; line: number }) => `${row.customer} (Zeile ${row.line})`;
  const newWishes = new Map<string, NewWish>(); // wishes created by this file, by customer key
  const mergedInto = new Map<WishState, number[]>();
  const added: string[] = [];
  const merged: string[] = [];
  const withoutCar: string[] = [];
  const allCars = await db.select().from(cars);
  const categoryById = new Map(allCars.map((c) => [c.id, c.category]));
  /** The per-car state from a sheet row; a budget only on a Börse car. */
  const carState = (carId: number, row: WishRow) => ({
    status: row.status,
    callbackOn: row.callbackOn,
    budget: categoryById.get(carId) === 'exchange' ? row.budget : null,
  });

  /** Adds the pieces to a note, separated by " / ", skipping text the note already contains (reruns stay idempotent). */
  const appendNote = (note: string, ...pieces: string[]) =>
    pieces.filter(Boolean).reduce((n, p) => (n.includes(p) ? n : n ? `${n} / ${p}` : p), note);
  const skipped: string[] = [];
  const unknownCars = new Set<string>();
  const unknownSellers = new Set<string>();

  for (const row of rows) {
    const known: number[] = [];
    const unknown: string[] = [];
    for (const name of row.cars) {
      const id = carByKey.get(carKey(name));
      if (id === undefined) {
        unknown.push(name);
        unknownCars.add(name);
      } else if (!known.includes(id)) known.push(id);
    }
    if (!known.length && !row.note) {
      skipped.push(`Zeile ${row.line} „${row.customer}“: kein bekanntes Fahrzeug und keine Notiz`);
      continue;
    }
    const unknownText = unknown.length ? `Nicht im Katalog: ${unknown.join(', ')}` : '';
    const note = appendNote('', row.note, unknownText);
    let sellerId: number | null = null;
    if (row.seller) {
      sellerId = userByName.get(row.seller.toLowerCase()) ?? null;
      if (sellerId === null) unknownSellers.add(row.seller);
    }

    const key = nameKey(row.customer);
    let customer = customerByKey.get(key);
    if (!customer) {
      customer = { id: null, name: row.customer, phone: '', newPhone: '' };
      customerByKey.set(key, customer);
    }
    if (!customer.newPhone && row.phone) customer.newPhone = formatPhone(row.phone);

    const earlier = newWishes.get(key);
    const stored = customer.id === null ? undefined : wishByCustomer.get(customer.id);
    if (earlier) {
      const fresh = known.filter((id) => !earlier.carIds.includes(id));
      earlier.carIds.push(...fresh);
      for (const id of fresh) earlier.rowOf.set(id, row);
      earlier.note = appendNote(earlier.note, row.note, unknownText);
      merged.push(mergedLine(row));
    } else if (stored) {
      const have = [...stored.carIds, ...stored.added];
      const fresh = known.filter((id) => !have.includes(id));
      stored.added.push(...fresh);
      for (const id of fresh) stored.addedRows.set(id, row);
      stored.newNote = appendNote(stored.newNote, row.note, unknownText);
      mergedInto.set(stored, stored.added);
      merged.push(mergedLine(row));
    } else {
      const carIds = [...known];
      newWishes.set(key, { key, row, sellerId, carIds, note, rowOf: new Map(carIds.map((id) => [id, row])) });
      added.push(`${row.customer} (${known.length} Fahrzeuge)`);
      if (!known.length) withoutCar.push(`${row.customer} (Zeile ${row.line})`);
    }
  }

  if (!dryRun) {
    // One transaction: the whole file or nothing.
    await db.transaction(async (tx) => {
      const now = new Date().toISOString();
      const idOf = async (key: string) => {
        const c = customerByKey.get(key)!;
        if (c.id === null) {
          const [made] = await tx
            .insert(customers)
            .values({ name: c.name, nameKey: key, phone: c.newPhone, createdAt: now })
            .returning();
          c.id = made.id;
          c.phone = c.newPhone;
        }
        return c.id;
      };
      for (const w of newWishes.values()) {
        const customerId = await idOf(w.key);
        const [made] = await tx
          .insert(wishes)
          .values({
            customerId,
            sellerId: w.sellerId,
            note: w.note,
            createdAt: w.row.createdAt ?? now,
          })
          .returning();
        for (const [position, carId] of w.carIds.entries()) {
          await tx
            .insert(wishCars)
            .values({ wishId: made.id, carId, position, ...carState(carId, w.rowOf.get(carId)!) });
        }
      }
      for (const state of wishByCustomer.values()) {
        if (state.newNote !== state.note)
          await tx.update(wishes).set({ note: state.newNote }).where(eq(wishes.id, state.id!));
      }
      for (const [state, ids] of mergedInto) {
        for (const [i, carId] of ids.entries()) {
          await tx.insert(wishCars).values({
            wishId: state.id!,
            carId,
            position: state.carIds.length + i,
            ...carState(carId, state.addedRows.get(carId)!),
          });
        }
      }
      // Phone numbers that fill an empty phone of an existing customer.
      for (const c of customerByKey.values()) {
        if (c.id !== null && c.newPhone !== c.phone) {
          await tx.update(customers).set({ phone: c.newPhone }).where(eq(customers.id, c.id));
          c.phone = c.newPhone;
        }
      }
    });
  }

  const lines: string[] = [];
  lines.push(`Gelesen: ${rows.length} Einträge`);
  lines.push(`Neu: ${added.length}`);
  for (const a of added) lines.push(`  ${a}`);
  lines.push(`Zusammengeführt: ${merged.length}`);
  for (const m of merged) lines.push(`  ${m}`);
  lines.push(`Ohne bekanntes Fahrzeug (nur Notiz): ${withoutCar.length}`);
  for (const w of withoutCar) lines.push(`  ${w}`);
  lines.push(`Übersprungen: ${skipped.length}`);
  for (const s of skipped) lines.push(`  ${s}`);
  lines.push(`Unbekannte Fahrzeuge: ${unknownCars.size}`);
  for (const c of unknownCars) lines.push(`  ${c}`);
  lines.push(`Unbekannte Verkäufer: ${unknownSellers.size}`);
  for (const s of unknownSellers) lines.push(`  ${s}`);
  return { added, merged, skipped, lines };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('Aufruf: npm run import:merkliste -- <Reservierungen 2.0.csv> [--dry-run]');
    process.exit(2);
  }

  const { rows, problems } = parseWishesCsv(readFileSync(file, 'utf8'));

  const db = drizzle(process.env.DATABASE_URL ?? 'file:./data/benefactor.db');
  await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });

  const { lines } = await runWishes(db, rows, { dryRun });

  console.log(dryRun ? 'Probelauf, nichts gespeichert.\n' : '');
  for (const line of lines) console.log(line);
  if (problems.length) {
    console.log(`\nNicht lesbar: ${problems.length}`);
    for (const p of problems) console.log(`  Zeile ${p.line} „${p.name}“: ${p.reason}`);
    process.exitCode = 1;
  }
  db.$client.close();
}
