// Migration 0018: the Benefactor vans get the van flag on existing data.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

const dir = mkdtempSync(join(tmpdir(), 'benefactor-vans-'));
const clients: { close(): void }[] = [];
after(() => {
  for (const c of clients) c.close();
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
});

/** The migrations before 0018 (0018 and later left out), in their own folder. */
const before = join(dir, 'drizzle-before');
cpSync(resolve('drizzle'), before, { recursive: true });
const journalPath = join(before, 'meta', '_journal.json');
const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
const later = journal.entries.filter((e: { tag: string }) => e.tag >= '0018_vans').map((e: { tag: string }) => e.tag);
journal.entries = journal.entries.filter((e: { tag: string }) => e.tag < '0018_vans');
writeFileSync(journalPath, JSON.stringify(journal));
for (const tag of later) rmSync(join(before, `${tag}.sql`));

test('migration 0018 flags the Benefactor vans and nothing else', async () => {
  const db = drizzle(`file:${join(dir, 'vans.db').replaceAll('\\', '/')}`);
  clients.push(db.$client);
  await migrate(db, { migrationsFolder: before });
  await db.$client.executeMultiple(`
    INSERT INTO cars (id, name, maker, klass, category, cost_price) VALUES
      (1, 'Jogger (Kastenwagen)', 'Benefactor', 'Van', 'special', 1),
      (2, 'Jogger Passenger', 'Benefactor', 'Van', 'special', 1),
      (3, 'Imperial', 'Benefactor', 'Van', 'special', 1),
      (4, 'Imperial (EV)', 'BENEFACTOR', 'Van', 'special', 1),
      (5, 'Läufer', 'Benefactor', 'Van', 'special', 1),
      (6, 'Laufer', 'benefactor', 'Van', 'special', 1),
      (7, 'Imperial Other', 'Albany', 'Limousine', 'core', 1),
      (8, 'Schafter', 'Benefactor', 'Limousine', 'core', 1);
  `);
  await migrate(db, { migrationsFolder: resolve('drizzle') });
  const rows = (await db.$client.execute('SELECT id, van FROM cars ORDER BY id')).rows.map((r) => [
    Number(r.id),
    Number(r.van),
  ]);
  assert.deepEqual(rows, [
    [1, 1],
    [2, 1],
    [3, 1],
    [4, 1],
    [5, 1],
    [6, 1],
    [7, 0],
    [8, 0],
  ]);
});
