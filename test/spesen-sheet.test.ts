import assert from 'node:assert/strict';
import { test } from 'node:test';
// Runs against dist/ because the parser imports the shared CSV helpers of cars-sheet.js.
import { parseSpesenCsv } from '../dist/import/spesen-sheet.js';

const TOP = [
  'BENEFACTOR CARS  |  SPESEN  •  LAUFENDE AUSGABEN',
  'Diese Woche,,Dieser Monat,Noch zu erstatten',
  '8500,,132382,0',
  '',
  'Datum,KW,Monat,Kategorie,Beschreibung,Betrag,Bezahlt von,IBAN,Erstattet,Bemerkung',
];

test('reads the Erstattet row of a member, the Übertrag row and skips rows without Datum', () => {
  const { rows, problems } = parseSpesenCsv(
    [
      ...TOP,
      '03.12.2026,KW 49 (2026),Dezember 2026,Sonstiges,Übertrag KW 49 aus Management,37488,Firmenkasse,,FALSE,Datum ist ein Platzhalter in der Woche',
      '10.12.2026,KW 50 (2026),Dezember 2026,Tuning,1x Aussteler ,2150,Brian,795-003,TRUE',
      ',,,Tuning,ohne Datum,500,Firmenkasse,,FALSE',
      ',,,,,,,,',
      '14.12.2026,KW 51 (2026),Dezember 2026,Wartung & Reparatur,Dubsta,400,,,FALSE',
    ].join('\n'),
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(rows, [
    {
      line: 6,
      day: '2026-12-03',
      category: 'Sonstiges',
      description: 'Übertrag KW 49 aus Management',
      amount: 37_488,
      paidBy: null,
      reimbursed: false,
      note: 'Datum ist ein Platzhalter in der Woche',
    },
    {
      line: 7,
      day: '2026-12-10',
      category: 'Tuning',
      description: '1x Aussteler',
      amount: 2_150,
      paidBy: 'Brian',
      reimbursed: true,
      note: '',
    },
    {
      line: 10,
      day: '2026-12-14',
      category: 'Wartung & Reparatur',
      description: 'Dubsta',
      amount: 400,
      paidBy: null,
      reimbursed: false,
      note: '',
    },
  ]);
});

test('unknown category becomes Sonstiges with a problem; bad amount or date skip the row', () => {
  const { rows, problems } = parseSpesenCsv(
    [
      ...TOP,
      '10.12.2026,,,Büro,Stifte,30,Firmenkasse,,FALSE',
      '10.12.2026,,,Tuning,Kein Betrag,,Firmenkasse,,FALSE',
      'gestern,,,Tuning,Kein Datum,10,Firmenkasse,,FALSE',
    ].join('\n'),
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].category, 'Sonstiges');
  assert.equal(problems.length, 3);
  assert.deepEqual(
    problems.map((p) => p.line),
    [6, 7, 8],
  );
  assert.equal(problems[0].kept, true);
});

test('a file without the header row is refused', () => {
  assert.throws(() => parseSpesenCsv('a,b\n1,2'), /Spesen/);
});
