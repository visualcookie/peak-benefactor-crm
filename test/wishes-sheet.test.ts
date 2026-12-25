import assert from 'node:assert/strict';
import { test } from 'node:test';
// Runs against dist/ because the parser imports the shared CSV helpers of cars-sheet.js.
import { parseWishesCsv } from '../dist/import/wishes-sheet.js';

const HEADER =
  'Aktion,Datum,Kunde,Telefon,Wunschauto 1,Wunschauto 2,Wunschauto 3,Budget,Verkäufer,Status,Rückruf am,Notiz,Verfügbarkeit,Wartet seit';
const TOP = ['BENEFACTOR CARS  |  RESERVIERUNGEN 2.0,,,,,,,,,,,,,', 'Einträge,47,Offen,30,,,,,,,,,,', HEADER];

test('reads rows below the header, up to three cars', () => {
  const { rows, problems } = parseWishesCsv(
    [
      ...TOP,
      ',01.12.2026,Jake Cromwell,555 1234,10F,Argento,8F Drafter,"180.000$",Dean,Kontaktiert,28.12.2026,will schwarz,Verfügbar,3',
    ].join('\n'),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(rows, [
    {
      line: 4,
      createdAt: '2026-12-01T00:00:00.000Z',
      customer: 'Jake Cromwell',
      phone: '555 1234',
      cars: ['10F', 'Argento', '8F Drafter'],
      budget: 180_000,
      seller: 'Dean',
      status: 'contacted',
      callbackOn: '2026-12-28',
      note: 'will schwarz',
    },
  ]);
});

test('a 9-digit phone gets its leading zero back', () => {
  const { rows } = parseWishesCsv([...TOP, ',,A,193126717,10F,,,,,,,,,', ',,B,017 629 0055,10F,,,,,,,,,'].join('\n'));
  assert.deepEqual(
    rows.map((r) => r.phone),
    ['0193126717', '017 629 0055'],
  );
});

test('maps the status and reports unknown ones', () => {
  const { rows, problems } = parseWishesCsv(
    [
      ...TOP,
      ',,A,,10F,,,,,,,,,',
      ',,B,,10F,,,,,Offen,,,,',
      ',,C,,10F,,,,,Verkauft,,,,',
      ',,D,,10F,,,,,Abgesagt,,,,',
      ',,E,,10F,,,,,Vielleicht,,,,',
      ',xx,F,,10F,,,,,,,,,',
    ].join('\n'),
  );
  assert.deepEqual(
    rows.map((r) => r.status),
    ['open', 'open', 'sold', 'cancelled', 'open', 'open'],
  );
  assert.deepEqual(rows.map((r) => r.createdAt).slice(4), [null, null]);
  assert.deepEqual(
    problems.map((p) => [p.line, p.name]),
    [
      [8, 'E'],
      [9, 'F'],
    ],
  );
});

test('skips rows without a client', () => {
  const { rows, problems } = parseWishesCsv(
    [...TOP, ',,,,10F,,,,,,,,,', ',,  ,,,,,,,,,,,', ',,Max,,10F,,,,,,,,,'].join('\n'),
  );
  assert.deepEqual(
    rows.map((r) => r.customer),
    ['Max'],
  );
  assert.deepEqual(problems, []);
});

test('missing header throws', () => {
  assert.throws(() => parseWishesCsv('Fahrzeug,EK\n10F,1000'), /Kopfzeile mit „Kunde“ und „Wunschauto 1“/);
});
