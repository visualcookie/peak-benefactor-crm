// The one-time Merkliste cleanup: fulfilWishes (dist/wishes/fulfil.js) and migration 0015, on the same data.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { fulfilWishes } from '../dist/wishes/fulfil.js';

const dir = mkdtempSync(join(tmpdir(), 'benefactor-fulfil-'));
const clients: { close(): void }[] = [];
after(() => {
  for (const c of clients) c.close();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
});

/** The migrations before 0015 (0015 and later left out), in their own folder. */
const before = join(dir, 'drizzle-before');
cpSync(resolve('drizzle'), before, { recursive: true });
const journalPath = join(before, 'meta', '_journal.json');
const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
const later = journal.entries
  .filter((e: { tag: string }) => e.tag >= '0015_fulfil_wishes')
  .map((e: { tag: string }) => e.tag);
journal.entries = journal.entries.filter((e: { tag: string }) => e.tag < '0015_fulfil_wishes');
writeFileSync(journalPath, JSON.stringify(journal));
for (const tag of later) rmSync(join(before, `${tag}.sql`));

/**
 * Wishes made 2026-12-01:
 *  1 Early Buyer: A (sold 12-05) and B (open) → A goes, B and both contacts stay;
 *  2 Only Car: A (sold 12-01, the same time as the entry) → the entry and its contact go;
 *  3 Old Buyer: A (sold 11-20, before the entry) → kept;
 *  4 Rejected: A (sale rejected) → kept;
 *  5 Imported: no cars, bought A afterwards → kept;
 *  6 Other Car: A, bought B → kept.
 */
async function fixture(db: ReturnType<typeof drizzle>) {
  const c = db.$client;
  await c.executeMultiple(`
    INSERT INTO users (id, email, name, role) VALUES (1, 'a@x', 'Anna', 'sales');
    INSERT INTO cars (id, name, maker, klass, category, cost_price) VALUES (1, 'Car A', 'M', 'K', 'core', 1), (2, 'Car B', 'M', 'K', 'core', 1);
    INSERT INTO customers (id, name, name_key, created_at) VALUES
      (1, 'Early Buyer', 'early buyer', '2026-11-01T00:00:00.000Z'), (2, 'Only Car', 'only car', '2026-11-01T00:00:00.000Z'),
      (3, 'Old Buyer', 'old buyer', '2026-11-01T00:00:00.000Z'), (4, 'Rejected', 'rejected', '2026-11-01T00:00:00.000Z'),
      (5, 'Imported', 'imported', '2026-11-01T00:00:00.000Z'), (6, 'Other Car', 'other car', '2026-11-01T00:00:00.000Z');
    INSERT INTO wishes (id, customer_id, created_at) VALUES
      (1, 1, '2026-12-01T00:00:00.000Z'), (2, 2, '2026-12-01T00:00:00.000Z'), (3, 3, '2026-12-01T00:00:00.000Z'),
      (4, 4, '2026-12-01T00:00:00.000Z'), (5, 5, '2026-12-01T00:00:00.000Z'), (6, 6, '2026-12-01T00:00:00.000Z');
    INSERT INTO wish_cars (wish_id, car_id, position, status) VALUES
      (1, 1, 0, 'contacted'), (1, 2, 1, 'open'), (2, 1, 0, 'cancelled'), (3, 1, 0, 'open'), (4, 1, 0, 'open'), (6, 1, 0, 'open');
    INSERT INTO wish_contacts (wish_id, car_id, user_id, at, channel, outcome) VALUES
      (1, 1, 1, '2026-12-02T00:00:00.000Z', 'phone', 'waiting'), (1, 2, 1, '2026-12-02T00:00:00.000Z', 'phone', 'waiting'),
      (2, 1, 1, '2026-12-02T00:00:00.000Z', 'phone', 'waiting');
  `);
  const sale = (customer: number, car: number, at: string, approval = 'none') =>
    c.execute({
      sql: `INSERT INTO sales (seller_id, car_id, customer_id, customer_name, sale_price, cost_price, list_price, status,
      approval, week_start, from_quota, created_at) VALUES (1, ?, ?, 'x', 1, 1, 1, 'paid', ?, '2026-11-30', 0, ?)`,
      args: [car, customer, approval, at],
    });
  await sale(1, 1, '2026-12-05T11:00:00.000Z');
  await sale(2, 1, '2026-12-01T00:00:00.000Z');
  await sale(3, 1, '2026-11-20T11:00:00.000Z');
  await sale(4, 1, '2026-12-05T11:00:00.000Z', 'rejected');
  await sale(5, 1, '2026-12-05T11:00:00.000Z');
  await sale(6, 2, '2026-12-05T11:00:00.000Z');
}

async function state(db: ReturnType<typeof drizzle>) {
  const rows = async (sql: string) => (await db.$client.execute(sql)).rows.map((r) => Object.values(r));
  return {
    wishes: await rows('SELECT id FROM wishes ORDER BY id'),
    cars: await rows('SELECT wish_id, car_id FROM wish_cars ORDER BY wish_id, car_id'),
    contacts: await rows('SELECT wish_id, car_id FROM wish_contacts ORDER BY wish_id, car_id'),
  };
}

const expected = {
  wishes: [[1], [3], [4], [5], [6]],
  cars: [
    [1, 2],
    [3, 1],
    [4, 1],
    [6, 1],
  ],
  contacts: [
    [1, 1],
    [1, 2],
  ],
};

async function database(name: string, migrations: string) {
  const db = drizzle(`file:${join(dir, name).replaceAll('\\', '/')}`);
  clients.push(db.$client);
  await migrate(db, { migrationsFolder: migrations });
  return db;
}

test('fulfilWishes removes bought cars and entries left empty, and lists them', async () => {
  const db = await database('function.db', resolve('drizzle'));
  await fixture(db);
  const found = await fulfilWishes(db);
  assert.deepEqual(
    found.map((f: any) => [f.customerName, f.carName]),
    [
      ['Early Buyer', 'Car A'],
      ['Only Car', 'Car A'],
    ],
  );
  assert.deepEqual(await state(db), expected);
  assert.deepEqual(await fulfilWishes(db), [], 'a second run changes nothing');
});

test('migration 0015 does the same on existing data', async () => {
  const db = await database('migration.db', before);
  await fixture(db);
  await migrate(db, { migrationsFolder: resolve('drizzle') });
  assert.deepEqual(await state(db), expected);
});
