import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReportPeriod } from '../web/src/lib/api.ts';
import {
  axisMoney,
  categorySeries,
  costSeries,
  cumulativeSeries,
  limitPeriods,
  pct,
  usedCategories,
} from '../web/src/lib/report.ts';

const period = (key: string, o: Partial<ReportPeriod> = {}): ReportPeriod => ({
  key,
  label: `KW ${key}`,
  start: key,
  end: key,
  running: false,
  revenue: 0,
  cost: 0,
  gross: 0,
  grossPct: 0,
  provision: 0,
  base: 0,
  bonus: 0,
  baseEstimated: false,
  expenses: 0,
  result: 0,
  resultPct: 0,
  cumulative: 0,
  sales: 0,
  bySeller: [],
  expensesByCategory: {
    'Wartung & Reparatur': 0,
    Tuning: 0,
    Transport: 0,
    'Werbung & Events': 0,
    'Goodies & Geschenke': 0,
    'Miete & Gebühren': 0,
    Sonstiges: 0,
  },
  ...o,
});

// the API sends the newest period first
const periods = [
  period('2026-11-23', { provision: 300, base: 200, bonus: 0, expenses: 50, result: -120, cumulative: 80 }),
  period('2026-11-16', { provision: 100, base: 200, bonus: 10, expenses: 20, result: 500, cumulative: 200 }),
  period('2026-11-09', { provision: 0, base: 0, bonus: 0, expenses: 0, result: 0, cumulative: -300 }),
];

test('costSeries runs oldest to newest and keeps a loss negative', () => {
  const s = costSeries(periods);
  assert.deepEqual(
    s.map((x) => x.label),
    ['KW 2026-11-09', 'KW 2026-11-16', 'KW 2026-11-23'],
  );
  assert.deepEqual(s[2], { label: 'KW 2026-11-23', provision: 300, base: 200, bonus: 0, expenses: 50, result: -120 });
  assert.equal(s[1].result, 500);
});

test('cumulativeSeries runs oldest to newest', () => {
  assert.deepEqual(
    cumulativeSeries(periods).map((x) => x.cumulative),
    [-300, 200, 80],
  );
});

test('categorySeries has one key per category, oldest first; usedCategories drops empty ones', () => {
  const withCat = [
    period('b', { expensesByCategory: { ...periods[0].expensesByCategory, Tuning: 70 } }),
    period('a', { expensesByCategory: { ...periods[0].expensesByCategory, Transport: 5 } }),
  ];
  const s = categorySeries(withCat);
  assert.equal(s[0].label, 'KW a');
  assert.equal(s[0].Transport, 5);
  assert.equal(s[1].Tuning, 70);
  assert.deepEqual(usedCategories(withCat), ['Tuning', 'Transport']);
});

test('limitPeriods keeps the newest n, or all', () => {
  assert.equal(limitPeriods(periods, '4').length, 3);
  assert.equal(limitPeriods(periods, 'alle').length, 3);
  assert.deepEqual(
    limitPeriods(
      Array.from({ length: 30 }, (_, i) => period(String(i))),
      '26',
    ).map((p) => p.key)[0],
    '0',
  );
  assert.equal(
    limitPeriods(
      Array.from({ length: 30 }, (_, i) => period(String(i))),
      '12',
    ).length,
    12,
  );
});

test('axisMoney is compact and German', () => {
  assert.equal(axisMoney(0), '0 $');
  assert.equal(axisMoney(850), '850 $');
  assert.equal(axisMoney(12_000), '12 Tsd. $');
  assert.equal(axisMoney(-1_500), '-1,5 Tsd. $');
  assert.equal(axisMoney(1_200_000), '1,2 Mio. $');
});

test('pct formats a fraction with one German decimal', () => {
  assert.equal(pct(0.2), '20,0 %');
  assert.equal(pct(0.1234), '12,3 %');
  assert.equal(pct(-0.05), '-5,0 %');
});
