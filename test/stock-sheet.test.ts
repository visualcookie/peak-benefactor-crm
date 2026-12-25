import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseStockCsv, parseWeekCsv } from '../dist/import/stock-sheet.js';

test('stock: tuning and empty EK', () => {
  const { units, problems } = parseStockCsv(
    [
      'Bild,Fahrzeugname,Hersteller,EK / Ausstellerpreis,Tuning,,',
      ',9F,Obey,95000,Optik,,',
      ',Dubsta,Benefactor,57500,,,',
      ',Zentorno,Pegassi,,Stufe4,,',
      ',Ruiner,Imponte,"30.000$",Stufe 2,,',
      ',,,,,,',
    ].join('\n'),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(units, [
    { line: 2, name: '9F', costPrice: 95_000, tuning: 'stock' },
    { line: 3, name: 'Dubsta', costPrice: 57_500, tuning: 'stock' },
    { line: 4, name: 'Zentorno', costPrice: null, tuning: 'stage4' },
    { line: 5, name: 'Ruiner', costPrice: 30_000, tuning: 'stage2' },
  ]);
});

const WEEK = [
  ' ,,,,,,,,,,,,',
  '"🟢 Showroom: Fahrzeug steht",,,,,,,,,,,,',
  'Wochensortiment,,,,,,,,,,Wochensortiment,T,',
  'Fahrzeugname,Hersteller,Klasse,Sitze,Kofferraum,VK Preis,VK Gewerbe,Infos,Wochen-Kontingent,Noch bestellbar,Fahrzeugname,H,',
  'Baller (Old),Gallivanter,SUV,4,60,34000,—,Aussteller vor Ort,5,4,Baller (Old),Baller (Old),',
  'Cognoscenti,Enus,Limousine,4,—,25000,—,Nur Bestellung,5,5,Cognoscenti,x,',
  'Lagerfahrzeuge,,,,,,,,,,Lagerfahrzeuge,,',
  'Fahrzeugname,Hersteller,Klasse,Sitze,Kofferraum,VK Preis,VK Gewerbe,Infos,Wochen-Kontingent,Noch bestellbar,Fahrzeugname,H,',
  'Huntley S,Enus,SUV,4,60,30000,—,x,5,4,Huntley S,x,',
].join('\n');

test('week: first block only, quota and left', () => {
  const { week, leftBySheet, problems } = parseWeekCsv(WEEK);
  assert.deepEqual(problems, []);
  assert.deepEqual(week, [
    { line: 5, name: 'Baller (Old)', quota: 5 },
    { line: 6, name: 'Cognoscenti', quota: 5 },
  ]);
  assert.equal(leftBySheet.get('Baller (Old)'), 4);
  assert.equal(leftBySheet.size, 2);
});

test('week: stops at an empty name; a bad quota is a problem', () => {
  const { week, problems } = parseWeekCsv(
    ['Fahrzeugname,Wochen-Kontingent,Noch bestellbar', 'A,3,3', 'B,viele,1', ',,', 'C,5,5'].join('\n'),
  );
  assert.deepEqual(
    week.map((w) => w.name),
    ['A'],
  );
  assert.equal(problems.length, 1);
});

test('week: a missing header is an error', () => {
  assert.throws(() => parseWeekCsv('a,b\n1,2'), /Wochen-Kontingent/);
});
