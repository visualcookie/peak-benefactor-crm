import assert from 'node:assert/strict';
import { test } from 'node:test';
// Runs against dist/ because the parser imports the shared CSV helpers of cars-sheet.js.
import { parseBoerseCsv } from '../dist/import/boerse-sheet.js';

const HEADER = 'Fahrzeugname,Hersteller,Spawnname,Preis EK,"Händler\nRelease",Händler';

test('reads cars by header name, also when the Release column is empty', () => {
  const { cars, problems } = parseBoerseCsv(
    [HEADER, '10F,Obey,tenf,130000,Kernmodell,Autobörse', 'Banshee GTS,Bravado,banshee3,"180.000 $",,Autobörse'].join(
      '\n',
    ),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(cars, [
    { line: 2, name: '10F', maker: 'Obey', spawnName: 'tenf', costPrice: 130_000 },
    { line: 3, name: 'Banshee GTS', maker: 'Bravado', spawnName: 'banshee3', costPrice: 180_000 },
  ]);
});

test('rows without name or with a bad EK are problems, not cars', () => {
  const { cars, problems } = parseBoerseCsv(
    [
      'Fahrzeugname,Hersteller,Spawnname,Preis EK',
      ',Obey,tenf,1000',
      'A,Obey,a,',
      'B,Obey,b,viel',
      'C,Obey,c,5000',
    ].join('\n'),
  );
  assert.deepEqual(
    cars.map((c) => c.name),
    ['C'],
  );
  assert.deepEqual(
    problems.map((p) => p.line),
    [2, 3, 4],
  );
});

test('duplicate names are a problem', () => {
  const { cars, problems } = parseBoerseCsv(
    ['Fahrzeugname,Hersteller,Spawnname,Preis EK', '10F,Obey,tenf,1000', '10f,Obey,tenf,1000'].join('\n'),
  );
  assert.equal(cars.length, 1);
  assert.equal(problems.length, 1);
  assert.match(problems[0].reason, /doppelt/);
});

test('a file that is not the Börse list is refused', () => {
  assert.throws(() => parseBoerseCsv('Kunde,Telefon\nMax,555'), /Kopfzeile/);
});

test('reads the new tab layout: title, note and summary rows, then "Fahrzeug … EK"', () => {
  const { cars, problems } = parseBoerseCsv(
    [
      'BENEFACTOR CARS  |  AUTOBÖRSE  •  FAHRZEUGE VON DER BÖRSE,,,,,',
      '"🔵 Diese Liste füllt sich automatisch, hier nichts eintragen.",,,,,',
      'Fahrzeuge gesamt,Hersteller,Durchschnitt EK,Günstigster EK,Teuerster EK,',
      '51,21,"92.505$","16.000$","275.000$",',
      'Fahrzeug,Hersteller,EK,Kategorie,Spawnname,Händler',
      '10F,Obey,"130.000$",Kernmodell,tenf,Autobörse',
      'Kamacho,Canis,N/V,,kamacho,Autobörse',
    ].join('\n'),
  );
  assert.deepEqual(cars, [{ line: 6, name: '10F', maker: 'Obey', spawnName: 'tenf', costPrice: 130_000 }]);
  assert.deepEqual(
    problems.map((p) => [p.line, p.name]),
    [[7, 'Kamacho']],
  );
});
