import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseCsv, parseMoney, parsePercent, readCars } from '../src/import/cars-sheet.ts';

const HEADER =
  'Bild,Fahrzeug,Hersteller,Klasse,Kategorie,Sitze,Kofferraum,Status,EK,Marge %,VK Woche,VK Katalog,VK Gewerbe,Woche,Aussteller,Sonder-VK,Tuning,Kundentyp';
const sheet = (...rows: string[]) =>
  [
    'BENEFACTOR CARS  |  GESAMTSORTIMENT 2.0,,,,,',
    ',Fahrzeuge gesamt,Im Wochensortiment',
    ',89,15',
    '',
    HEADER,
    ...rows,
  ].join('\r\n');

test('money as the sheet shows it', () => {
  assert.equal(parseMoney('130000'), 130_000);
  assert.equal(parseMoney('130.000$'), 130_000);
  assert.equal(parseMoney('130,000 $'), 130_000);
  assert.equal(parseMoney('1.130.000 $'), 1_130_000);
  assert.equal(parseMoney('75000.0'), 75_000);
  assert.equal(parseMoney(''), null);
  assert.ok(Number.isNaN(parseMoney('12.5')));
  assert.ok(Number.isNaN(parseMoney('auf Anfrage')));
});

test('percent as tenths', () => {
  assert.equal(parsePercent('22,5'), 225);
  assert.equal(parsePercent('22.5'), 225);
  assert.equal(parsePercent('20'), 200);
  assert.equal(parsePercent('22,5 %'), 225);
  assert.equal(parsePercent('30%'), 300);
  assert.equal(parsePercent('0'), 0);
  assert.equal(parsePercent(''), null);
  assert.ok(Number.isNaN(parsePercent('22,55')));
  assert.ok(Number.isNaN(parsePercent('-5')));
  assert.ok(Number.isNaN(parsePercent('viel')));
});

