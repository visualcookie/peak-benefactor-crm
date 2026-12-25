import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reconcile, type ReconcileInput } from '../dist/import/reconcile.js';

const base = (): ReconcileInput => ({
  counts: [
    ['Fahrzeuge', 2],
    ['Verkäufe', 3],
  ],
  sales: { sheet: 3, imported: 3 },
  revenueByMonth: { sheet: { '2026-11': 1_000, '2026-12': 8_000 }, db: { '2026-11': 1_000, '2026-12': 8_000 } },
  revenueBySeller: { sheet: { Brian: 8_000, Hank: 1_000 }, db: { brian: 8_000, Hank: 1_000 } },
  purchases: [{ name: 'Klaus Tahler', sheet: 1, db: 1 }],
  week: [{ name: 'Panto', sheet: 4, app: 4 }],
  units: [{ name: 'Panto', count: 1 }],
  showroomOnlyTicked: [],
  showroomOnlyInStock: [],
  pool: { pool: 500, sellers: 1, openSales: 1 },
  patched: [],
  skipped: [],
  ordersNotInArchive: null,
  details: [],
});

test('equal inputs give no mismatch', () => {
  const { lines, mismatches } = reconcile(base());
  assert.equal(mismatches, 0);
  assert.equal(lines.filter((l) => l.includes('ABWEICHUNG')).length, 0);
  assert.ok(
    lines.some((l) => /Topf.*500 \$/.test(l)),
    lines.join('\n'),
  );
  assert.ok(lines.some((l) => l.includes('Keine Abweichungen')));
});

test('a revenue difference in one month names the month and both sums', () => {
  const input = base();
  input.revenueByMonth.db['2026-11'] = 900;
  const { lines, mismatches } = reconcile(input);
  assert.equal(mismatches, 1);
  const line = lines.find((l) => l.includes('ABWEICHUNG'));
  assert.ok(line, lines.join('\n'));
  assert.match(line, /2026-11/);
  assert.match(line, /1\.000 \$/);
  assert.match(line, /900 \$/);
});

test('a month only in the database is a mismatch too', () => {
  const input = base();
  input.revenueByMonth.db['2026-10'] = 5;
  assert.equal(reconcile(input).mismatches, 1);
});

test('a client count difference names the client', () => {
  const input = base();
  input.purchases = [
    { name: 'Klaus Tahler', sheet: 2, db: 1 },
    { name: 'Derek Ofsmaw', sheet: 1, db: 1 },
  ];
  const { lines, mismatches } = reconcile(input);
  assert.equal(mismatches, 1);
  const hits = lines.filter((l) => l.includes('ABWEICHUNG'));
  assert.equal(hits.length, 1);
  assert.match(hits[0], /Klaus Tahler/);
  assert.ok(!lines.some((l) => l.includes('Derek Ofsmaw')), 'equal clients are not listed');
});

test('sales count, week, units and skipped rows count as mismatches; patched rows are listed', () => {
  const input = base();
  input.sales.imported = 2;
  input.week = [
    { name: 'Panto', sheet: 4, app: 3 },
    { name: 'Dubsta', sheet: null, app: 2 },
  ];
  input.showroomOnlyTicked = ['Dubsta'];
  input.skipped = [{ file: 'lager-kapital.csv', line: 7, name: 'Zentorno', reason: 'nicht im Katalog' }];
  input.patched = [{ line: 4, customer: 'Derek Ofsmaw', reasons: ['Datum fehlte', 'Preis fehlte'] }];
  input.ordersNotInArchive = [{ line: 3, customer: 'Old Man', car: 'Panto' }];
  const { lines, mismatches } = reconcile(input);
  assert.equal(mismatches, 5);
  const text = lines.join('\n');
  assert.match(text, /Zeile 4.*Derek Ofsmaw.*Datum fehlte, Preis fehlte/);
  assert.match(text, /Zeile 3.*Old Man.*Panto/);
  assert.match(text, /Zentorno/);
});
