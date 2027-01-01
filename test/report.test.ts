import assert from 'node:assert/strict';
import { test } from 'node:test';
// Runs against dist/ because report.ts imports rules.js, which type stripping cannot resolve to rules.ts.
import {
  baseWeeksDue,
  buildReport,
  isoWeek,
  monthOfWeek,
  provisionBySale,
  saleCounts,
  saleDay,
} from '../dist/domain/report.js';
import type { ReportInput, ReportSale } from '../src/domain/report.ts';
import { DEFAULT_SALARY } from '../src/domain/rules.ts';

let nextId = 1;
const sale = (over: Partial<ReportSale> = {}): ReportSale => ({
  id: nextId++,
  payoutId: null,
  salePrice: 5000,
  costPrice: 4000,
  status: 'delivered',
  approval: 'none',
  paidAt: null,
  createdAt: '2026-12-22T12:00:00.000Z',
  seller: 'Anna',
  ...over,
});

const input = (over: Partial<ReportInput> = {}): ReportInput => ({
  sales: [],
  payouts: [],
  expenses: [],
  members: [],
  rates: DEFAULT_SALARY,
  from: '2026-11-09',
  freeUnits: [],
  ...over,
});

const base = (weekStart: string, amount: number, userId = 1) => ({ kind: 'base' as const, weekStart, amount, userId });
const period = (r: ReturnType<typeof buildReport>, key: string) => {
  const p = r.periods.find((x) => x.key === key);
  assert.ok(p, `period ${key} missing`);
  return p;
};

test('isoWeek: KW 53 of 2026 and KW 1 of 2027', () => {
  assert.deepEqual(isoWeek('2026-12-28'), { year: 2026, week: 53, label: 'KW 53 (2026)' });
  assert.equal(isoWeek('2027-01-04').label, 'KW 1 (2027)');
  assert.equal(isoWeek('2026-11-09').label, 'KW 46 (2026)');
  assert.equal(isoWeek('2026-12-21').label, 'KW 52 (2026)');
});

test('monthOfWeek: the month of the Thursday', () => {
  assert.equal(monthOfWeek('2026-12-28'), '2026-12');
  assert.equal(monthOfWeek('2026-11-30'), '2026-12');
  assert.equal(monthOfWeek('2027-01-04'), '2027-01');
});

test('saleCounts: only paid or further, approval none or approved', () => {
  for (const status of ['paid', 'ordered', 'port', 'dealer', 'delivered'] as const) {
    assert.equal(saleCounts(sale({ status })), true, status);
  }
  assert.equal(saleCounts(sale({ approval: 'approved' })), true);
  assert.equal(saleCounts(sale({ status: 'reserved' })), false);
  assert.equal(saleCounts(sale({ status: 'onHold' })), false);
  assert.equal(saleCounts(sale({ approval: 'rejected' })), false);
  assert.equal(saleCounts(sale({ approval: 'pending' })), false);
});

test('saleDay: paidAt wins, Berlin time', () => {
  assert.equal(saleDay({ paidAt: '2026-12-22T12:00:00.000Z', createdAt: '2026-12-20T12:00:00.000Z' }), '2026-12-22');
  assert.equal(saleDay({ paidAt: null, createdAt: '2026-12-20T12:00:00.000Z' }), '2026-12-20');
  assert.equal(saleDay({ paidAt: null, createdAt: '2026-12-20T23:30:00.000Z' }), '2026-12-21');
});

test('a reservation paid the next week counts once, in the paid week', () => {
  const r = buildReport(
    input({ sales: [sale({ createdAt: '2026-12-20T12:00:00.000Z', paidAt: '2026-12-22T12:00:00.000Z' })] }),
    'week',
    '2026-12-23',
  );
  assert.equal(period(r, '2026-12-21').sales, 1);
  assert.equal(period(r, '2026-12-14').sales, 0);
  assert.equal(
    r.periods.reduce((n, p) => n + p.sales, 0),
    1,
  );
  assert.equal(period(r, '2026-12-21').revenue, 5000);
  assert.equal(period(r, '2026-12-21').cost, 4000);
  assert.equal(period(r, '2026-12-21').gross, 1000);
  assert.equal(period(r, '2026-12-21').grossPct, 0.2);
});

