// Runs the compiled import command (dist/import/import-cars.js) against a temporary database.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { after, test } from 'node:test';
import { createClient } from '@libsql/client';

const run = promisify(execFile);
const dir = mkdtempSync(join(tmpdir(), 'benefactor-import-'));
const url = `file:${join(dir, 'import.db').replaceAll('\\', '/')}`;

const HEADER =
  'Bild,Fahrzeug,Hersteller,Klasse,Kategorie,Sitze,Kofferraum,Status,EK,Marge %,VK Woche,VK Katalog,VK Gewerbe,Woche,Aussteller,Sonder-VK,Tuning,Kundentyp';
const csv = (name: string, ...rows: string[]) => {
  const path = join(dir, name);
  writeFileSync(path, ['GESAMTSORTIMENT 2.0', HEADER, ...rows].join('\n'));
  return path;
};

async function importCars(file: string, ...flags: string[]) {
  try {
    const { stdout } = await run(process.execPath, ['dist/import/import-cars.js', file, ...flags], {
      env: { ...process.env, DATABASE_URL: url },
    });
    return { code: 0, out: stdout };
  } catch (e: any) {
    return { code: e.code as number, out: `${e.stdout}${e.stderr}` };
  }
}

async function carsInDb() {
  const c = createClient({ url });
  const { rows } = await c.execute(
    'select name, category, cost_price, margin, business_price, note from cars order by name',
  );
  c.close();
  return rows.map((r) => ({ ...r }));
}

after(() => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
});

const panto = ',Panto,Benefactor,Kompaktwagen,Kernmodell,2,50 kg,,6.000$,30,8.000$,10.000$,,FALSE,TRUE,,,';
const imperial =
  ',Imperial,Benefactor,Commercial,Sondermodell,4,150 kg,,35.000$,30,46.000$,,42.000$,FALSE,TRUE,,Optik,Privat + Gewerbe';

test('a dry run on a fresh database saves nothing', async () => {
  const r = await importCars(csv('a.csv', panto, imperial), '--dry-run');
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Probelauf/);
  assert.match(r.out, /Neu: 2/);
  assert.deepEqual(await carsInDb(), []);
});

test('imports new cars', async () => {
  const r = await importCars(csv('a.csv', panto, imperial));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Neu: 2/);
  assert.match(r.out, /Aussteller vor Ort laut Liste: 2/);
  assert.doesNotMatch(r.out, /Abweichung/);
  assert.deepEqual(await carsInDb(), [
    {
      name: 'Imperial',
      category: 'special',
      cost_price: 35_000,
      margin: 300,
      business_price: 42_000,
      note: '4 Sitze · 150 kg Kofferraum · Privat + Gewerbe',
    },
    {
      name: 'Panto',
      category: 'core',
      cost_price: 6_000,
      margin: 300,
      business_price: null,
      note: '2 Sitze · 50 kg Kofferraum',
    },
  ]);
});

test('running it again updates changed prices and keeps the rest', async () => {
  const cheaper = panto.replace('6.000$', '5.500$');
  const r = await importCars(csv('b.csv', cheaper, imperial));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Neu: 0/);
  assert.match(r.out, /Geändert: 1\n {2}Panto \(costPrice: 6000 → 5500\)/);
  assert.match(r.out, /Unverändert: 1/);
  assert.equal((await carsInDb()).find((c) => c.name === 'Panto')?.cost_price, 5_500);
});

test('unreadable rows are reported and the readable ones still imported', async () => {
  const r = await importCars(
    csv(
      'c.csv',
      ',Broken,Benefactor,SUV,Kernmodell,4,,,abc,30,8.000$,,,FALSE,FALSE,,,',
      panto,
      imperial,
      ',Newcomer,Obey,SUV,Topmodell,4,,,90.000$,22,110.000$,150.000$,,TRUE,FALSE,,,',
    ),
  );
  assert.equal(r.code, 1);
  assert.match(r.out, /Neu: 1/);
  assert.match(r.out, /Zeile 3 „Broken“: EK „abc“/);
  assert.equal((await carsInDb()).length, 3);
});

test('a wrong file stops before writing anything', async () => {
  const path = join(dir, 'wrong.csv');
  writeFileSync(path, 'Kunde,Telefon\nMax,555\n');
  const r = await importCars(path);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /Kopfzeile/);
  assert.equal((await carsInDb()).length, 3);
});

