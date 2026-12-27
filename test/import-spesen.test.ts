// Runs the Spesen import (dist/import/import-spesen.js) on a temporary database filled by importSheet.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { freshDatabase, importSheet, readFolder } from '../dist/import/import-all.js';
import { runSpesen, salesByWeekOf } from '../dist/import/import-spesen.js';
import { files, writeSheet } from './fixtures/sheet.ts';

const dir = mkdtempSync(join(tmpdir(), 'benefactor-import-spesen-'));
const folder = join(dir, 'csv');
mkdirSync(folder);
after(() => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
});

// Brian (Leitung 10000), Gerd (Ceo 20000, leaves 24.12.), Sven (unknown rank → Angestellt 5000), Hank sells in KW 47 only.
writeSheet(folder);
writeFileSync(
  join(folder, 'kundenkartei-gesamt.csv'),
  [
    files['kundenkartei-gesamt.csv'][0],
    'Jane Doe,Panto,XY1,,10.11.2026,Bezahlt,Brian,8000,FALSE,,,OFFEN,1,8000,,,',
    'Klaus Tahler,Dubsta,AB1,,17.11.2026,Ausgeliefert,Hank,60000,FALSE,,,ERFOLGT,1,60000,50000,,',
  ].join('\n'),
);
writeFileSync(
  join(folder, 'spesen.csv'),
  [
    'Datum,KW,Monat,Kategorie,Beschreibung,Betrag,Bezahlt von,IBAN,Erstattet,Bemerkung',
    '03.12.2026,KW 49 (2026),Dezember 2026,Sonstiges,Übertrag KW 49 aus Management,1000,Firmenkasse,,FALSE,Platzhalter',
    '10.12.2026,KW 50 (2026),Dezember 2026,Tuning,1x Aussteller,2150,brian,795-003,TRUE',
    '11.12.2026,KW 50 (2026),Dezember 2026,Tuning,Lack,300,Steve,,FALSE',
    ',,,Tuning,ohne Datum,500,Firmenkasse,,FALSE',
  ].join('\n'),
);
writeFileSync(
  join(folder, 'auswertung.csv'),
  [
    'Kalenderwoche,KW 52 (2026),KW 47 (2026),KW 46 (2026)',
    'Woche ab,21.12.2026,16.11.2026,09.11.2026',
    'Umsatz,0,60000,8000',
    '− Einkauf (EK),0,50000,6000',
    'Rohertrag,0,10000,2000',
    '− Provision (25 %),0,2500,500',
    '− Personal,35000,40000,35000',
    '− Miete,11968,12367,12367',
    '− Spesen gesamt,0,0,0',
    'Betriebsergebnis,-46968,-44867,-45867',
  ].join('\n'),
);

const dbPath = (name: string) => join(dir, name);
const rows = async (db: Awaited<ReturnType<typeof freshDatabase>>, sql: string) =>
  (await db.$client.execute(sql)).rows.map((r) => ({ ...r })) as Record<string, any>[];

async function seeded(name: string) {
  const db = await freshDatabase(dbPath(name));
  const sheet = readFolder(folder);
  await importSheet(db, { ...sheet, spesen: null, auswertung: null }, new Date('2026-12-27T10:00:00Z'));
  const input = {
    spesen: sheet.spesen!.rows,
    staff: sheet.staff.staff,
    auswertung: sheet.auswertung!.weeks,
    salesByWeek: salesByWeekOf(sheet.sales.sales),
  };
  return { db, input };
}

let seeded1: Awaited<ReturnType<typeof seeded>>;
before(async () => {
  seeded1 = await seeded('a.db');
});

test('dry run writes nothing', async () => {
  const { db, input } = seeded1;
  const { lines } = await runSpesen(db, input, { dryRun: true, now: new Date('2026-12-27T10:00:00Z') });
  assert.ok(
    lines.some((l) => l.includes('Spesen: 3')),
    lines.join('\n'),
  );
  assert.equal((await rows(db, 'select count(*) n from expenses'))[0].n, 0);
  assert.equal((await rows(db, 'select count(*) n from payout_lines'))[0].n, 0);
});

test('imports ranks, Spesen, Miete and the historic Grundgehalt; a second run is refused', async () => {
  const { db, input } = seeded1;
  const now = new Date('2026-12-27T10:00:00Z');
  const { lines, mismatches } = await runSpesen(db, input, { now });
  const out = lines.join('\n');

  const [gerd] = await rows(db, `select rank, employed_until from users where name = 'Gerd'`);
  assert.deepEqual(gerd, { rank: 'ceo', employed_until: '2026-12-24' });

  const spesen = await rows(
    db,
    `select e.day, e.category, e.amount, e.status, e.description, u.name payer from expenses e left join users u on u.id = e.paid_by order by e.id`,
  );
  assert.deepEqual(
    spesen.slice(0, 3).map((e) => [e.day, e.amount, e.status, e.payer]),
    [
      ['2026-12-03', 1000, 'company', null],
      ['2026-12-10', 2150, 'reimbursed', 'Brian'],
      ['2026-12-11', 300, 'open', 'Ehemalige'],
    ],
  );
  assert.match(String(spesen[2].description), /^Steve: Lack/);
  const miete = spesen.filter((e) => e.category === 'Miete & Gebühren');
  assert.equal(miete.length, 2, 'KW 46 and KW 47 of the sheet; KW 52 gets none');
  assert.deepEqual(miete.map((e) => e.day).sort(), ['2026-11-09', '2026-11-16']);

  const payouts = await rows(
    db,
    `select * from payouts where week_start >= '2026-11-09' and pool = 0 and id > 1 order by week_start`,
  );
  assert.equal(payouts.length, 7);
  assert.equal(payouts[0].created_at, '2026-11-15T19:00:00.000Z', 'Sunday 20:00 Berlin');
  const base = (week: string) =>
    rows(db, `select sum(amount) total, count(*) n from payout_lines where kind = 'base' and week_start = '${week}'`);
  assert.equal((await base('2026-11-09'))[0].total, 35_000, 'KW 46 equals the sheet Personal');
  assert.equal((await base('2026-11-16'))[0].total, 40_000, 'KW 47: Hank sold, Angestellt rate');
  const [hank] = await rows(
    db,
    `select l.name, u.name account from payout_lines l join users u on u.id = l.user_id where l.name = 'Hank'`,
  );
  assert.deepEqual(hank, { name: 'Hank', account: 'Ehemalige' });
  const [kw52] = await rows(db, `select count(*) n from payout_lines where week_start = '2026-12-21'`);
  assert.equal(kw52.n, 3);

  assert.match(out, /KW 46 \(2026\): stimmt überein/);
  assert.match(out, /KW 52 \(2026\):.*erwartet/);
  assert.equal(mismatches, 0, out);

  await assert.rejects(runSpesen(db, input, { now }), /nur einmal/);
  assert.equal((await rows(db, 'select count(*) n from expenses'))[0].n, spesen.length);
});

test('a database with expenses already refuses before writing anything', async () => {
  const { db, input } = await seeded('b.db');
  await db.$client.execute(
    `insert into expenses (day, category, description, amount, status, created_by, created_at) values ('2026-12-01','Sonstiges','x',1,'company',1,'2026-12-01T00:00:00Z')`,
  );
  await assert.rejects(runSpesen(db, input), /nur einmal/);
  assert.equal((await rows(db, 'select count(*) n from payout_lines'))[0].n, 0);
});
