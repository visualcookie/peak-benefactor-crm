// Runs the compiled full import (dist/import/import-all.js) on a folder of tiny CSVs and a temporary database.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { promisify } from 'node:util';
import { resolveTarget } from '../dist/import/import-all.js';
import { files, writeSheet } from './fixtures/sheet.ts';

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

writeSheet(folder);

async function importAll(args: string[], env: Record<string, string | undefined> = {}, cwd = process.cwd()) {
  try {
    const { stdout } = await run(process.execPath, [resolve('dist/import/import-all.js'), ...args], {
      cwd,
      env: { ...process.env, DATABASE_URL: undefined, ...env },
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
  const [managers] = await query(`select count(*) n from users where role = 'management'`);
  assert.equal(managers.n, 2, 'only Brian and Gerd, no extra admin account');
  const [brian] = await query(`select id from users where name = 'Brian'`);
  const [installed] = await query(`select value from settings where key = 'installDone'`);
  assert.equal(installed.value, 1, 'the probe database is installed, so start:probe skips the wizard');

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
  assert.equal(payout.created_by, brian.id);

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

  // The open sales are paid, not delivered: none is in the pool yet (only delivered sales count).
  assert.match(r.out, /Topf: 0 \$ aus 0 offenen Verkäufen/);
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
  writeSheet(wishFolder);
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
  writeSheet(wishFolder);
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

test('with spesen.csv and auswertung.csv import:all also imports Spesen and the past Grundgehalt', async () => {
  const withSpesen = join(dir, 'csv-spesen');
  const spesenDb = join(dir, 'probe-spesen.db');
  writeSheet(withSpesen);
  writeFileSync(
    join(withSpesen, 'spesen.csv'),
    [
      'Datum,KW,Monat,Kategorie,Beschreibung,Betrag,Bezahlt von,IBAN,Erstattet,Bemerkung',
      '10.12.2026,KW 50 (2026),Dezember 2026,Tuning,1x Aussteller,2150,Brian,795-003,TRUE',
    ].join('\n'),
  );
  writeFileSync(
    join(withSpesen, 'auswertung.csv'),
    [
      'Woche ab,09.11.2026',
      'Umsatz,0',
      '− Einkauf (EK),0',
      '− Provision (25 %),0',
      '− Personal,35000',
      '− Miete,12367',
      '− Spesen gesamt,0',
      'Betriebsergebnis,-47367',
    ].join('\n'),
  );
  writeFileSync(join(withSpesen, 'dashboard.csv'), [',IBAN,Rang', 'Brian,1,Leitung', 'OFFEN,,'].join('\n'));
  const r = await importAll([withSpesen, '--db', spesenDb]);
  assert.match(r.out, /Spesen und Grundgehalt \(import:spesen\)/, r.out);
  assert.match(r.out, /Auszahlungen mit Grundgehalt \(KW 46-52\): 7/);
  assert.equal((await query('select count(*) n from expenses', spesenDb))[0].n, 2, 'Spesen row and Miete of KW 46');
  assert.equal((await query('select count(*) n from activities', spesenDb))[0].n, 0, 'imports log nothing');
});

test('import:spesen needs --db and says so in German', async () => {
  try {
    await run(process.execPath, [resolve('dist/import/import-spesen.js'), folder]);
    assert.fail('should refuse');
  } catch (e: any) {
    assert.equal(e.code, 2);
    assert.match(String(e.stderr), /--db/);
  }
});

test('without dashboard.csv import:all skips Spesen with a note; import:spesen refuses', async () => {
  const folder3 = join(dir, 'csv-nodash');
  writeSheet(folder3);
  writeFileSync(join(folder3, 'spesen.csv'), 'Datum,Kategorie,Beschreibung,Betrag,Bezahlt von,Erstattet\n');
  const r = await importAll([folder3, '--db', join(dir, 'probe-nodash.db')]);
  assert.match(r.out, /dashboard\.csv.*fehlt/);
  try {
    await run(process.execPath, [resolve('dist/import/import-spesen.js'), folder3, '--db', join(dir, 'x.db')]);
    assert.fail('should refuse');
  } catch (e: any) {
    assert.equal(e.code, 2);
    assert.match(String(e.stderr), /Dashboard/);
  }
});
