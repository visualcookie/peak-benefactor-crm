import assert from 'node:assert/strict';
import { test } from 'node:test';
import { distribute, entryAmount, groupLines, payoutTotals, splitBase } from '../web/src/lib/payout.ts';
import { recentWeeks } from '../web/src/lib/weeks.ts';

test('distribute keeps hand-set shares and splits the rest equally, rounded down to 100', () => {
  assert.deepEqual(distribute(10_000, [1, 2, 3], { 1: 4_000 }), { 1: 4_000, 2: 3_000, 3: 3_000 });
  assert.deepEqual(distribute(1_000, [1, 2], { 1: 5_000 }), { 1: 5_000, 2: 0 });
  assert.equal(entryAmount({ unit: '%', value: 33 }, 10_000), 3_300);
});

test('splitBase: untouched total gives the rate per due week', () => {
  assert.deepEqual(splitBase(['2026-12-21', '2026-12-28'], 5_000, 10_000), [
    { weekStart: '2026-12-21', amount: 5_000 },
    { weekStart: '2026-12-28', amount: 5_000 },
  ]);
});

test('splitBase: an edited total changes the last due week, the others keep the rate', () => {
  assert.deepEqual(splitBase(['2026-12-21', '2026-12-28'], 5_000, 12_000), [
    { weekStart: '2026-12-21', amount: 5_000 },
    { weekStart: '2026-12-28', amount: 7_000 },
  ]);
});

test('splitBase: a total below the earlier weeks is used up from the front, never negative, sum kept', () => {
  assert.deepEqual(splitBase(['2026-12-14', '2026-12-21', '2026-12-28'], 5_000, 7_000), [
    { weekStart: '2026-12-14', amount: 5_000 },
    { weekStart: '2026-12-21', amount: 2_000 },
    { weekStart: '2026-12-28', amount: 0 },
  ]);
  assert.deepEqual(splitBase(['2026-12-28'], 5_000, 0), [{ weekStart: '2026-12-28', amount: 0 }]);
  assert.deepEqual(splitBase([], 5_000, 5_000), []);
});

test('payoutTotals: base over two weeks, bonus and the equal provision split add up per member', () => {
  const members = [
    { userId: 1, base: 10_000, seller: true },
    { userId: 2, base: 5_000, seller: true },
    { userId: 3, base: 2_500, seller: false },
  ];
  const t = payoutTotals(members, {}, { 3: 1_000 }, 8_000);
  assert.deepEqual(t.perMember[1], { base: 10_000, provision: 4_000, bonus: 0, total: 14_000 });
  assert.deepEqual(t.perMember[2], { base: 5_000, provision: 4_000, bonus: 0, total: 9_000 });
  assert.deepEqual(t.perMember[3], { base: 2_500, provision: 0, bonus: 1_000, total: 3_500 });
  assert.equal(t.total, 26_500);
});

test('payoutTotals: a manual provision stays, the rest is split among the others', () => {
  const members = [
    { userId: 1, base: 0, seller: true },
    { userId: 2, base: 0, seller: true },
  ];
  const t = payoutTotals(members, { 1: { unit: '%', value: 75 } }, {}, 8_000);
  assert.equal(t.perMember[1]?.provision, 6_000);
  assert.equal(t.perMember[2]?.provision, 2_000);
  assert.equal(t.total, 8_000);
});

test('payoutTotals: pool 0 (Topf off) pays no provision', () => {
  const t = payoutTotals([{ userId: 1, base: 5_000, seller: true }], { 1: { unit: '$', value: 900 } }, {}, 0);
  assert.equal(t.perMember[1]?.provision, 0);
  assert.equal(t.total, 5_000);
});

test('recentWeeks lists the current KW and the previous ones, newest first, not before the start', () => {
  assert.deepEqual(recentWeeks('2026-12-28', 3, '2026-11-09'), [
    '2026-12-28',
    '2026-12-21',
    '2026-12-14',
    '2026-12-07',
  ]);
  assert.deepEqual(recentWeeks('2026-11-16', 8, '2026-11-09'), ['2026-11-16', '2026-11-09']);
});

test('groupLines keeps the former members of the one Ehemalige account apart', () => {
  const lines = [
    { userId: 9, name: 'Gerd', amount: 1 },
    { userId: 9, name: 'Alfred', amount: 2 },
    { userId: 9, name: 'Gerd', amount: 3 },
    { userId: 4, name: 'Brian', amount: 4 },
  ];
  const groups = groupLines(lines);
  assert.deepEqual(
    groups.map(([key, g]) => [key, g.map((l) => l.amount)]),
    [
      ['9|Gerd', [1, 3]],
      ['9|Alfred', [2]],
      ['4|Brian', [4]],
    ],
  );
});
