// Runs the compiled full import (dist/import/import-all.js) on a folder of tiny CSVs and a temporary database.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { after, test } from 'node:test';
import { resolveTarget } from '../dist/import/import-all.js';
import { berlinDay } from '../dist/domain/rules.js';

const run = promisify(execFile);
const dir = mkdtempSync(join(tmpdir(), 'benefactor-import-all-'));
const folder = join(dir, 'csv');
const dbPath = join(dir, 'probe.db');
mkdirSync(folder);
after(() => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
});

const today = berlinDay().split('-').reverse().join('.');
const files: Record<string, string[]> = {
  'gesamtsortiment-2.0.csv': [
    'GESAMTSORTIMENT 2.0',
    'Bild,Fahrzeug,Hersteller,Klasse,Kategorie,Sitze,Kofferraum,Status,EK,Marge %,VK Woche,VK Katalog,VK Gewerbe,Woche,Aussteller,Sonder-VK,Tuning,Kundentyp',
    ',Panto,Benefactor,Kompaktwagen,Kernmodell,2,50 kg,,6.000$,30,,,,TRUE,TRUE,,,',
    ',Dubsta,Benefactor,SUV,Kernmodell,4,,,50.000$,20,,,,FALSE,FALSE,,,',
  ],
  'autoboerse.csv': ['Fahrzeug,Hersteller,Spawnname,EK', 'Rhapsody,Declasse,rhapsody,10000'],
  'stammdaten.csv': ['Personalliste Aktuell + Ehemalige,Rang,Letzter Tag', 'Brian,Leitung,', 'Gerd,Ceo,24.12.2026'],
  'kunden.csv': ['Name,Telefonnummer,Anzahl gekaufte Fahrzeuge', 'Klaus Tahler,015-111,1', 'Derek Ofsmaw,,1'],
  'wochensortiment-2.0.csv': [
    'Wochensortiment,,,,,,,,,',
    'Fahrzeugname,Hersteller,Klasse,Sitze,Kofferraum,VK Preis,VK Gewerbe,Infos,Wochen-Kontingent,Noch bestellbar',
    'Panto,Benefactor,Kompaktwagen,2,50,8000,—,Aussteller vor Ort,5,4',
  ],
  'lager-kapital.csv': ['Bild,Fahrzeugname,Hersteller,EK / Ausstellerpreis,Tuning', ',Panto,Benefactor,,Stufe1'],
  'kundenkartei-gesamt.csv': [
    'Kunde,Fahrzeug,Kennzeichen,Telefon,Datum,Status,Verkäufer,VK Preis,Sonder-EK,Sonder-EK Preis,Bemerkung,Buchhaltung,Zählt,Umsatz,Einkauf (EK),Woche ab,Monat ab',
    `Jane Doe,Panto,XY1,,${today},Bezahlt,Brian,8000,FALSE,,,OFFEN,1,8000,,,`,
    'Klaus Tahler,Dubsta,AB1,,01.11.2026,Ausgeliefert,Gerd,60000,FALSE,,,ERFOLGT,1,60000,50000,,',
    'Derek Ofsmaw,Washington,,,,Ausgeliefert,,,FALSE,,Eigenbedarf,ERFOLGT,1,,,,',
    `Cat Alog,Dubsta,CA1,,${today},Bezahlt,Brian,60000,FALSE,,,OFFEN,1,60000,50000,,`,
    `Show Room,Dubsta,SR1,,${today},Bezahlt,Brian,60000,FALSE,,Aussteller,OFFEN,1,60000,50000,,`,
  ],
  'merkliste.csv': [
    'Aktion,Datum,Kunde,Telefon,Wunschauto 1,Wunschauto 2,Wunschauto 3,Budget,Verkäufer,Status,Rückruf am,Notiz',
    ',01.12.2026,Klaus Tahler,,Panto,,,,Brian,Offen,,',
  ],
  'komplett.csv': ['Fahrzeugname,Hersteller,Spawnname', 'Washington,Albany,washington'],
  'bestellungen.csv': ['Kunde,Fahrzeug,Kennzeichen', 'Klaus Tahler,dubsta,AB1', 'Old Man,Panto,', ',,'],
};
for (const [name, lines] of Object.entries(files)) writeFileSync(join(folder, name), lines.join('\n'));

async function importAll(args: string[], env: Record<string, string | undefined> = {}, cwd = process.cwd()) {
  try {
    const { stdout } = await run(process.execPath, [resolve('dist/import/import-all.js'), ...args], {
      cwd,
      env: { ...process.env, ADMIN_EMAIL: 'chef@example.com', ADMIN_NAME: 'Chef', DATABASE_URL: undefined, ...env },
    });
    return { code: 0, out: stdout };
  } catch (e: any) {
    return { code: e.code as number, out: `${e.stdout}${e.stderr}` };
  }
}

