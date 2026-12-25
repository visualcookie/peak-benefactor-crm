// Copies the car pictures from the graphics app (benefactor-gfx) once. After that the CRM keeps its own.
// Usage: npm run import:images -- <URL of the graphics app> [--overwrite]
// Cars are matched by name (exactly, then ignoring case and surrounding spaces).
// Cars that already have a picture are skipped unless --overwrite is given.
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { cars } from '../db/schema.js';
import { deleteCarImage, writeCarImage } from '../images/storage.js';

interface Vehicle {
  name: string;
  image: string | null;
}

const args = process.argv.slice(2);
const overwrite = args.includes('--overwrite');
const baseArg = args.find((a) => !a.startsWith('--'));
if (!baseArg) {
  console.error('Aufruf: npm run import:images -- <URL des Grafik-Tools> [--overwrite]');
  console.error('Beispiel: npm run import:images -- https://benefactor-gfx.sloth.sh');
  process.exit(2);
}
const base = baseArg.replace(/\/+$/, '');
const TIMEOUT = 30_000;

async function fetchVehicles(): Promise<Vehicle[]> {
  const res = await fetch(`${base}/api/vehicles`, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${base}/api/vehicles antwortet mit HTTP ${res.status}.`);
  const body: unknown = await res.json();
  if (!Array.isArray(body) || body.some((v) => typeof v?.name !== 'string')) {
    throw new Error(`${base}/api/vehicles liefert keine Fahrzeugliste.`);
  }
  return body.map((v) => ({ name: v.name, image: typeof v.image === 'string' && v.image ? v.image : null }));
}

async function download(image: string): Promise<Uint8Array> {
  const src = /^https?:\/\//.test(image) ? image : `${base}${image.startsWith('/') ? '' : '/'}${image}`;
  const res = await fetch(src, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`HTTP ${res.status} für ${src}`);
  return new Uint8Array(await res.arrayBuffer());
}

let vehicles: Vehicle[];
try {
  vehicles = await fetchVehicles();
} catch (e) {
  console.error(`Grafik-Tool nicht erreichbar: ${(e as Error).message}`);
  process.exit(1);
}

const db = drizzle(process.env.DATABASE_URL ?? 'file:./data/benefactor.db');
await migrate(db, { migrationsFolder: join(process.cwd(), 'drizzle') });
const all = await db.select({ id: cars.id, name: cars.name, image: cars.image }).from(cars).orderBy(cars.name);

const key = (name: string) => name.trim().toLowerCase();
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
    const file = await writeCarImage(car.id, await download(v.image));
    await db.update(cars).set({ image: file }).where(eq(cars.id, car.id));
    if (car.image && car.image !== file) await deleteCarImage(car.image);
    copied++;
  } catch (e) {
    errors.push(`${car.name}: ${(e as Error).message}`);
  }
}

const notInGfx = all.filter((c) => !matched.has(c.id)).map((c) => c.name);
const list = (names: string[]) => (names.length ? names.join(', ') : '–');

console.log(`Grafik-Tool: ${vehicles.length} Fahrzeuge, App: ${all.length} Fahrzeuge`);
console.log(`Kopiert: ${copied}`);
console.log(
  `Übersprungen (hat schon ein Bild): ${skipped}${skipped && !overwrite ? ' (mit --overwrite neu kopieren)' : ''}`,
);
console.log(`Ohne Treffer in der App: ${list(notInApp)}`);
console.log(`Ohne Treffer im Grafik-Tool: ${list(notInGfx)}`);
for (const e of errors) console.log(`Fehler: ${e}`);
if (errors.length) process.exitCode = 1;
db.$client.close();
