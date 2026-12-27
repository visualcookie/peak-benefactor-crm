// Trial run: builds a fresh database from the sheet's CSV exports and compares it with the sheet.
// Usage: npm run import:all -- <folder> [--db <path>]   (default data/probe.db, deleted and rebuilt on each run)
// The folder holds the files in FILES (scripts/export-sheet.py writes them from the xlsx).
import 'reflect-metadata';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Client } from '@libsql/client';
import { eq, inArray, isNull, sql } from 'drizzle-orm';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { CatalogService } from '../catalog.service.js';
import { nameKey } from '../customers/customers.service.js';
import type { Database } from '../db/database.js';
import {
  cars,
  customers,
  payouts,
  sales,
  settings,
  showroomUnits,
  users,
  weeklyCars,
  wishCars,
  wishes,
} from '../db/schema.js';
import {
  benefactorVan,
  berlinDay,
  computePool,
  countsForPool,
  formatPhone,
  orderOnly,
  rankForRole,
  WEEKLY_QUOTA,
  weekStart,
} from '../domain/rules.js';
import { INSTALL_DONE } from '../install/install-flag.js';
import { SettingsService } from '../settings.service.js';
import { fulfilWishes } from '../wishes/fulfil.js';
import { parseAuswertungCsv } from './auswertung-sheet.js';
import { parseBoerseCsv } from './boerse-sheet.js';
import { type Problem, parseCsv, readCars } from './cars-sheet.js';
import { isMain } from './cli.js';
import { parseClientsCsv } from './clients-sheet.js';
import { parseDashboardCsv } from './dashboard-sheet.js';
import { runBoerse } from './import-boerse.js';
import { runCars } from './import-cars.js';
import { runSpesen, salesByWeekOf } from './import-spesen.js';
import { runWishes } from './import-wishes.js';
import { type ReconcileInput, reconcile } from './reconcile.js';
import { parseSalesCsv } from './sales-sheet.js';
import { parseSpesenCsv } from './spesen-sheet.js';
import { parseStaffCsv } from './staff-sheet.js';
import { parseStockCsv, parseWeekCsv } from './stock-sheet.js';
import { parseWishesCsv } from './wishes-sheet.js';

export const DEFAULT_TARGET = 'data/probe.db';
export const REFUSAL = 'Zieldatenbank ist die normale Datenbank. Mit --db ausdrücklich angeben.';
export const PROBE_IMAGES = 'data/probe-images';
export const FORMER = { name: 'Ehemalige', email: 'ehemalige@benefactor.invalid' };

/** File names in the folder; the optional ones may be missing. */
export const FILES = {
  cars: 'gesamtsortiment-2.0.csv',
  boerse: 'autoboerse.csv',
  staff: 'stammdaten.csv',
  clients: 'kunden.csv',
  week: 'wochensortiment-2.0.csv',
  stock: 'lager-kapital.csv',
  sales: 'kundenkartei-gesamt.csv',
  wishes: 'merkliste.csv',
  makers: 'komplett.csv',
  orders: 'bestellungen.csv',
  spesen: 'spesen.csv',
  auswertung: 'auswertung.csv',
  dashboard: 'dashboard.csv',
} as const;
export const OPTIONAL: (keyof typeof FILES)[] = ['makers', 'orders', 'spesen', 'auswertung', 'dashboard'];

/** The tab each file comes from (scripts/export-sheet.py), for messages to people. */
export const FILE_LABELS: Record<keyof typeof FILES, string> = {
  cars: 'Gesamtsortiment 2.0',
  boerse: 'Autobörse',
  staff: 'Stammdaten',
  clients: 'Kunden',
  week: 'Wochensortiment 2.0',
  stock: 'Lager Kapital',
  sales: 'Kundenkartei Gesamt',
  wishes: 'Reservierungen 2.0',
  makers: 'Komplett',
  orders: 'Bestellungen',
  spesen: 'Spesen',
  auswertung: 'Auswertung 2.0',
  dashboard: 'Dashboard',
};

const samePath = (a: string, b: string) =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