test('reserved, onHold, rejected, pending and unpaid sales are not in the revenue', () => {
  const r = buildReport(
    input({
      sales: [
        sale({ status: 'reserved' }),
        sale({ status: 'onHold' }),
        sale({ approval: 'rejected' }),
        sale({ approval: 'pending' }),
        sale({ status: 'reserved', approval: 'approved', createdAt: '2026-12-01T12:00:00.000Z' }),
      ],
    }),
    'week',
    '2026-12-23',
  );
  assert.equal(
    r.periods.reduce((n, p) => n + p.revenue, 0),
    0,
  );
});

test('provision: a payout with provision lines is split by Rohertrag, others get 25 %', () => {
  const a = sale({ id: 101, payoutId: 1, salePrice: 5000, costPrice: 4000 }); // 1000
  const b = sale({ id: 102, payoutId: 1, salePrice: 6000, costPrice: 4000 }); // 2000
  const altdaten = sale({ id: 103, payoutId: 2, salePrice: 5400, costPrice: 4000 }); // 1400
  const open = sale({ id: 104, payoutId: null, salePrice: 5200, costPrice: 4000 }); // 1200
  const payouts = [
    {
      id: 1,
      weekStart: '2026-12-21',
      lines: [
        { kind: 'provision' as const, weekStart: '2026-12-21', amount: 500, userId: 1 },
        { kind: 'provision' as const, weekStart: '2026-12-21', amount: 400, userId: 2 },
        base('2026-12-21', 5000),
      ],
    },
    { id: 2, weekStart: '2026-11-09', lines: [base('2026-11-09', 0)] },
  ];
  const map = provisionBySale([a, b, altdaten, open], payouts);
  assert.equal(map.get(101), 300);
  assert.equal(map.get(102), 600);
  assert.equal(map.get(103), 350);
  assert.equal(map.get(104), 300);
});

test('provision: an open sale costs the rate of its own KW', () => {
  const rates = [{ weekStart: '2026-12-21', rate: 300 }];
  const before = sale({ id: 111, createdAt: '2026-12-15T12:00:00.000Z' }); // KW 51: 25 % of 1000
  const after = sale({ id: 112, createdAt: '2026-12-22T12:00:00.000Z' }); // KW 52: 30 % of 1000
  const map = provisionBySale([before, after], [], rates);
  assert.equal(map.get(111), 250);
  assert.equal(map.get(112), 300);
  const r = buildReport(input({ sales: [after, sale()], provisionRates: rates }), 'week', '2026-12-23');
  assert.equal(period(r, '2026-12-21').provision, 600);
});

test('provision split sums exactly (largest remainder)', () => {
  const sales = [101, 102, 103].map((id) => sale({ id, payoutId: 1, salePrice: 4100, costPrice: 4000 }));
  const payouts = [
    {
      id: 1,
      weekStart: '2026-12-21',
      lines: [{ kind: 'provision' as const, weekStart: '2026-12-21', amount: 100, userId: 1 }],
    },
  ];
  const map = provisionBySale(sales, payouts);
  const parts = [101, 102, 103].map((id) => map.get(id));
  assert.deepEqual(parts.slice().sort(), [33, 33, 34]);
  assert.equal(
    parts.reduce((s, n) => s! + n!, 0),
    100,
  );
});

test('provision of a period is rounded down to 100', () => {
  // 25 % of 1000 + 1000 + 1000 + 1000 + 1000 = 1250 -> 1200
  const sales = Array.from({ length: 5 }, () => sale());
  const r = buildReport(input({ sales }), 'week', '2026-12-23');
  assert.equal(period(r, '2026-12-21').provision, 1200);
  assert.equal(period(r, '2026-12-21').result, 5000 - 1200);
});

test('a period with only a loss-making sale shows provision 0, not negative', () => {
  const r = buildReport(input({ sales: [sale({ salePrice: 3000, costPrice: 4000 })] }), 'week', '2026-12-23');
  assert.equal(period(r, '2026-12-21').provision, 0);
  assert.equal(period(r, '2026-12-21').result, -1000);
});

