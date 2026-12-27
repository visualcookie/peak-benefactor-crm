import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Expense } from '../web/src/lib/api.ts';
import { expenseTiles, filterExpenses, kwLabel, mayChange } from '../web/src/lib/expenses.ts';

let n = 0;
const e = (o: Partial<Expense>): Expense => ({
  id: ++n,
  day: '2026-12-23',
  category: 'Tuning',
  description: 'x',
  amount: 1000,
  paidBy: { id: 2, name: 'Ben' },
  status: 'open',
  note: '',
  rejectReason: '',
  reimbursedAt: null,
  createdBy: 2,
  mine: false,
  ...o,
});

// Thursday 2026-12-24 (KW 52): week Monday 2026-12-21 to Sunday 2026-12-27, month 2026-12.
const today = new Date('2026-12-24T10:00:00Z');

test('expenseTiles: week and month boundaries, rejected excluded', () => {
  const list = [
    e({ day: '2026-12-21', amount: 100 }), // Monday of the week
    e({ day: '2026-12-27', amount: 200, status: 'company', paidBy: null }), // Sunday of the week
    e({ day: '2026-12-20', amount: 400 }), // previous week, same month
    e({ day: '2026-12-22', amount: 800, status: 'rejected' }), // rejected: no cost
    e({ day: '2026-11-30', amount: 1600 }), // previous month
    e({ day: '2027-01-01', amount: 3200 }), // next month
  ];
  const t = expenseTiles(list, today);
  assert.equal(t.week, 300);
  assert.equal(t.month, 700);
});

test('expenseTiles: week across a month boundary and Berlin time at midnight', () => {
  const list = [e({ day: '2026-11-30', amount: 100 }), e({ day: '2026-12-01', amount: 200 })];
  // Tuesday 2026-12-01 00:30 Berlin is still 2026-11-30 23:30 UTC.
  const t = expenseTiles(list, new Date('2026-11-30T23:30:00Z'));
  assert.equal(t.week, 300);
  assert.equal(t.month, 200);
});

test('expenseTiles: open sums every open entry; categories this month, biggest first', () => {
  const list = [
    e({ day: '2026-11-10', amount: 500, status: 'open' }),
    e({ amount: 100, status: 'open' }),
    e({ amount: 900, status: 'reimbursed' }),
    e({ amount: 50, status: 'rejected' }),
    e({ amount: 300, category: 'Transport', status: 'company', paidBy: null }),
    e({ amount: 200, category: 'Tuning', status: 'open' }),
  ];
  const t = expenseTiles(list, today);
  assert.equal(t.open, 800);
  assert.deepEqual(t.byCategoryThisMonth, [
    { category: 'Tuning', amount: 1200 },
    { category: 'Transport', amount: 300 },
  ]);
});

test('filterExpenses: by week, month, category, person and status', () => {
  const a = e({ day: '2026-12-22', category: 'Tuning', status: 'open', paidBy: { id: 2, name: 'Ben' } });
  const b = e({ day: '2026-12-14', category: 'Transport', status: 'reimbursed', paidBy: { id: 3, name: 'Cem' } });
  const c = e({ day: '2026-11-12', category: 'Tuning', status: 'company', paidBy: null });
  const list = [a, b, c];
  assert.deepEqual(filterExpenses(list, {}), list);
  assert.deepEqual(filterExpenses(list, { kw: '2026-12-21' }), [a]);
  assert.deepEqual(filterExpenses(list, { kw: '2026-12-14' }), [b]);
  assert.deepEqual(filterExpenses(list, { monat: '2026-12' }), [a, b]);
  assert.deepEqual(filterExpenses(list, { kategorie: 'Tuning' }), [a, c]);
  assert.deepEqual(filterExpenses(list, { person: '3' }), [b]);
  assert.deepEqual(filterExpenses(list, { person: 'firma' }), [c]);
  assert.deepEqual(filterExpenses(list, { status: 'open' }), [a]);
  assert.deepEqual(filterExpenses(list, { monat: '2026-12', kategorie: 'Tuning' }), [a]);
});

test('kwLabel: ISO week with the year of its Thursday', () => {
  assert.equal(kwLabel('2026-12-28'), 'KW 53 (2026)');
  assert.equal(kwLabel('2026-11-09'), 'KW 46 (2026)');
  assert.equal(kwLabel('2024-12-30'), 'KW 1 (2025)');
});

test('mayChange: sellers only their own open or rejected entries, management all', () => {
  assert.equal(mayChange(e({ mine: true, status: 'open' }), false), true);
  assert.equal(mayChange(e({ mine: true, status: 'rejected' }), false), true);
  assert.equal(mayChange(e({ mine: true, status: 'reimbursed' }), false), false);
  assert.equal(mayChange(e({ mine: false, status: 'open' }), false), false);
  assert.equal(mayChange(e({ mine: false, status: 'reimbursed' }), true), true);
});