test('a sheet VK Woche that differs from the calculated one is reported, the car still imported', async () => {
  // EK 6 000 + 30 % = 7 800, rounded up 8 000; the sheet says 9 000.
  const offset = ',Offset,Benefactor,Kompaktwagen,Kernmodell,2,,,6.000$,30,9.000$,10.000$,,FALSE,FALSE,,,';
  const r = await importCars(csv('d.csv', panto, imperial, offset));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Neu: 1/);
  assert.match(r.out, /Abweichung VK Woche: Offset \(Liste 9\.000 \$, berechnet 8\.000 \$\)/);
  assert.doesNotMatch(r.out, /Abweichung VK Woche: Panto/);
  assert.equal((await carsInDb()).find((c) => c.name === 'Offset')?.margin, 300);
});

test('a changed margin is an update', async () => {
  const r = await importCars(csv('e.csv', panto.replace(',30,', ',"22,5",'), imperial));
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /Panto \(margin: 300 → 225\)/);
  assert.equal((await carsInDb()).find((c) => c.name === 'Panto')?.margin, 225);
});

async function importBoerse(file: string, ...flags: string[]) {
  try {
    const { stdout } = await run(process.execPath, ['dist/import/import-boerse.js', file, ...flags], {
      env: { ...process.env, DATABASE_URL: url },
    });
    return { code: 0, out: stdout };
  } catch (e: any) {
    return { code: e.code as number, out: `${e.stdout}${e.stderr}` };
  }
}

test('import:boerse adds exchange cars and leaves EK, margin and a set category of existing cars', async () => {
  await importCars(csv('b.csv', panto));
  const path = join(dir, 'boerse.csv');
  writeFileSync(
    path,
    'Fahrzeugname,Hersteller,Spawnname,Preis EK,"Händler\nRelease"\nPanto,Benefactor,panto,9999,\n10F,Obey,tenf,130000,Kernmodell\n',
  );
  const dry = await importBoerse(path, '--dry-run');
  assert.equal(dry.code, 0, dry.out);
  assert.match(dry.out, /Neu: 1/);
  assert.match(dry.out, /Geändert: 1/);
  const c = createClient({ url });
  assert.equal((await c.execute("select 1 from cars where name = '10F'")).rows.length, 0);
  const r = await importBoerse(path);
  assert.equal(r.code, 0, r.out);
  const { rows } = await c.execute(
    "select name, klass, category, cost_price, margin, spawn_name from cars where name in ('10F', 'Panto') order by name",
  );
  c.close();
  assert.deepEqual(
    rows.map((x) => ({ ...x })),
    [
      { name: '10F', klass: '–', category: 'exchange', cost_price: 130_000, margin: 0, spawn_name: 'tenf' },
      { name: 'Panto', klass: 'Kompaktwagen', category: 'core', cost_price: 6_000, margin: 300, spawn_name: 'panto' },
    ],
  );
});

test('a new Benefactor van gets the van flag; a re-run keeps a flag changed by hand', async () => {
  const vans = createClient({ url });
  const flag = async (name: string) =>
    Number((await vans.execute({ sql: 'select van from cars where name = ?', args: [name] })).rows[0]?.van);
  try {
    // Imperial (Benefactor) was inserted by the first import above; Panto is no van.
    assert.equal(await flag('Imperial'), 1);
    assert.equal(await flag('Panto'), 0);
    await vans.execute("update cars set van = 0 where name = 'Imperial'");
    const r = await importCars(csv('f.csv', panto, imperial.replace('35.000$', '36.000$')));
    assert.equal(r.code, 0, r.out);
    assert.equal(await flag('Imperial'), 0, 'the update leaves van alone');
  } finally {
    vans.close();
  }
});

test('Kundentyp "Nur Gewerbe" sets Verkauf an on insert; a re-run keeps a value changed by hand', async () => {
  const db = createClient({ url });
  const saleTo = async (name: string) =>
    String((await db.execute({ sql: 'select sale_to from cars where name = ?', args: [name] })).rows[0]?.sale_to);
  const jogger =
    ',Jogger Passenger,Benefactor,Commercial,Sondermodell,10,60 kg,,40.000$,20,48.000$,,48.000$,FALSE,TRUE,,Optik,Nur Gewerbe';
  try {
    const r = await importCars(csv('g.csv', panto, imperial, jogger));
    assert.equal(r.code, 0, r.out);
    assert.equal(await saleTo('Jogger Passenger'), 'business');
    assert.equal(await saleTo('Imperial'), 'all');
    await db.execute("update cars set sale_to = 'all' where name = 'Jogger Passenger'");
    const again = await importCars(csv('h.csv', panto, imperial, jogger.replace('40.000$', '41.000$')));
    assert.equal(again.code, 0, again.out);
    assert.equal(await saleTo('Jogger Passenger'), 'all', 'the update leaves sale_to alone');
  } finally {
    db.close();
  }
});
