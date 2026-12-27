import assert from 'node:assert/strict';
import { test } from 'node:test';
// Runs against dist/ because the parser imports the shared CSV helpers of cars-sheet.js.
import { parseAuswertungCsv } from '../dist/import/auswertung-sheet.js';

const SHEET = [
  'BENEFACTOR CARS  |  AUSWERTUNG 2.0',
  'Monat,01.12.2026,01.11.2026',
  'Umsatz,5947699,4980000',
  '− Personal,218000,208000',
  '',
  'Kalenderwoche,KW 52 (2026),KW 51 (2026),KW 46 (2026)',
  'Woche ab,21.12.2026,14.12.2026,09.11.2026',
  'Umsatz,1117100,2173600,1021000',
  '− Einkauf (EK),945000,1747500,857500',
  'Rohertrag,172100,426100,163500',
  '− Provision (25 %),43000,106500,40800',
  '− Personal,52000,52000,52000',
  '− Miete,11968,11968,12367',
  '− Spesen gesamt,8500,48302,0',
  'Betriebsergebnis,56632,207330,58333',
  'Verkäufe,14,29,11',
  'Verkäufe je Mitarbeiter,"Brian: 6\nJerome: 4","Brian: 13","Jerome: 8"',
].join('\n');

test('reads the weekly block by its labels, not the monthly one', () => {
  const { weeks, problems } = parseAuswertungCsv(SHEET);
  assert.deepEqual(problems, []);
  assert.deepEqual(weeks, [
    {
      weekStart: '2026-12-21',
      revenue: 1_117_100,
      cost: 945_000,
      provision: 43_000,
      personal: 52_000,
      rent: 11_968,
      expenses: 8_500,
      result: 56_632,
    },
    {
      weekStart: '2026-12-14',
      revenue: 2_173_600,
      cost: 1_747_500,
      provision: 106_500,
      personal: 52_000,
      rent: 11_968,
      expenses: 48_302,
      result: 207_330,
    },
    {
      weekStart: '2026-11-09',
      revenue: 1_021_000,
      cost: 857_500,
      provision: 40_800,
      personal: 52_000,
      rent: 12_367,
      expenses: 0,
      result: 58_333,
    },
  ]);
});

test('a negative result is read; a missing row is refused', () => {
  const neg = SHEET.replace('Betriebsergebnis,56632,207330,58333', 'Betriebsergebnis,-6713,207330,58333');
  assert.equal(parseAuswertungCsv(neg).weeks[0].result, -6713);
  assert.throws(() => parseAuswertungCsv('Woche ab,21.12.2026\nUmsatz,1'), /Auswertung/);
  assert.throws(() => parseAuswertungCsv('a,b'), /Woche ab/);
});
