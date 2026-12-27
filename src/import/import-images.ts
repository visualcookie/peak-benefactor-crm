// Copies the car pictures from the graphics app (benefactor-gfx) once. After that the CRM keeps its own.
// Usage: npm run import:images -- <URL of the graphics app> [--overwrite]
// Cars are matched by name (exactly, then ignoring case and surrounding spaces).
// Cars that already have a picture are skipped unless --overwrite is given.
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import type { Database } from '../db/database.js';
import { cars } from '../db/schema.js';
import { deleteCarImage, writeCarImage } from '../images/storage.js';
import { isMain } from './cli.js';

interface Vehicle {
  name: string;
  image: string | null;
}

const TIMEOUT = 30_000;

async function fetchVehicles(base: string): Promise<Vehicle[]> {
  const res = await fetch(`${base}/api/vehicles`, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${base}/api/vehicles antwortet mit HTTP ${res.status}.`);
  const body: unknown = await res.json();
  if (!Array.isArray(body) || body.some((v) => typeof v?.name !== 'string')) {
    throw new Error(`${base}/api/vehicles liefert keine Fahrzeugliste.`);
  }
  return body.map((v) => ({ name: v.name, image: typeof v.image === 'string' && v.image ? v.image : null }));
}

async function download(base: string, image: string): Promise<Uint8Array> {
  const src = /^https?:\/\//.test(image) ? image : `${base}${image.startsWith('/') ? '' : '/'}${image}`;
  const res = await fetch(src, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status} für ${src}`);
  return new Uint8Array(await res.arrayBuffer());
}

const key = (name: string) => name.trim().toLowerCase();
const list = (names: string[]) => (names.length ? names.join(', ') : '–');

/**
 * Copies the pictures from the graphics app at `base` onto the cars of `db`. Returns the report lines and the number of
 * errors; throws when the graphics app cannot be reached (nothing is touched then).
 */
export async function importImages(
  db: Database,
  base: string,
  { overwrite = false }: { overwrite?: boolean } = {},
): Promise<{ lines: string[]; errors: number }> {
  base = base.replace(/\/+$/, '');
  let vehicles: Vehicle[];
  try {
    vehicles = await fetchVehicles(base);
  } catch (e) {
    throw new Error(`Grafik-Tool nicht erreichbar: ${(e as Error).message}`);
  }

  const all = await db.select({ id: cars.id, name: cars.name, image: cars.image }).from(cars).orderBy(cars.name);
  const matched = new Set<number>();
  const notInApp: string[] = [];
  const errors: string[] = [];
  let copied = 0;
  let skipped = 0;

  for (const v of vehicles) {
    const car = all.find((c) => c.name === v.name) ?? all.find((c) => key(c.name) === key(v.name));
    if (!car) {
      notInApp.push(v.name);
      continue;
    }
    if (matched.has(car.id)) {
      errors.push(`${v.name}: zweiter Eintrag für „${car.name}“ im Grafik-Tool, übersprungen.`);
      continue;
    }
    matched.add(car.id);
    if (car.image && !overwrite) {
      skipped++;
      continue;
    }
    if (!v.image) {
      errors.push(`${car.name}: kein Bild im Grafik-Tool.`);
      continue;
    }
    try {
      const file = await writeCarImage(car.id, await download(base, v.image));
      await db.update(cars).set({ image: file }).where(eq(cars.id, car.id));
      if (car.image && car.image !== file) await deleteCarImage(car.image);
      copied++;
    } catch (e) {
      errors.push(`${car.name}: ${(e as Error).message}`);
    }
  }

  const notInGfx = all.filter((c) => !matched.has(c.id)).map((c) => c.name);
  return {
    lines: [
      `Grafik-Tool: ${vehicles.length} Fahrzeuge, App: ${all.length} Fahrzeuge`,
      `Kopiert: ${copied}`,
      `Übersprungen (hat schon ein Bild): ${skipped}${skipped && !overwrite ? ' (mit --overwrite neu kopieren)' : ''}`,
      `Ohne Treffer in der App: ${list(notInApp)}`,
      `Ohne Treffer im Grafik-Tool: ${list(notInGfx)}`,
      ...errors.map((e) => `Fehler: ${e}`),
    ],
    errors: errors.length,
  };
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const overwrite = args.includes('--overwrite');
  const baseArg = args.find((a) => !a.startsWith('--'));
  if (!baseArg) {
    console.error('Aufruf: npm run import:images -- <URL des Grafik-Tools> [--overwrite]');
    console.error('Beispiel: npm run import:images -- https://benefactor-gfx.sloth.sh');
    process.exit(2);
  }
  const db = drizzle(process.env.DATABASE_URL ?? 'file:./data/benefactor.db');
  try {
    await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });
    const { lines, errors } = await importImages(db, baseArg, { overwrite });
    for (const line of lines) console.log(line);
    if (errors) process.exitCode = 1;
  } catch (e) {
    console.error((e as Error).message);
    process.exitCode = 1;
  } finally {
    db.$client.close();
  }
}
