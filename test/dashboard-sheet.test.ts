import assert from 'node:assert/strict';
import { test } from 'node:test';
// Runs against dist/ because the parser imports the shared CSV helpers of cars-sheet.js.
import { parseDashboardCsv } from '../dist/import/dashboard-sheet.js';

test('reads names and ranks of rows 2-9, skipping OFFEN, empty names and rows without a rank', () => {
  const { team, problems } = parseDashboardCsv(
    [
      ',IBAN,Rang,Wochen-Verkaufszahl',
      'Jerome,522101,Leitung,4',
      ' brian ,795-003,leitung,6',
      'Steve,676805,Stellv. Leitung,4',
      'Pia,1,,0',
      'OFFEN,,,0',
      ',,,',
      'Zed,1,Chef,0',
      'OFFEN,,,0',
      'Urlaube/Abwesenheiten,,Leitung,x',
    ].join('\n'),
  );
  assert.deepEqual(
    team.map((t) => [t.name, t.rank]),
    [
      ['Jerome', 'leitung'],
      ['brian', 'leitung'],
      ['Steve', 'stellv_leitung'],
    ],
  );
  assert.equal(problems.length, 1);
  assert.equal(problems[0].name, 'Zed');
});
