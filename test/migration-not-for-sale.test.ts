// Migration 0007 (not for sale): existing showroom units stay for sale.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

const temp = mkdtempSync(join(tmpdir(), 'migration-not-for-sale-'));
after(() => {
  try {
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Windows may still hold the SQLite file; the temp folder is cleaned up by the OS later.
  }
});

test('not_for_sale keeps existing units for sale', async () => {
  const before = join(temp, 'drizzle-before');
  cpSync(join(process.cwd(), 'drizzle'), before, { recursive: true });
  const journalFile = join(before, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalFile, 'utf8'));
  const at = journal.entries.findIndex((e: { tag: string }) => e.tag.endsWith('not_for_sale'));
  assert.ok(at > 0, 'there is a not_for_sale migration');
  journal.entries = journal.entries.slice(0, at);
  writeFileSync(journalFile, JSON.stringify(journal));

  const client = createClient({ url: `file:${join(temp, 'test.db')}` });
  try {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: before });
    const run = (sql: string) => client.execute(sql);
    await run(
      `INSERT INTO cars (id, name, maker, klass, category, cost_price, margin) VALUES (1, 'A', 'M', 'K', 'core', 1000, 100)`,
    );
    await run(
      `INSERT INTO showroom_units (car_id, cost_price, bought_at, plate) VALUES (1, 1000, '2026-12-01', 'LS 1')`,
    );

    await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });

    const rows = (await run('SELECT plate, not_for_sale FROM showroom_units')).rows;
    assert.deepEqual(
      rows.map((r) => [r.plate, r.not_for_sale]),
      [['LS 1', 0]],
    );
  } finally {
    client.close();
  }
});