test('provision of a settled sale counts in the sale week, not the payout week', () => {
  const s = sale({ id: 201, payoutId: 7, createdAt: '2026-12-08T12:00:00.000Z', salePrice: 5000, costPrice: 4000 });
  const payouts = [
    {
      id: 7,
      weekStart: '2026-12-14',
      lines: [{ kind: 'provision' as const, weekStart: '2026-12-14', amount: 900, userId: 1 }],
    },
  ];
  const r = buildReport(input({ sales: [s], payouts }), 'week', '2026-12-23');
  assert.equal(period(r, '2026-12-07').provision, 900);
  assert.equal(period(r, '2026-12-14').provision, 0);
});

test('Altdaten payout (pool 0, no provision lines) counts at 25 %, not 0', () => {
  const s = sale({ payoutId: 5, salePrice: 8000, costPrice: 4000, createdAt: '2026-11-10T12:00:00.000Z' });
  const payouts = [{ id: 5, weekStart: '2026-11-09', lines: [base('2026-11-09', 0)] }];
  const r = buildReport(input({ sales: [s], payouts }), 'week', '2026-12-23');
  assert.equal(period(r, '2026-11-09').provision, 1000);
});

test('one payout over two KW: each KW gets its own Grundgehalt', () => {
  const payouts = [
    {
      id: 1,
      weekStart: '2026-12-28',
      lines: [base('2026-12-21', 5000), base('2026-12-28', 5000, 1), base('2026-12-21', 2500, 2)],
    },
  ];
  const r = buildReport(input({ payouts }), 'week', '2026-12-30');
  assert.equal(period(r, '2026-12-21').base, 7500);
  assert.equal(period(r, '2026-12-28').base, 5000);
  assert.equal(period(r, '2026-12-21').baseEstimated, false);
  assert.equal(period(r, '2026-12-28').baseEstimated, false);
});

test('bonus counts in the KW of the payout', () => {
  const payouts = [
    {
      id: 1,
      weekStart: '2026-12-14',
      lines: [{ kind: 'bonus' as const, weekStart: '2026-12-07', amount: 2000, userId: 1 }],
    },
  ];
  const r = buildReport(input({ payouts }), 'week', '2026-12-23');
  assert.equal(period(r, '2026-12-14').bonus, 2000);
  assert.equal(period(r, '2026-12-07').bonus, 0);
});

test('running KW without base lines gets an estimate from the rates', () => {
  const members = [
    { rank: 'leitung' as const, employedFrom: null, employedUntil: null, deleted: false },
    { rank: 'angestellt' as const, employedFrom: '2026-12-20', employedUntil: null, deleted: false },
    { rank: 'angestellt' as const, employedFrom: '2026-12-28', employedUntil: null, deleted: false }, // starts later
    { rank: 'praktikant' as const, employedFrom: null, employedUntil: '2026-12-20', deleted: true }, // left before
  ];
  const r = buildReport(
    input({ members, payouts: [{ id: 1, weekStart: '2026-12-14', lines: [base('2026-12-14', 100)] }] }),
    'week',
    '2026-12-23',
  );
  const p = period(r, '2026-12-21');
  assert.equal(p.running, true);
  assert.equal(p.baseEstimated, true);
  assert.equal(p.base, 10000 + 5000);
  assert.equal(period(r, '2026-12-14').running, false);
  assert.equal(period(r, '2026-12-14').baseEstimated, false);
  assert.equal(period(r, '2026-12-14').base, 100);
});

test('rejected expense is excluded, the others count by day', () => {
  const expenses = [
    { day: '2026-12-22', category: 'Tuning' as const, amount: 700, status: 'open' as const },
    { day: '2026-12-22', category: 'Transport' as const, amount: 300, status: 'rejected' as const },
    { day: '2026-12-23', category: 'Tuning' as const, amount: 100, status: 'reimbursed' as const },
    { day: '2026-12-27', category: 'Sonstiges' as const, amount: 50, status: 'company' as const },
    { day: '2026-12-28', category: 'Sonstiges' as const, amount: 5, status: 'company' as const },
  ];
  const r = buildReport(input({ expenses }), 'week', '2026-12-30');
  const p = period(r, '2026-12-21');
  assert.equal(p.expenses, 850);
  assert.equal(p.expensesByCategory.Tuning, 800);
  assert.equal(p.expensesByCategory.Transport, 0);
  assert.equal(p.expensesByCategory.Sonstiges, 50);
  assert.equal(p.result, -850);
  assert.equal(period(r, '2026-12-28').expenses, 5);
});