// Queries run in a child process: a libSQL client in this process keeps the file locked on Windows for a while after
// close(), and the next import could not delete the probe database ("EPERM").
async function query(sql: string, db = dbPath) {
  const script = `const { createClient } = require('@libsql/client');
    const c = createClient({ url: process.argv[1] });
    c.execute(process.argv[2]).then(({ rows }) => { console.log(JSON.stringify(rows.map((r) => ({ ...r })))); c.close(); });`;
  const { stdout } = await run(process.execPath, ['-e', script, `file:${db.replaceAll('\\', '/')}`, sql]);
  return JSON.parse(stdout) as Record<string, any>[];
}

const counts = async () => {
  const out: Record<string, unknown> = {};
  for (const t of [
    'users',
    'customers',
    'cars',
    'weekly_cars',
    'showroom_units',
    'sales',
    'payouts',
    'wishes',
    'wish_cars',
  ]) {
    out[t] = (await query(`select count(*) n from ${t}`))[0].n;
  }
  return out;
};

let firstReport = '';

test('imports everything into the target database', async () => {
  const r = await importAll([folder, '--db', dbPath]);
  assert.equal(r.code, 0, r.out);
  firstReport = r.out;

  const [ehemalige] = await query(`select * from users where name = 'Ehemalige'`);
  assert.equal(ehemalige.email, 'ehemalige@benefactor.invalid');
  assert.equal(ehemalige.role, 'sales');
  assert.equal(ehemalige.active, 0);
  const [admin] = await query(`select * from users where email = 'chef@example.com'`);
  assert.equal(admin.role, 'management');

  const sales = await query(`select s.*, u.name account, u.active account_active, c.name car_name, c.removed_at, c.maker
    from sales s join users u on u.id = s.seller_id join cars c on c.id = s.car_id order by s.id`);
  assert.equal(sales.length, 5);
  const [jane, klaus, derek, catalog, showroom] = sales;

  assert.equal(derek.account, 'Ehemalige');
  assert.equal(derek.seller_name, 'Unbekannt');
  assert.equal(derek.sale_price, 0);
  assert.equal(derek.created_at, '2026-11-01T11:00:00.000Z', 'date of the row above');
  assert.match(String(derek.note), /^Eigenbedarf \/ Datum fehlte \/ Preis fehlte$/);
  assert.equal(derek.car_name, 'Washington');
  assert.ok(derek.removed_at, 'missing car is created removed');
  assert.equal(derek.maker, 'Albany');

  assert.equal(klaus.account, 'Gerd', 'a leaver keeps his own account');
  assert.equal(klaus.account_active, 0);
  assert.equal(klaus.seller_name, 'Gerd');
  assert.ok(klaus.payout_id !== null, 'settled sale is paid out');
  assert.equal(klaus.from_quota, 0);
  assert.equal(klaus.week_start, '2026-10-26');

  assert.equal(jane.account, 'Brian');
  assert.equal(jane.from_quota, 1);
  assert.equal(jane.catalog_order, 0, 'a week car is no catalogue order');
  assert.equal(klaus.catalog_order, 0, 'a settled sale is no catalogue order');
  assert.equal(catalog.catalog_order, 1, 'an open sale of a car outside the week this week');
  assert.equal(showroom.catalog_order, 0, 'an open showroom sale of a car outside the week');
  for (const s of sales) assert.equal(s.discount_known, 0, 'the sheet has no list price: Rabatt unknown');
  assert.equal(jane.payout_id, null);
  assert.equal(jane.cost_price, 6_000, 'missing EK is the car EK');
  assert.equal(jane.list_price, 8_000);
  assert.equal(jane.approval, 'none');

  const [payout] = await query('select * from payouts');
  assert.equal(payout.pool, 0);
  assert.equal(payout.created_by, admin.id);

  const [unit] = await query('select u.*, c.name from showroom_units u join cars c on c.id = u.car_id');
  assert.equal(unit.name, 'Panto');
  assert.equal(unit.cost_price, 6_000);
  assert.equal(unit.tuning, 'stage1');
  assert.equal(unit.plate, '');

  const week = await query('select w.*, c.name from weekly_cars w join cars c on c.id = w.car_id');
  assert.deepEqual(
    week.map((w) => [w.name, w.quota]),
    [['Panto', 5]],
  );

  const [klausCustomer] = await query(`select * from customers where name = 'Klaus Tahler'`);
  assert.equal(klausCustomer.phone, '015-111');
  assert.equal((await query('select * from wishes')).length, 1);

  assert.match(r.out, /Topf.*5\.500 \$/);
  assert.match(r.out, /davon auf dem deaktivierten Konto Gerd: 1\n/);
  assert.match(r.out, /davon auf „Ehemalige“: 1\n/);
  assert.match(r.out, /Old Man/);
  assert.doesNotMatch(r.out, /Klaus Tahler.*dubsta/i);
  assert.match(r.out, /Keine Abweichungen/);
});

test('running it again rebuilds the same database and report', async () => {
  const before = await counts();
  const r = await importAll([folder, '--db', dbPath]);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(await counts(), before);
  assert.equal(r.out, firstReport);
});