/** The file behind a "file:" database URL; null for other URLs. */
function fileOfUrl(url: string, cwd: string): string | null {
  if (!url.startsWith('file:')) return null;
  const rest = url.slice('file:'.length);
  return rest.startsWith('//') ? fileURLToPath(url) : resolve(cwd, rest);
}

/**
 * The database file to rebuild. Without --db it is the fallback, refused when that is the normal database
 * (DATABASE_URL or data/benefactor.db). With --db the named file is used as it is.
 */
export function resolveTarget(
  dbArg: string | undefined,
  env: Record<string, string | undefined>,
  cwd = process.cwd(),
  fallback = DEFAULT_TARGET,
): { path: string } | { refused: string } {
  const path = resolve(cwd, dbArg ?? fallback);
  if (dbArg !== undefined) return { path };
  const normal = [resolve(cwd, 'data/benefactor.db')];
  const fromEnv = env.DATABASE_URL ? fileOfUrl(env.DATABASE_URL, cwd) : null;
  if (fromEnv) normal.push(fromEnv);
  return normal.some((p) => samePath(p, path)) ? { refused: REFUSAL } : { path };
}

const carKey = (name: string) => name.toLowerCase().replace(/\s+/g, '');

/** Customer + car names of the rows of "Bestellungen" (an older copy of the archive). */
function parseOrders(text: string) {
  const table = parseCsv(text);
  const find = (header: string[], name: string) => header.findIndex((c) => c.trim() === name);
  const headerIndex = table.findIndex((r) => find(r, 'Kunde') >= 0 && find(r, 'Fahrzeug') >= 0);
  if (headerIndex < 0) throw new Error('bestellungen.csv: Kopfzeile mit „Kunde“ und „Fahrzeug“ nicht gefunden.');
  const [customerCol, carCol] = [find(table[headerIndex], 'Kunde'), find(table[headerIndex], 'Fahrzeug')];
  return table.slice(headerIndex + 1).flatMap((row, i) => {
    const customer = (row[customerCol] ?? '').trim();
    const car = (row[carCol] ?? '').trim();
    return customer || car ? [{ line: headerIndex + i + 2, customer, car }] : [];
  });
}

/** Car name → maker from the tab "Komplett" (for cars of old sales that are no longer in the list). */
function parseMakers(text: string) {
  const table = parseCsv(text);
  const find = (header: string[], name: string) => header.findIndex((c) => c.trim() === name);
  const headerIndex = table.findIndex((r) => find(r, 'Fahrzeugname') >= 0 && find(r, 'Hersteller') >= 0);
  const makers = new Map<string, string>();
  if (headerIndex < 0) return makers;
  const [nameCol, makerCol] = [find(table[headerIndex], 'Fahrzeugname'), find(table[headerIndex], 'Hersteller')];
  for (const row of table.slice(headerIndex + 1)) {
    const name = (row[nameCol] ?? '').trim();
    const maker = (row[makerCol] ?? '').trim();
    if (name && maker && !makers.has(carKey(name))) makers.set(carKey(name), maker);
  }
  return makers;
}

/** Reads and parses every file; throws (before the database is touched) when a required one is missing or unreadable. */
export function readFolder(folder: string) {
  const missing = (Object.keys(FILES) as (keyof typeof FILES)[]).filter(
    (k) => !OPTIONAL.includes(k) && !existsSync(join(folder, FILES[k])),
  );
  if (missing.length) throw new Error(`Dateien fehlen in ${folder}: ${missing.map((k) => FILES[k]).join(', ')}`);
  const text = (k: keyof typeof FILES) => readFileSync(join(folder, FILES[k]), 'utf8');
  const optional = (k: keyof typeof FILES) => (existsSync(join(folder, FILES[k])) ? text(k) : null);
  const makersText = optional('makers');
  const ordersText = optional('orders');
  const spesenText = optional('spesen');
  const auswertungText = optional('auswertung');
  const dashboardText = optional('dashboard');
  return {
    cars: readCars(parseCsv(text('cars'))),
    boerse: parseBoerseCsv(text('boerse')),
    staff: parseStaffCsv(text('staff')),
    clients: parseClientsCsv(text('clients')),
    week: parseWeekCsv(text('week')),
    stock: parseStockCsv(text('stock')),
    sales: parseSalesCsv(text('sales')),
    wishes: parseWishesCsv(text('wishes')),
    makers: makersText === null ? new Map<string, string>() : parseMakers(makersText),
    orders: ordersText === null ? null : parseOrders(ordersText),
    spesen: spesenText === null ? null : parseSpesenCsv(spesenText),
    auswertung: auswertungText === null ? null : parseAuswertungCsv(auswertungText),
    dashboard: dashboardText === null ? null : parseDashboardCsv(dashboardText),
  };
}

