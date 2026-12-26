// Imports or updates cars from a CSV export of "Gesamtsortiment 2.0".
// Usage: npm run import:cars -- <file.csv> [--dry-run]
// Cars are matched by name. Weekly catalogue and showroom units are not touched.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import type { Database } from '../db/database.js';
import { cars } from '../db/schema.js';
import { benefactorPanel, benefactorVan, weekPrice } from '../domain/rules.js';
import { parseCsv, readCars, type SheetCar } from './cars-sheet.js';
import { isMain } from './cli.js';

/** Writes the cars (unless dryRun) and returns what changed plus the report lines. */
export async function runCars(db: Database, rows: SheetCar[], { dryRun = false } = {}) {
  const existing = new Map((await db.select().from(cars)).map((c) => [c.name, c]));
  const fields = ['maker', 'klass', 'category', 'costPrice', 'margin', 'businessPrice', 'note'] as const;
  const added: string[] = [];
  const changed: string[] = [];
  const statements = [];

  for (const row of rows) {
    const values = {
      maker: row.maker,
      klass: row.klass,
      category: row.category,
      costPrice: row.costPrice,
      margin: row.margin,
      businessPrice: row.businessPrice,
      note: row.note,
    };
    const old = existing.get(row.name);
    if (!old) added.push(row.name);
    else {
      const diff = fields.filter((f) => old[f] !== values[f]);
      if (!diff.length) continue;
      changed.push(`${row.name} (${diff.map((f) => `${f}: ${old[f]} → ${values[f]}`).join(', ')})`);
    }
    statements.push(
      db
        .insert(cars)
        // The van flag, panel option and Verkauf an only on insert: a re-run keeps what management set.
        .values({
          name: row.name,
          ...values,
          van: benefactorVan(row.maker, row.name),
          panelOption: benefactorPanel(row.maker, row.name),
          saleTo: row.saleTo,
        })
        .onConflictDoUpdate({ target: cars.name, set: values }),
    );
  }

  if (statements.length && !dryRun) {
    // batch() is atomic in libSQL: all cars or none.
    await db.batch(statements as [(typeof statements)[number], ...typeof statements]);
  }

  const dollars = (n: number) => `${new Intl.NumberFormat('de-DE').format(n)} $`;
  // VK Woche is calculated from EK and Marge now; the sheet's own value is only compared.
  const mismatches = rows.flatMap((r) => {
    const calculated = weekPrice(r.costPrice, r.margin);
    return r.sheetWeekPrice !== null && r.sheetWeekPrice !== calculated
      ? [`Abweichung VK Woche: ${r.name} (Liste ${dollars(r.sheetWeekPrice)}, berechnet ${dollars(calculated)})`]
      : [];
  });

  const inSheet = new Set(rows.map((r) => r.name));
  const onlyInApp = [...existing.keys()].filter((n) => !inSheet.has(n));

  const lines: string[] = [];
  lines.push(`Gelesen: ${rows.length} Fahrzeuge`);
  lines.push(`Neu: ${added.length}`);
  lines.push(`Geändert: ${changed.length}`);
  for (const c of changed) lines.push(`  ${c}`);
  lines.push(`Unverändert: ${rows.length - added.length - changed.length}`);
  if (mismatches.length) {
    lines.push(`\nVK Woche in der Liste weicht von EK + Marge ab (übernommen wird die Marge, die App rechnet selbst):`);
    for (const m of mismatches) lines.push(`  ${m}`);
  }
  if (onlyInApp.length) lines.push(`Nur in der App, nicht in der Liste (bleiben bestehen): ${onlyInApp.join(', ')}`);
  return { added, changed, lines };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('Aufruf: npm run import:cars -- <Gesamtsortiment.csv> [--dry-run]');
    process.exit(2);
  }

  const { cars: rows, problems } = readCars(parseCsv(readFileSync(file, 'utf8')));

  const db = drizzle(process.env.DATABASE_URL ?? 'file:./data/benefactor.db');
  await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });

  const { lines } = await runCars(db, rows, { dryRun });

  console.log(dryRun ? 'Probelauf, nichts gespeichert.\n' : '');
  for (const line of lines) console.log(line);
  console.log(`\nNicht übernommen (Wochensortiment und Aussteller pflegst du in der App):`);
  console.log(`  Im Wochensortiment laut Liste: ${rows.filter((r) => r.inWeek).length}`);
  console.log(`  Aussteller vor Ort laut Liste: ${rows.filter((r) => r.inShowroom).length}`);
  if (problems.length) {
    console.log(`\nNicht lesbar, übersprungen: ${problems.length}`);
    for (const p of problems) console.log(`  Zeile ${p.line} „${p.name}“: ${p.reason}`);
    process.exitCode = 1;
  }
  db.$client.close();
}