test('quoted fields, commas, quotes and line breaks', () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi""","x\ny"\r\n1,2,3,4'), [
    ['a', 'b, c', 'say "hi"', 'x\ny'],
    ['1', '2', '3', '4'],
  ]);
});

test('semicolon CSV from German Excel', () => {
  assert.deepEqual(parseCsv('﻿Fahrzeug;EK;VK Woche\nPanto;6.000 $;8.000 $\n'), [
    ['Fahrzeug', 'EK', 'VK Woche'],
    ['Panto', '6.000 $', '8.000 $'],
  ]);
});

test('reads cars, maps categories and builds the note', () => {
  const { cars, problems } = readCars(
    parseCsv(
      sheet(
        ',811,Pfister,Supersportwagen,Gehoben,2,,Nur auf Anfrage,130.000$,"22,5",160.000$,220.000$,,FALSE,FALSE,,,',
        ',Baller (Old),Gallivanter,SUV,Kernmodell,4,60 kg,Woche + Aussteller,25.000$,36,34.000$,50.000$,,TRUE,TRUE,,Optik,',
        ',Jogger Passenger,Benefactor,Commercial,Sondermodell,10,60 kg,Aussteller vor Ort,40.000$,20,48.000$,,48.000$,FALSE,TRUE,,Optik,Nur Gewerbe',
        ',LM87,Benefactor,Supersportwagen,Topmodell,1,,Nur auf Anfrage,185.000$,20,222.000$,310.000$,,FALSE,FALSE,,,',
        ',10F,Obey,Sportwagen,Börse,2,,Nur auf Anfrage,195.000$,10,215.000$,,,FALSE,FALSE,,,',
        ',,,,,,,,,,,,,FALSE,FALSE,,,',
      ),
    ),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(
    cars.map((c) => [c.name, c.category]),
    [
      ['811', 'upscale'],
      ['Baller (Old)', 'core'],
      ['Jogger Passenger', 'special'],
      ['LM87', 'top'],
      ['10F', 'exchange'],
    ],
  );
  assert.deepEqual(cars[0], {
    line: 6,
    name: '811',
    maker: 'Pfister',
    klass: 'Supersportwagen',
    category: 'upscale',
    costPrice: 130_000,
    margin: 225,
    sheetWeekPrice: 160_000,
    businessPrice: null,
    saleTo: 'all',
    note: '2 Sitze',
    inWeek: false,
    inShowroom: false,
    unitCount: 0,
    tuning: 'stock',
  });
  assert.equal(cars[1].note, '4 Sitze · 60 kg Kofferraum');
  assert.equal(cars[1].inWeek && cars[1].inShowroom, true);
  assert.equal(cars[2].businessPrice, 48_000);
  // Kundentyp "Nur Gewerbe" → Verkauf an Nur Gewerbe; "Privat + Gewerbe" or empty → all.
  assert.deepEqual(
    cars.map((c) => c.saleTo),
    ['all', 'all', 'business', 'all', 'all'],
  );
  assert.equal(cars[2].note, '10 Sitze · 60 kg Kofferraum · Nur Gewerbe');
  assert.equal(cars[3].note, '1 Sitz');
  assert.deepEqual(
    cars.map((c) => c.margin),
    [225, 360, 200, 200, 100],
  );
});

test('VK Woche is optional, Marge % is required', () => {
  const noWeek = 'Fahrzeug,Hersteller,Klasse,Kategorie,EK,Marge %\nPanto,Benefactor,Kompaktwagen,Kernmodell,6.000$,30';
  const { cars, problems } = readCars(parseCsv(noWeek));
  assert.deepEqual(problems, []);
  assert.equal(cars[0].margin, 300);
  assert.equal(cars[0].sheetWeekPrice, null);
  const noMargin =
    'Fahrzeug,Hersteller,Klasse,Kategorie,EK,VK Woche\nPanto,Benefactor,Kompaktwagen,Kernmodell,6.000$,8.000$';
  assert.throws(() => readCars(parseCsv(noMargin)), /^Error: Spalten fehlen: Marge %$/);
});

test('unreadable rows are listed, not dropped silently', () => {
  const { cars, problems } = readCars(
    parseCsv(
      sheet(
        ',Panto,Benefactor,Kompaktwagen,Kernmodell,2,50 kg,,6.000$,30,8.000$,10.000$,,FALSE,TRUE,,,',
        ',panto,Benefactor,Kompaktwagen,Kernmodell,2,50 kg,,6.000$,30,8.000$,10.000$,,FALSE,TRUE,,,',
        ',Mystery,Benefactor,SUV,Luxus,4,,,6.000$,30,8.000$,,,FALSE,FALSE,,,',
        ',No Price,Benefactor,SUV,Kernmodell,4,,,,30,8.000$,,,FALSE,FALSE,,,',
        ',Bad Week,Benefactor,SUV,Kernmodell,4,,,6.000$,30,#REF!,,,FALSE,FALSE,,,',
        ',No Maker,,SUV,Kernmodell,4,,,6.000$,30,8.000$,,,FALSE,FALSE,,,',
        ',No Margin,Benefactor,SUV,Kernmodell,4,,,6.000$,,8.000$,,,FALSE,FALSE,,,',
        ',Bad Margin,Benefactor,SUV,Kernmodell,4,,,6.000$,"22,55",8.000$,,,FALSE,FALSE,,,',
      ),
    ),
  );
  assert.deepEqual(
    cars.map((c) => c.name),
    ['Panto'],
  );
  assert.deepEqual(
    problems.map((p) => [p.line, p.name]),
    [
      [7, 'panto'],
      [8, 'Mystery'],
      [9, 'No Price'],
      [10, 'Bad Week'],
      [11, 'No Maker'],
      [12, 'No Margin'],
      [13, 'Bad Margin'],
    ],
  );
  assert.equal(problems[5].reason, 'Marge fehlt.');
  assert.match(problems[6].reason, /Marge „22,55“/);
  assert.match(problems[1].reason, /Kategorie „Luxus“/);
});

test('a file that is not the car list is refused', () => {
  assert.throws(() => readCars(parseCsv('Kunde,Telefon\nMax,555')), /Kopfzeile/);
  assert.throws(
    () => readCars(parseCsv('Fahrzeug,EK\nPanto,6000')),
    /Spalten fehlen: Hersteller, Klasse, Kategorie, Marge %/,
  );
});

test('reads Anzahl and Tuning for week and showroom', () => {
  const head = `${HEADER},Anzahl`;
  const text = [
    head,
    ',A,Obey,Coupe,Kernmodell,2,,,100.000$,10,,,,TRUE,TRUE,,Stufe3,,2',
    ',B,Obey,Coupe,Kernmodell,2,,,100.000$,10,,,,FALSE,TRUE,,Optik,,',
    ',C,Obey,Coupe,Kernmodell,2,,,100.000$,10,,,,FALSE,FALSE,,Stufe 4,,',
  ].join('\n');
  const { cars, problems } = readCars(parseCsv(text));
  assert.deepEqual(problems, []);
  assert.deepEqual(
    cars.map((c) => [c.inWeek, c.inShowroom, c.unitCount, c.tuning]),
    [
      [true, true, 2, 'stage3'],
      [false, true, 1, 'stock'],
      [false, false, 0, 'stage4'],
    ],
  );
});