export type Sheet = ReturnType<typeof readFolder>;

/** Runs every step on the (empty, migrated) database and returns the report input. */
export async function importSheet(db: Database, sheet: Sheet, now = new Date()): Promise<ReconcileInput> {
  const nowIso = now.toISOString();
  const currentWeek = weekStart(now);
  const skipped: ReconcileInput['skipped'] = [];
  const problemsOf = (file: string, problems: Problem[]) =>
    skipped.push(...problems.map((p) => ({ file, line: p.line, name: p.name, reason: p.reason, kept: p.kept })));
  problemsOf(FILES.cars, sheet.cars.problems);
  problemsOf(FILES.boerse, sheet.boerse.problems);
  problemsOf(FILES.staff, sheet.staff.problems);
  problemsOf(FILES.clients, sheet.clients.problems);
  problemsOf(FILES.week, sheet.week.problems);
  problemsOf(FILES.stock, sheet.stock.problems);
  problemsOf(FILES.sales, sheet.sales.problems);
  problemsOf(FILES.wishes, sheet.wishes.problems);
  if (sheet.spesen) problemsOf(FILES.spesen, sheet.spesen.problems);
  if (sheet.dashboard) problemsOf(FILES.dashboard, sheet.dashboard.problems);
  if (sheet.auswertung) problemsOf(FILES.auswertung, sheet.auswertung.problems);

  // 2. Cars, then Börse.
  const carsRun = await runCars(db, sheet.cars.cars);
  const boerseRun = await runBoerse(db, sheet.boerse.cars);

  // 3. Staff and the stand-in account for former sellers.
  const staffByName = new Map<string, { id: number; name: string }>();
  let firstManager: number | null = null;
  for (const s of sheet.staff.staff) {
    const [made] = await db
      .insert(users)
      .values({ email: s.email, name: s.name, role: s.role, rank: rankForRole(s.role), active: s.active })
      .onConflictDoNothing()
      .returning();
    if (!made) {
      skipped.push({ file: FILES.staff, line: s.line, name: s.name, reason: `E-Mail ${s.email} ist schon vergeben.` });
      continue;
    }
    staffByName.set(s.name.toLowerCase(), { id: made.id, name: made.name });
    if (s.role === 'management' && firstManager === null) firstManager = made.id;
  }
  const [former] = await db
    .insert(users)
    .values({ ...FORMER, role: 'sales', rank: rankForRole('sales'), active: false })
    .returning();

  // 4. Clients from the Kunden tab.
  const customerByKey = new Map<string, { id: number; phone: string }>();
  let duplicateClients = 0;
  await db.transaction(async (tx) => {
    for (const c of sheet.clients.clients) {
      const key = nameKey(c.name);
      const known = customerByKey.get(key);
      if (known) {
        duplicateClients++;
        if (!known.phone && c.phone) {
          await tx
            .update(customers)
            .set({ phone: formatPhone(c.phone) })
            .where(eq(customers.id, known.id));
          known.phone = formatPhone(c.phone);
        }
        continue;
      }
      const [made] = await tx
        .insert(customers)
        .values({ name: c.name, nameKey: key, phone: formatPhone(c.phone), createdAt: nowIso })
        .returning();
      customerByKey.set(key, { id: made.id, phone: made.phone });
    }
  });
  const clientsFromTab = customerByKey.size;

  // 5. This week: cars ticked "Woche", quota from Wochensortiment (else the category's default).
  const listedCars = await db.select().from(cars).where(isNull(cars.removedAt));
  const listedByKey = new Map(listedCars.map((c) => [carKey(c.name), c]));
  const quotaByKey = new Map(sheet.week.week.map((w) => [carKey(w.name), w.quota]));
  const weekCarIds = new Set<number>();
  for (const row of sheet.cars.cars.filter((r) => r.inWeek)) {
    const car = listedByKey.get(carKey(row.name));
    if (!car || weekCarIds.has(car.id)) continue;
    weekCarIds.add(car.id);
    await db.insert(weeklyCars).values({
      weekStart: currentWeek,
      carId: car.id,
      quota: quotaByKey.get(carKey(row.name)) ?? WEEKLY_QUOTA[car.category],
    });
  }

  // 6. Showroom units, only from Lager Kapital.
  let unitCount = 0;
  for (const u of sheet.stock.units) {
    const car = listedByKey.get(carKey(u.name));
    if (!car) {
      skipped.push({
        file: FILES.stock,
        line: u.line,
        name: u.name,
        reason: 'Fahrzeug steht nicht in Gesamtsortiment, Aussteller übersprungen.',
      });
      continue;
    }
    if (orderOnly(car.category, car.van)) {
      skipped.push({
        file: FILES.stock,
        line: u.line,
        name: u.name,
        reason: 'Vans werden nur bestellt, Aussteller übersprungen.',
      });
      continue;
    }
    await db.insert(showroomUnits).values({
      carId: car.id,
      costPrice: u.costPrice ?? car.costPrice,
      boughtAt: nowIso,
      plate: '',
      tuning: u.tuning,
    });
    unitCount++;
  }
  const stockKeys = new Set(sheet.stock.units.map((u) => carKey(u.name)));
  const tickedKeys = new Set(sheet.cars.cars.filter((r) => r.inShowroom).map((r) => carKey(r.name)));
  const showroomOnlyTicked = sheet.cars.cars
    .filter((r) => r.inShowroom && !stockKeys.has(carKey(r.name)))
    .map((r) => r.name);
  const showroomOnlyInStock = [
    ...new Map(
      sheet.stock.units
        .filter((u) => listedByKey.has(carKey(u.name)) && !tickedKeys.has(carKey(u.name)))
        .map((u) => [carKey(u.name), u.name]),
    ).values(),
  ];

  // 7. Sales.
  const allByKey = new Map(listedCars.map((c) => [carKey(c.name), c]));
  const removedCarKeys = new Set<string>();
  const patched: ReconcileInput['patched'] = [];
  const settledIds: number[] = [];
  const sheetByMonth: Record<string, number> = {};
  const sheetBySeller: Record<string, number> = {};
  let previousDate: string | null = null;
  await db.transaction(async (tx) => {
    for (const row of sheet.sales.sales) {
      const reasons: string[] = [];
      const notes = [row.note];

      let date = row.date;
      if (!date) {
        date = previousDate ?? berlinDay(now);
        notes.push('Datum fehlte');
        reasons.push('Datum fehlte');
      }
      previousDate = date;

      let seller = row.seller ? staffByName.get(row.seller.toLowerCase()) : undefined;
      const sellerName = seller ? seller.name : row.seller || 'Unbekannt';
      if (!seller) {
        seller = { id: former.id, name: FORMER.name };
        reasons.push(row.seller ? `Verkäufer „${row.seller}“ → Ehemalige` : 'Verkäufer fehlte → Ehemalige (Unbekannt)');
      }

      const key = carKey(row.car);
      let car = allByKey.get(key);
      if (!car) {
        [car] = await tx
          .insert(cars)
          .values({
            name: row.car,
            maker: sheet.makers.get(key) ?? '–',
            klass: '–',
            category: 'none',
            costPrice: row.costPrice ?? 0,
            margin: 0,
            van: benefactorVan(sheet.makers.get(key) ?? '', row.car),
            removedAt: nowIso,
          })
          .returning();
        allByKey.set(key, car);
        removedCarKeys.add(key);
      }
      if (removedCarKeys.has(key))
        reasons.push(`Fahrzeug „${row.car}“ fehlt im Katalog, als entferntes Fahrzeug angelegt`);

      const ck = nameKey(row.customer);
      let customer = customerByKey.get(ck);
      if (!customer) {
        const [made] = await tx
          .insert(customers)
          .values({ name: row.customer, nameKey: ck, phone: formatPhone(row.phone), createdAt: nowIso })
          .returning();
        customer = { id: made.id, phone: made.phone };
        customerByKey.set(ck, customer);
      } else if (!customer.phone && row.phone) {
        await tx
          .update(customers)
          .set({ phone: formatPhone(row.phone) })
          .where(eq(customers.id, customer.id));
        customer.phone = formatPhone(row.phone);
      }

      const salePrice = row.salePrice ?? 0;
      if (row.salePrice === null) {
        notes.push('Preis fehlte');
        reasons.push('Preis fehlte');
      }
      const createdAt = `${date}T11:00:00.000Z`;
      const saleWeek = weekStart(new Date(createdAt));
      const [made] = await tx
        .insert(sales)
        .values({
          sellerId: seller.id,
          sellerName,
          carId: car.id,
          customerId: customer.id,
          customerName: row.customer,
          phone: formatPhone(row.phone),
          plate: row.plate,
          note: notes.filter(Boolean).join(' / '),
          salePrice,
          costPrice: row.costPrice ?? car.costPrice,
          listPrice: salePrice,
          status: row.status,
          approval: 'none',
          weekStart: saleWeek,
          fromQuota: saleWeek === currentWeek && weekCarIds.has(car.id) && !row.showroomSale,
          catalogOrder:
            !row.settled &&
            saleWeek === currentWeek &&
            !weekCarIds.has(car.id) &&
            !row.showroomSale &&
            !orderOnly(car.category, car.van),
          createdAt,
          reservedUntil: null,
          discountKnown: false,
        })
        .returning();
      if (row.settled) settledIds.push(made.id);
      if (reasons.length) patched.push({ line: row.line, customer: row.customer, reasons });

      // The sheet's own sums, with a missing date taken from the row above (as imported) and a missing price as 0.
      const month = date.slice(0, 7);
      sheetByMonth[month] = (sheetByMonth[month] ?? 0) + salePrice;
      const name = row.seller || 'Unbekannt';
      sheetBySeller[name] = (sheetBySeller[name] ?? 0) + salePrice;
    }
  });

  // 8. One payout "Altdaten" for the booked sales, so they stay out of today's pool.
  if (settledIds.length) {
    const createdBy = firstManager ?? former.id;
    const [payout] = await db
      .insert(payouts)
      .values({ createdAt: nowIso, createdBy, pool: 0, weekStart: weekStart(now) })
      .returning();
    await db.update(sales).set({ payoutId: payout.id }).where(inArray(sales.id, settledIds));
  }

  // 9. Merkliste.
  const wishesRun = await runWishes(db, sheet.wishes.rows);
  // Cars a client has bought since the entry was made leave the Merkliste (fulfilWishes).
  const fulfilled = await fulfilWishes(db);

  // 10. Spesen and the past Grundgehalt (after staff and sales), when the sheet has the Spesen tab.
  const spesenRun =
    sheet.spesen && !sheet.dashboard
      ? { lines: ['dashboard.csv (Reiter „Dashboard“) fehlt, Spesen und Grundgehalt nicht importiert.'], mismatches: 0 }
      : sheet.spesen
        ? await runSpesen(
            db,
            {
              spesen: sheet.spesen.rows,
              staff: sheet.staff.staff,
              team: sheet.dashboard!.team,
              auswertung: sheet.auswertung?.weeks,
              salesByWeek: salesByWeekOf(sheet.sales.sales),
            },
            { now },
          )
        : null;

  // Report input, read back from the database.
  const count = async (table: typeof sales | typeof customers | typeof wishes | typeof wishCars) =>
    (await db.select({ n: sql<number>`count(*)` }).from(table))[0].n;
  const sumBy = async (expr: ReturnType<typeof sql>) =>
    Object.fromEntries(
      (
        await db
          .select({ k: sql<string>`${expr}`, v: sql<number>`sum(${sales.salePrice})` })
          .from(sales)
          .groupBy(expr)
      ).map((r) => [r.k, r.v]),
    );
  const allSales = await db.select().from(sales);
  const salesByCustomer = new Map<number, number>();
  for (const s of allSales)
    if (s.customerId !== null) salesByCustomer.set(s.customerId, (salesByCustomer.get(s.customerId) ?? 0) + 1);

  const firstClients = new Map<string, (typeof sheet.clients.clients)[number]>();
  for (const c of sheet.clients.clients) if (!firstClients.has(nameKey(c.name))) firstClients.set(nameKey(c.name), c);
  const purchases = [...firstClients.values()]
    .filter((c) => c.purchases !== null)
    .map((c) => ({
      name: c.name,
      sheet: c.purchases!,
      db: salesByCustomer.get(customerByKey.get(nameKey(c.name))!.id) ?? 0,
    }));

  const entries = await new CatalogService(db, new SettingsService(db)).entries(currentWeek);
  const week = new Map<string, { name: string; sheet: number | null; app: number | null }>();
  for (const e of entries.filter((x) => x.inWeek))
    week.set(carKey(e.name), { name: e.name, sheet: null, app: e.quotaLeft });
  for (const [name, left] of sheet.week.leftBySheet) {
    const row = week.get(carKey(name)) ?? { name, sheet: null, app: null };
    row.sheet = left;
    week.set(carKey(name), row);
  }

  const units = await db
    .select({ name: cars.name, count: sql<number>`count(*)` })
    .from(showroomUnits)
    .innerJoin(cars, eq(cars.id, showroomUnits.carId))
    .groupBy(cars.name)
    .orderBy(cars.name);

  const open = allSales.filter((s) => s.payoutId === null);
  const pool = computePool(open);

  let ordersNotInArchive: ReconcileInput['ordersNotInArchive'] = null;
  if (sheet.orders) {
    const archive = new Map<string, number>();
    const orderKey = (customer: string, car: string) => `${nameKey(customer)}|${carKey(car)}`;
    for (const s of sheet.sales.sales)
      archive.set(orderKey(s.customer, s.car), (archive.get(orderKey(s.customer, s.car)) ?? 0) + 1);
    ordersNotInArchive = sheet.orders.filter((o) => {
      const left = archive.get(orderKey(o.customer, o.car)) ?? 0;
      if (left > 0) archive.set(orderKey(o.customer, o.car), left - 1);
      return left === 0;
    });
  }

  return {
    counts: [
      ['Fahrzeuge aus Gesamtsortiment', sheet.cars.cars.length],
      ['Börse-Fahrzeuge neu angelegt', boerseRun.added.length],
      ['Mitarbeiter', staffByName.size],
      [
        'davon ausgeschieden (deaktiviert)',
        sheet.staff.staff.filter((s) => !s.active && staffByName.has(s.name.toLowerCase())).length,
      ],
      ['Kunden aus dem Reiter Kunden', clientsFromTab],
      ['Kunden doppelt im Reiter Kunden (zusammengelegt)', duplicateClients],
      ['Kunden nur aus Verkäufen angelegt', customerByKey.size - clientsFromTab],
      ['Kunden gesamt (mit Merkliste)', await count(customers)],
      ['Fahrzeuge im Wochensortiment', weekCarIds.size],
      ['Aussteller', unitCount],
      ['Verkäufe', await count(sales)],
      ['davon abgerechnet (Auszahlung „Altdaten“)', settledIds.length],
      ['davon auf „Ehemalige“', allSales.filter((s) => s.sellerId === former.id).length],
      ...sheet.staff.staff
        .filter((s) => !s.active && staffByName.has(s.name.toLowerCase()))
        .map((s): [string, number] => [
          `davon auf dem deaktivierten Konto ${s.name}`,
          allSales.filter((x) => x.sellerId === staffByName.get(s.name.toLowerCase())!.id).length,
        ]),
      ['Entfernte Fahrzeuge für alte Verkäufe angelegt', removedCarKeys.size],
      ['Merkliste-Einträge', await count(wishes)],
      ['Merkliste-Fahrzeuge', await count(wishCars)],
    ],
    sales: { sheet: sheet.sales.sales.length, imported: allSales.length },
    revenueByMonth: { sheet: sheetByMonth, db: await sumBy(sql`strftime('%Y-%m', ${sales.createdAt})`) },
    revenueBySeller: { sheet: sheetBySeller, db: await sumBy(sql`${sales.sellerName}`) },
    purchases,
    week: [...week.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')),
    units,
    showroomOnlyTicked,
    showroomOnlyInStock,
    pool: { pool: pool.pool, sellers: pool.sellerIds.length, openSales: open.filter(countsForPool).length },
    patched,
    skipped,
    ordersNotInArchive,
    spesen: spesenRun,
    details: [
      { title: 'Fahrzeugimport (import:cars)', lines: carsRun.lines },
      { title: 'Börse (import:boerse)', lines: boerseRun.lines },
      { title: 'Merkliste (import:merkliste)', lines: wishesRun.lines },
      {
        title: 'Merkliste bereinigt',
        lines: [
          `Merkliste erfüllt (schon gekauft): ${fulfilled.length}`,
          ...fulfilled.map((f) => `  ${f.customerName}: ${f.carName}`),
        ],
      },
    ],
  };
}

/** Deletes the database file at `path` (and its -wal/-shm/-journal), makes the folder, opens it and migrates. */
export async function freshDatabase(path: string): Promise<LibSQLDatabase & { $client: Client }> {
  for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(`${path}${suffix}`, { force: true });
  mkdirSync(dirname(path), { recursive: true });
  const db = drizzle(`file:${path.replaceAll('\\', '/')}`);
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../../drizzle/', import.meta.url)) });
  return db;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  const dbAt = args.indexOf('--db');
  const dbArg = dbAt >= 0 ? args[dbAt + 1] : undefined;
  const folder = args.find((a, i) => !a.startsWith('--') && (dbAt < 0 || i !== dbAt + 1));
  if (!folder || (dbAt >= 0 && !dbArg)) {
    console.error('Aufruf: npm run import:all -- <Ordner mit den CSV-Dateien> [--db <Datei>]');
    process.exit(2);
  }
  const target = resolveTarget(dbArg, process.env);
  if ('refused' in target) {
    console.error(target.refused);
    process.exit(2);
  }

  let sheet: Sheet;
  try {
    sheet = readFolder(folder);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(2);
  }

  let db: Awaited<ReturnType<typeof freshDatabase>>;
  try {
    db = await freshDatabase(target.path);
  } catch (e) {
    console.error(`${target.path} lässt sich nicht löschen (läuft start:probe noch?): ${(e as Error).message}`);
    process.exit(2);
  }

  // The trial has its own picture folder (start:probe uses it), filled with a copy of the live pictures.
  const liveImages = resolve(process.env.IMAGES_DIR ?? 'data/images');
  const probeImages = resolve(PROBE_IMAGES);
  if (!samePath(liveImages, probeImages)) {
    rmSync(probeImages, { recursive: true, force: true });
    if (existsSync(liveImages)) cpSync(liveImages, probeImages, { recursive: true });
  }

  const { lines, mismatches } = reconcile(await importSheet(db, sheet));
  // The trial database counts as installed, so start:probe does not show the install wizard.
  await db
    .insert(settings)
    .values({ key: INSTALL_DONE, value: 1 })
    .onConflictDoUpdate({ target: settings.key, set: { value: 1 } });
  console.log(`Zieldatenbank: ${target.path}`);
  for (const line of lines) console.log(line);
  process.exitCode = mismatches ? 1 : 0;
  db.$client.close();
}
