// Migration 0006 (three ranks): CEO and Stellv. Leitung become Leitung, IT becomes Angestellt, old salary rates go.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';

const temp = mkdtempSync(join(tmpdir(), 'migration-three-ranks-'));
after(() => {
  try {
    rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Windows may still hold the SQLite file; the temp folder is cleaned up by the OS later.
  }
});

test('three_ranks maps removed ranks and deletes their salary settings', async () => {
  const before = join(temp, 'drizzle-before');
  cpSync(join(process.cwd(), 'drizzle'), before, { recursive: true });
  const journalFile = join(before, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalFile, 'utf8'));
  // Everything before three_ranks; the full folder then runs it (and any later migration).
  const at = journal.entries.findIndex((e: { tag: string }) => e.tag.endsWith('three_ranks'));
  assert.ok(at > 0, 'there is a three_ranks migration');
  journal.entries = journal.entries.slice(0, at);
  writeFileSync(journalFile, JSON.stringify(journal));

  const client = createClient({ url: `file:${join(temp, 'test.db')}` });
  try {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: before });
    const run = (sql: string) => client.execute(sql);
    const ranks = ['ceo', 'leitung', 'stellv_leitung', 'it', 'angestellt', 'praktikant'];
    for (const [i, rank] of ranks.entries()) {
      await run(
        `INSERT INTO users (id, email, name, role, rank) VALUES (${i + 1}, 'u${i}@x.test', 'U${i}', 'sales', '${rank}')`,
      );
    }
    for (const key of ['salary.ceo', 'salary.leitung', 'salary.stellv_leitung', 'salary.it', 'salary.angestellt']) {
      await run(`INSERT INTO settings (key, value) VALUES ('${key}', '1234')`);
    }

    await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });

    const rows = (await run('SELECT rank FROM users ORDER BY id')).rows.map((r) => r.rank);
    assert.deepEqual(rows, ['leitung', 'leitung', 'leitung', 'angestellt', 'angestellt', 'praktikant']);
    const keys = (await run('SELECT key FROM settings ORDER BY key')).rows.map((r) => r.key);
    assert.deepEqual(keys, ['salary.angestellt', 'salary.leitung']);
  } finally {
    client.close();
  }
});