test('month view: sales and Spesen by calendar month, base and bonus by the Thursday', () => {
  const expenses = [
    { day: '2026-12-31', category: 'Tuning' as const, amount: 400, status: 'open' as const },
    { day: '2027-01-01', category: 'Tuning' as const, amount: 10, status: 'open' as const },
  ];
  const payouts = [
    {
      id: 1,
      weekStart: '2026-12-28',
      lines: [base('2026-12-28', 5000), { kind: 'bonus' as const, weekStart: '2026-12-28', amount: 1000, userId: 1 }],
    },
    { id: 2, weekStart: '2027-01-04', lines: [base('2027-01-04', 3000)] },
  ];
  const sales = [sale({ createdAt: '2026-12-31T12:00:00.000Z' }), sale({ createdAt: '2027-01-01T12:00:00.000Z' })];
  const r = buildReport(input({ expenses, payouts, sales }), 'month', '2027-01-15');
  const dec = period(r, '2026-12');
  const jan = period(r, '2027-01');
  assert.equal(dec.expenses, 400);
  assert.equal(jan.expenses, 10);
  assert.equal(dec.base, 5000);
  assert.equal(dec.bonus, 1000);
  assert.equal(jan.base, 3000);
  assert.equal(dec.sales, 1);
  assert.equal(jan.sales, 1);
  assert.equal(dec.start, '2026-12-01');
  assert.equal(dec.end, '2026-12-31');
  assert.equal(jan.running, true);
  assert.equal(dec.running, false);
  assert.equal(r.periods[0].key, '2027-01');
  assert.equal(r.periods.at(-1)!.key, '2026-11');
});

test('periods: newest first, from KW 46/2026, cumulative from the oldest', () => {
  const sales = [
    sale({ createdAt: '2026-11-10T12:00:00.000Z', salePrice: 5000, costPrice: 4000 }), // gross 1000, prov 250 -> 200
    sale({ createdAt: '2026-11-17T12:00:00.000Z', salePrice: 9000, costPrice: 4000 }), // gross 5000, prov 1250 -> 1200
  ];
  const expenses = [{ day: '2026-11-18', category: 'Tuning' as const, amount: 300, status: 'open' as const }];
  const r = buildReport(input({ sales, expenses }), 'week', '2026-11-25');
  assert.deepEqual(
    r.periods.map((p) => p.key),
    ['2026-11-23', '2026-11-16', '2026-11-09'],
  );
  assert.equal(r.periods.at(-1)!.label, 'KW 46 (2026)');
  assert.equal(r.periods.at(-1)!.start, '2026-11-09');
  assert.equal(r.periods.at(-1)!.end, '2026-11-15');
  const [w48, w47, w46] = r.periods;
  assert.equal(w46.result, 1000 - 200);
  assert.equal(w47.result, 5000 - 1200 - 300);
  assert.equal(w46.cumulative, 800);
  assert.equal(w47.cumulative, 800 + 3500);
  assert.equal(w48.cumulative, 4300);
  assert.equal(w47.resultPct, 3500 / 9000);
});

test('bySeller counts counted sales per seller name', () => {
  const sales = [
    sale({ seller: 'Anna' }),
    sale({ seller: 'Ben' }),
    sale({ seller: 'Anna' }),
    sale({ seller: 'Ben', status: 'reserved' }),
  ];
  const r = buildReport(input({ sales }), 'week', '2026-12-23');
  assert.deepEqual(period(r, '2026-12-21').bySeller, [
    { name: 'Anna', count: 2 },
    { name: 'Ben', count: 1 },
  ]);
});

