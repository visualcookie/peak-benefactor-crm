import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addWeeks, deliveryDue, inWeek } from '../web/src/lib/weeks.ts';

test('addWeeks moves by whole weeks, across the year', () => {
  assert.equal(addWeeks('2026-12-21', 1), '2026-12-28');
  assert.equal(addWeeks('2026-12-28', -1), '2026-12-21');
  assert.equal(addWeeks('2026-12-28', 1), '2027-01-04');
});

test('a sale on Sunday 23:30 Berlin belongs to that week, Monday 00:30 to the next', () => {
  assert.equal(inWeek('2026-12-27T22:30:00.000Z', '2026-12-21'), true);
  assert.equal(inWeek('2026-12-27T23:30:00.000Z', '2026-12-21'), false);
  assert.equal(inWeek('2026-12-27T23:30:00.000Z', '2026-12-28'), true);
  assert.equal(inWeek('2026-12-20T22:59:00.000Z', '2026-12-21'), false); // Sunday 23:59 of the week before
});

test('a catalogue order reaches the port 7 days after its Berlin day; the date shows only while paid or ordered', () => {
  const sale = { createdAt: '2026-12-22T11:00:00.000Z', catalogOrder: true, status: 'ordered' as const };
  assert.equal(deliveryDue(sale), '2026-12-29');
  assert.equal(deliveryDue({ ...sale, status: 'paid' }), '2026-12-29');
  for (const status of ['reserved', 'port', 'dealer', 'delivered'] as const) {
    assert.equal(deliveryDue({ ...sale, status }), null, status);
  }
  assert.equal(deliveryDue({ ...sale, catalogOrder: false }), null);
});
