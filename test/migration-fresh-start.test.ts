// Migration 0005 (fresh start at KW 1/2027): Spesen and payouts of the sheet era are removed once.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

const temp = mkdtempSync(join(tmpdir(), 'migration-fresh-start-'));
after(() => {
  try {
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Windows may still hold the SQLite file; the temp folder is cleaned up by the OS later.
  }
});

test('fresh_start deletes old Spesen and payouts without sales, keeps settling payouts and 2027', async () => {
  const before = join(temp, 'drizzle-before');
  cpSync(join(process.cwd(), 'drizzle'), before, { recursive: true });
  const journalFile = join(before, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalFile, 'utf8'));
  const at = journal.entries.findIndex((e: { tag: string }) => /fresh_start$/.test(e.tag));
  assert.ok(at >= 0, 'the fresh start migration exists');
  journal.entries = journal.entries.slice(0, at);
  writeFileSync(journalFile, JSON.stringify(journal));

  const client = createClient({ url: `file:${join(temp, 'test.db')}` });
  try {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: before });
    const run = (sql: string) => client.execute(sql);
    await run("INSERT INTO users (id, email, name, role) VALUES (1, 'chef@x.test', 'Chefin', 'management')");
    const expense = (id: number, day: string) =>
      run(
        `INSERT INTO expenses (id, day, category, description, amount, status, created_by, created_at)
         VALUES (${id}, '${day}', 'Sonstiges', 'x', 100, 'company', 1, '${day}T10:00:00.000Z')`,
      );
    await expense(1, '2026-12-20');
    await expense(2, '2027-01-05');
    const payout = (id: number, week: string) =>
      run(
        `INSERT INTO payouts (id, created_at, created_by, pool, week_start) VALUES (${id}, '${week}T18:00:00.000Z', 1, 0, '${week}')`,
      );
    const line = (id: number, payoutId: number, week: string) =>
      run(
        `INSERT INTO payout_lines (id, payout_id, user_id, name, kind, week_start, amount)
         VALUES (${id}, ${payoutId}, 1, 'Chefin', 'base', '${week}', 5000)`,
      );
    await payout(1, '2026-12-21'); // no sale: goes
    await line(1, 1, '2026-12-21');
    await payout(2, '2026-12-21'); // settled a sale: stays
    await line(2, 2, '2026-12-21');
    await payout(3, '2027-01-04'); // new era: stays
    await line(3, 3, '2027-01-04');
    await run(
      `INSERT INTO cars (id, name, maker, klass, category, cost_price, list_price) VALUES (1, 'Auto', 'M', 'K', 'core', 100, 200)`,
    ).catch(async () => {
      await run(
        `INSERT INTO cars (id, name, maker, klass, category, cost_price) VALUES (1, 'Auto', 'M', 'K', 'core', 100)`,
      );
    });
    await run(
      `INSERT INTO sales (id, seller_id, car_id, customer_name, sale_price, cost_price, list_price, status, approval,
         week_start, from_quota, created_at, payout_id)
       VALUES (1, 1, 1, 'Kunde', 200, 100, 200, 'delivered', 'approved', '2026-12-14', 0, '2026-12-15T10:00:00.000Z', 2)`,
    );

    await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });

    const ids = async (table: string) => (await run(`SELECT id FROM ${table} ORDER BY id`)).rows.map((r) => r.id);
    assert.deepEqual(await ids('expenses'), [2]);
    assert.deepEqual(await ids('payouts'), [2, 3]);
    assert.deepEqual(await ids('payout_lines'), [2, 3]);
    assert.equal((await run('SELECT payout_id FROM sales WHERE id = 1')).rows[0].payout_id, 2);
  } finally {
    client.close();
  }
});