test('baseWeeksDue: a member who leaves on Thursday gets that whole week', () => {
  const member = { employedFrom: null, employedUntil: '2026-12-24' };
  const due = baseWeeksDue(member, new Set(['2026-11-09']), '2027-01-10', '2026-12-14');
  assert.deepEqual(due, ['2026-12-14', '2026-12-21']);
  assert.ok(!due.includes('2026-12-28'));
});

test('baseWeeksDue: skips paid weeks, starts at employedFrom, stops at upTo', () => {
  const member = { employedFrom: '2026-11-18', employedUntil: null };
  const paid = new Set(['2026-11-16']);
  assert.deepEqual(baseWeeksDue(member, paid, '2026-12-01'), ['2026-11-23', '2026-11-30']);
  assert.deepEqual(baseWeeksDue({ employedFrom: null, employedUntil: null }, new Set(), '2026-11-20'), [
    '2026-11-09',
    '2026-11-16',
  ]);
  assert.deepEqual(baseWeeksDue({ employedFrom: null, employedUntil: '2026-11-08' }, new Set(), '2026-12-31'), []);
});

test('Kennzahlen over the last 4 full KW', () => {
  // today is in KW 2027-01-04; the last 4 full KW start 12-07, 12-14, 12-21, 12-28.
  const sales = [
    sale({ createdAt: '2026-12-08T12:00:00.000Z', salePrice: 5000, costPrice: 4000 }), // 1000
    sale({ createdAt: '2026-12-15T12:00:00.000Z', salePrice: 6000, costPrice: 4000 }), // 2000
    sale({ createdAt: '2026-12-22T12:00:00.000Z', salePrice: 7000, costPrice: 4000 }), // 3000
    sale({ createdAt: '2026-12-29T12:00:00.000Z', salePrice: 6000, costPrice: 4000 }), // 2000
    sale({ createdAt: '2026-12-06T12:00:00.000Z', salePrice: 90000, costPrice: 4000 }), // before: out
    sale({ createdAt: '2027-01-05T12:00:00.000Z', salePrice: 90000, costPrice: 4000 }), // running week: out
    sale({ createdAt: '2026-12-16T12:00:00.000Z', status: 'reserved', salePrice: 90000 }), // not counted
  ];
  const payouts = [
    { id: 1, weekStart: '2026-12-21', lines: [base('2026-12-21', 3000), base('2026-12-14', 1000)] },
    {
      id: 2,
      weekStart: '2026-12-28',
      lines: [{ kind: 'bonus' as const, weekStart: '2026-12-28', amount: 1000, userId: 1 }],
    },
    { id: 3, weekStart: '2026-11-30', lines: [base('2026-11-30', 99999)] }, // outside the 4 weeks
  ];
  const expenses = [
    { day: '2026-12-15', category: 'Tuning' as const, amount: 3000, status: 'open' as const },
    { day: '2026-12-16', category: 'Tuning' as const, amount: 5000, status: 'rejected' as const },
    { day: '2027-01-05', category: 'Tuning' as const, amount: 7000, status: 'open' as const },
  ];
  const freeUnits = [{ costPrice: 30000 }, { costPrice: 45000 }];
  const { kpis } = buildReport(input({ sales, payouts, expenses, freeUnits }), 'week', '2027-01-06');
  assert.equal(kpis.grossPerCar, 2000);
  assert.equal(kpis.avgSalesPerWeek, 1);
  // (4000 base + 1000 bonus + 3000 Spesen) / 4 = 2000; / (2000 * 0.75) = 1.33 -> 2
  assert.equal(kpis.neededSalesPerWeek, 2);
  assert.equal(kpis.tiedCapital, 75000);
  assert.equal(kpis.unitsInStock, 2);
});

test('Kennzahlen without sales: grossPerCar and needed sales are null', () => {
  const { kpis } = buildReport(input({ freeUnits: [{ costPrice: 100 }] }), 'week', '2027-01-06');
  assert.equal(kpis.grossPerCar, null);
  assert.equal(kpis.neededSalesPerWeek, null);
  assert.equal(kpis.avgSalesPerWeek, 0);
  assert.equal(kpis.tiedCapital, 100);
  assert.equal(kpis.unitsInStock, 1);
});

