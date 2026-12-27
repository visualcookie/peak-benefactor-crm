// Migration 0004 on a database as it was before: payout shares become provision lines, ranks and weeks are filled.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

const temp = mkdtempSync(join(tmpdir(), 'migration-0004-'));
after(() => {
  try {
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Windows may still hold the SQLite file; the temp folder is cleaned up by the OS later.
  }
});

test('0004 moves payout shares to provision lines and fills week, rank and employment', async () => {
  // The migrations as they were before 0004: the real folder with the journal cut to entries 0-3.
  const before = join(temp, 'drizzle-before');
  cpSync(join(process.cwd(), 'drizzle'), before, { recursive: true });
  const journalFile = join(before, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalFile, 'utf8'));
  journal.entries = journal.entries.filter((e: { idx: number }) => e.idx <= 3);
  writeFileSync(journalFile, JSON.stringify(journal));

  const client = createClient({ url: `file:${join(temp, 'test.db')}` });
  try {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: before });
    await client.execute("INSERT INTO users (id, email, name, role) VALUES (1, 'chef@x.test', 'Chefin', 'management')");
    await client.execute("INSERT INTO users (id, email, name, role) VALUES (2, 'verk@x.test', 'Verkäufer', 'sales')");
    await client.execute(
      "INSERT INTO users (id, email, name, role, deleted_at) VALUES (3, 'weg@x.test', 'Weg', 'sales', '2026-12-02T09:30:00.000Z')",
    );
    await client.execute(
      "INSERT INTO payouts (id, created_at, created_by, pool) VALUES (1, '2026-12-23T18:00:00.000Z', 1, 3000)",
    );
    await client.execute('INSERT INTO payout_shares (payout_id, user_id, amount) VALUES (1, 1, 3000)');

    // Up to 0004 only: the later fresh_start migration deletes this old payout.
    journal.entries = JSON.parse(
      readFileSync(join(process.cwd(), 'drizzle', 'meta', '_journal.json'), 'utf8'),
    ).entries.filter((e: { idx: number }) => e.idx <= 4);
    writeFileSync(journalFile, JSON.stringify(journal));
    await migrate(db, { migrationsFolder: before });

    const lines = (await client.execute('SELECT * FROM payout_lines')).rows;
    assert.equal(lines.length, 1);
    assert.equal(lines[0].payout_id, 1);
    assert.equal(lines[0].user_id, 1);
    assert.equal(lines[0].kind, 'provision');
    assert.equal(lines[0].amount, 3000);
    assert.equal(lines[0].week_start, '2026-12-21');
    assert.equal(lines[0].name, 'Chefin');
    assert.equal(lines[0].note, '');

    const payout = (await client.execute('SELECT week_start FROM payouts WHERE id = 1')).rows[0];
    assert.equal(payout.week_start, '2026-12-21');

    const users = (await client.execute('SELECT id, rank, employed_from, employed_until FROM users ORDER BY id')).rows;
    assert.deepEqual(
      users.map((u) => [u.id, u.rank, u.employed_from, u.employed_until]),
      [
        [1, 'leitung', null, null],
        [2, 'angestellt', null, null],
        [3, 'angestellt', null, '2026-12-02'], // deleted before: the day of deletion is the last day
      ],
    );

    const gone = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'payout_shares'");
    assert.equal(gone.rows.length, 0);
    const expenses = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'expenses'");
    assert.equal(expenses.rows.length, 1);
  } finally {
    client.close();
  }
});
