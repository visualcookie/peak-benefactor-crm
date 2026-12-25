// Imports the Börse models from a CSV export of the tab "Autobörse".
// Usage: npm run import:boerse -- <file.csv> [--dry-run]
// Matched by name. A new car becomes an exchange car (margin 0, class "–"). An existing car only gets its spawn
// name, and the category "exchange" if it had none; its EK and margin stay.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { eq } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { cars } from '../db/schema.js';
import { parseBoerseCsv, type BoerseCar } from './boerse-sheet.js';
import { isMain } from './cli.js';

/** Writes the Börse cars (unless dryRun) and returns what changed plus the report lines. */
export async function runBoerse(db: Database, rows: BoerseCar[], { dryRun = false } = {}) {
  const existing = new Map((await db.select().from(cars)).map((c) => [c.name, c]));
  const added: string[] = [];
  const changed: string[] = [];
  const statements = [];

  for (const row of rows) {
    const old = existing.get(row.name);
    if (!old) {
      added.push(row.name);
      statements.push(
        db.insert(cars).values({
          name: row.name,
          maker: row.maker,
          klass: '–',
          category: 'exchange',
          costPrice: row.costPrice,
          margin: 0,
          spawnName: row.spawnName,
        }),
      );
      continue;
    }
    const set: { spawnName?: string; category?: 'exchange' } = {};
    const notes: string[] = [];
    if (row.spawnName && old.spawnName !== row.spawnName) {
      set.spawnName = row.spawnName;
      notes.push(`spawnName: ${old.spawnName || '–'} → ${row.spawnName}`);
    }
    if (old.category === 'none') {
      set.category = 'exchange';
      notes.push('category: none → exchange');
    }
    if (!notes.length) continue;
    const hidden = old.removedAt ? ' (entfernt)' : '';
    changed.push(`${row.name}${hidden} (${notes.join(', ')})`);
    statements.push(db.update(cars).set(set).where(eq(cars.name, row.name)));
  }

  if (statements.length && !dryRun) {
    // batch() is atomic in libSQL: all cars or none.
    await db.batch(statements as [(typeof statements)[number], ...typeof statements]);
  }

  const lines: string[] = [];
  lines.push(`Gelesen: ${rows.length} Fahrzeuge`);
  lines.push(`Neu: ${added.length}`);
  for (const n of added) lines.push(`  ${n}`);
  lines.push(`Geändert: ${changed.length}`);
  for (const c of changed) lines.push(`  ${c}`);
  lines.push(`Unverändert: ${rows.length - added.length - changed.length}`);
  return { added, changed, lines };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('Aufruf: npm run import:boerse -- <Autobörse.csv> [--dry-run]');
    process.exit(2);
  }

  const { cars: rows, problems } = parseBoerseCsv(readFileSync(file, 'utf8'));

  const db = drizzle(process.env.DATABASE_URL ?? 'file:./data/benefactor.db');
  await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });

  const { lines } = await runBoerse(db, rows, { dryRun });

  console.log(dryRun ? 'Probelauf, nichts gespeichert.\n' : '');
  for (const line of lines) console.log(line);
  if (problems.length) {
    console.log(`\nNicht lesbar, übersprungen: ${problems.length}`);
    for (const p of problems) console.log(`  Zeile ${p.line} „${p.name}“: ${p.reason}`);
    process.exitCode = 1;
  }
  db.$client.close();
}