test('Kennzahlen are the same in the month view', () => {
  const sales = [sale({ createdAt: '2026-12-22T12:00:00.000Z', salePrice: 6000, costPrice: 4000 })];
  const week = buildReport(input({ sales }), 'week', '2027-01-06').kpis;
  const month = buildReport(input({ sales }), 'month', '2027-01-06').kpis;
  assert.deepEqual(month, week);
  assert.equal(week.avgSalesPerWeek, 0.25);
  assert.equal(week.neededSalesPerWeek, 0);
});

test('periods before `from` are dropped, and so are their sales, Spesen and base lines', () => {
  const sales = [
    sale({ createdAt: '2026-12-15T12:00:00.000Z' }), // before from
    sale({ createdAt: '2026-12-23T12:00:00.000Z' }),
  ];
  const expenses = [
    { day: '2026-12-16', category: 'Tuning' as const, amount: 900, status: 'open' as const },
    { day: '2026-12-24', category: 'Tuning' as const, amount: 100, status: 'open' as const },
  ];
  const payouts = [{ id: 1, weekStart: '2026-12-14', lines: [base('2026-12-14', 700), base('2026-12-21', 300)] }];
  const r = buildReport(input({ sales, expenses, payouts, from: '2026-12-21' }), 'week', '2026-12-30');
  assert.deepEqual(
    r.periods.map((p) => p.key),
    ['2026-12-28', '2026-12-21'],
  );
  const w = period(r, '2026-12-21');
  assert.equal(w.sales, 1);
  assert.equal(w.expenses, 100);
  assert.equal(w.base, 300);
  assert.equal(w.cumulative, w.result, 'the cumulative starts at 0 at from');
});

test('a start after today gives no periods and no Kennzahlen', () => {
  const r = buildReport(input({ sales: [sale()], from: '2027-01-04' }), 'week', '2026-12-30');
  assert.deepEqual(r.periods, []);
  assert.equal(buildReport(input({ from: '2027-01-04' }), 'month', '2026-12-30').periods.length, 0);
  assert.equal(r.kpis.grossPerCar, null);
  assert.equal(r.kpis.avgSalesPerWeek, null);
  assert.equal(r.kpis.neededSalesPerWeek, null);
});

test('month view with a start in mid-month counts only the days from `from`', () => {
  const sales = [
    sale({ createdAt: '2026-12-10T12:00:00.000Z', salePrice: 9000 }), // before from
    sale({ createdAt: '2026-12-22T12:00:00.000Z', salePrice: 5000 }),
  ];
  const expenses = [
    { day: '2026-12-14', category: 'Tuning' as const, amount: 800, status: 'open' as const },
    { day: '2026-12-29', category: 'Tuning' as const, amount: 100, status: 'open' as const },
  ];
  const r = buildReport(input({ sales, expenses, from: '2026-12-21' }), 'month', '2027-01-05');
  assert.deepEqual(
    r.periods.map((p) => p.key),
    ['2027-01', '2026-12'],
  );
  const dec = period(r, '2026-12');
  assert.equal(dec.revenue, 5000);
  assert.equal(dec.sales, 1);
  assert.equal(dec.expenses, 100);
});

test('Kennzahlen with only 2 full KW since `from` divide by 2', () => {
  const sales = [
    sale({ createdAt: '2026-12-08T12:00:00.000Z', salePrice: 90000 }), // before from
    sale({ createdAt: '2026-12-22T12:00:00.000Z', salePrice: 6000, costPrice: 4000 }),
    sale({ createdAt: '2026-12-29T12:00:00.000Z', salePrice: 6000, costPrice: 4000 }),
  ];
  const expenses = [{ day: '2026-12-23', category: 'Tuning' as const, amount: 3000, status: 'open' as const }];
  const { kpis } = buildReport(input({ sales, expenses, from: '2026-12-21' }), 'week', '2027-01-06');
  assert.equal(kpis.grossPerCar, 2000);
  assert.equal(kpis.avgSalesPerWeek, 1);
  // 3000 Spesen / 2 = 1500; / (2000 * 0.75) = 1 -> 1
  assert.equal(kpis.neededSalesPerWeek, 1);
});
