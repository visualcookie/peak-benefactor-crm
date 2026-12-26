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

test('a van on hold (Zurückgestellt) has no delivery date yet and its own label', async () => {
  const { STATUS, STEP } = await import('../web/src/lib/format.ts');
  const sale = { createdAt: '2026-12-22T11:00:00.000Z', catalogOrder: true, status: 'onHold' as const };
  assert.equal(deliveryDue(sale), null);
  assert.equal(STATUS.onHold, 'Zurückgestellt');
  assert.equal(STEP.onHold, 'Zurückgestellt');
});

test('a van is no catalogue order: no delivery date', () => {
  const van = { createdAt: '2026-12-01T11:00:00.000Z', catalogOrder: false, status: 'paid' as const };
  assert.equal(deliveryDue(van), null);
  assert.equal(deliveryDue({ ...van, status: 'ordered' }), null);
});

test('open sales of a customer: reservations and vans on hold apart', async () => {
  const { openSalesText } = await import('../web/src/lib/format.ts');
  assert.equal(openSalesText({ reserved: 0, onHold: 0 }), '');
  assert.equal(openSalesText({ reserved: 1, onHold: 0 }), '1 offene Reservierung');
  assert.equal(openSalesText({ reserved: 0, onHold: 1 }), '1 zurückgestellt');
  assert.equal(openSalesText({ reserved: 2, onHold: 1 }), '2 offene Reservierungen · 1 zurückgestellt');
});