test('a missing required file stops the run', async () => {
  const partial = join(dir, 'partial');
  mkdirSync(partial);
  writeFileSync(join(partial, 'gesamtsortiment-2.0.csv'), files['gesamtsortiment-2.0.csv'].join('\n'));
  const r = await importAll([partial, '--db', join(dir, 'other.db')]);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /stammdaten\.csv/);
});

test('refuses the normal database unless --db names it', async () => {
  // The default target data/probe.db is the DATABASE_URL here: refused before anything is touched.
  const cwd = join(dir, 'cwd');
  mkdirSync(cwd);
  const r = await importAll([folder], { DATABASE_URL: 'file:./data/probe.db' }, cwd);
  assert.equal(r.code, 2, r.out);
  assert.match(r.out, /Zieldatenbank ist die normale Datenbank\. Mit --db ausdrücklich angeben\./);
  assert.equal(existsSync(join(cwd, 'data')), false);

  const env = { DATABASE_URL: 'file:./data/benefactor.db' };
  assert.ok('refused' in resolveTarget(undefined, env, cwd, 'data/benefactor.db'));
  assert.ok('refused' in resolveTarget(undefined, { DATABASE_URL: 'file:data/other.db' }, cwd, 'data/benefactor.db'));
  assert.ok('refused' in resolveTarget(undefined, { DATABASE_URL: `file:${join(cwd, 'data', 'probe.db')}` }, cwd));
  assert.deepEqual(resolveTarget(undefined, env, cwd), { path: join(cwd, 'data', 'probe.db') });
  assert.deepEqual(resolveTarget('data/benefactor.db', env, cwd), { path: join(cwd, 'data', 'benefactor.db') });
});

test("import puts the row's budget on Börse cars and status/callback on every car", async () => {
  const wishFolder = join(dir, 'csv-wishes');
  mkdirSync(wishFolder);
  const wishDb = join(dir, 'wishes.db');
  for (const [name, lines] of Object.entries(files)) writeFileSync(join(wishFolder, name), lines.join('\n'));
  writeFileSync(
    join(wishFolder, 'merkliste.csv'),
    [
      'Aktion,Datum,Kunde,Telefon,Wunschauto 1,Wunschauto 2,Wunschauto 3,Budget,Verkäufer,Status,Rückruf am,Notiz',
      ',01.12.2026,Mia Meyer,,Rhapsody,Panto,,20000,Brian,Kontaktiert,30.12.2026,',
      ',02.12.2026,Mia Meyer,,Dubsta,,,15000,Brian,Offen,,',
    ].join('\n'),
  );
  const r = await importAll([wishFolder, '--db', wishDb]);
  assert.equal(r.code, 0, r.out);

  const rows = await query(
    `select c.name, wc.status, wc.budget, wc.callback_on from wish_cars wc
    join cars c on c.id = wc.car_id join wishes w on w.id = wc.wish_id join customers cu on cu.id = w.customer_id
    where cu.name = 'Mia Meyer' order by wc.position`,
    wishDb,
  );
  assert.deepEqual(
    rows.map((x) => [x.name, x.status, x.budget, x.callback_on]),
    [
      ['Rhapsody', 'contacted', 20000, '2026-12-30'],
      ['Panto', 'contacted', null, '2026-12-30'],
      // merged in by the second row: that row's values, no budget on a core car
      ['Dubsta', 'open', null, null],
    ],
  );
});

test('a car the client bought after wishing for it leaves the Merkliste, and the report lists it', async () => {
  const wishFolder = join(dir, 'csv-fulfil');
  mkdirSync(wishFolder);
  const wishDb = join(dir, 'fulfil.db');
  for (const [name, lines] of Object.entries(files)) writeFileSync(join(wishFolder, name), lines.join('\n'));
  writeFileSync(
    join(wishFolder, 'merkliste.csv'),
    [
      'Aktion,Datum,Kunde,Telefon,Wunschauto 1,Wunschauto 2,Wunschauto 3,Budget,Verkäufer,Status,Rückruf am,Notiz',
      // Jane bought a Panto today; Klaus bought his Dubsta before the entry.
      ',01.12.2026,Jane Doe,,Panto,Dubsta,,,Brian,Offen,,',
      ',01.12.2026,Klaus Tahler,,Dubsta,,,,Brian,Offen,,',
    ].join('\n'),
  );
  const r = await importAll([wishFolder, '--db', wishDb]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Merkliste erfüllt \(schon gekauft\): 1\n\s+Jane Doe: Panto\n/);
  const rows = await query(
    `select cu.name, c.name car from wish_cars wc join cars c on c.id = wc.car_id
    join wishes w on w.id = wc.wish_id join customers cu on cu.id = w.customer_id order by cu.name`,
    wishDb,
  );
  assert.deepEqual(
    rows.map((x) => [x.name, x.car]),
    [
      ['Jane Doe', 'Dubsta'],
      ['Klaus Tahler', 'Dubsta'],
    ],
  );
});
