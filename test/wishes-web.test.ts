import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Wish, WishCar, WishContact, WishList } from '../web/src/lib/api.ts';
import {
  addDays,
  carDueText,
  carPatches,
  carStatusText,
  contactText,
  dueCount,
  lastContact,
  OUTCOME_LABEL,
  wishMatches,
} from '../web/src/lib/wishes.ts';

const car = (over: Partial<WishCar> = {}): WishCar => ({
  id: 1,
  name: 'Adder',
  category: 'core',
  available: false,
  status: 'open',
  budget: null,
  callbackOn: null,
  cancelReason: '',
  smsSentAt: null,
  due: null,
  ...over,
});
const contact = (over: Partial<WishContact> = {}): WishContact => ({
  id: 1,
  carId: 1,
  carName: 'Adder',
  userName: 'Brian',
  at: '2026-12-24T10:00:00.000Z',
  channel: 'phone',
  outcome: 'waiting',
  ...over,
});
const wish = (cars: WishCar[], contacts: WishContact[] = []): Wish => ({
  id: 1,
  customerId: 1,
  customerName: 'Anna',
  phone: '',
  sellerId: 1,
  sellerName: 'Brian',
  cars,
  contacts,
  note: '',
  createdAt: '2026-12-20T10:00:00.000Z',
  open: true,
  due: cars.some((c) => c.due !== null),
});

test('contactText names who, how and the Berlin day', () => {
  assert.equal(
    contactText({ userName: 'Brian', channel: 'sms', at: '2026-12-24T10:00:00.000Z' }),
    'Brian · SMS · 24.12.',
  );
  assert.equal(
    contactText({ userName: 'Brian', channel: 'phone', at: '2026-12-24T10:00:00.000Z' }),
    'Brian · Telefon · 24.12.',
  );
  // 23:30 UTC is already the next day in Berlin.
  assert.equal(
    contactText({ userName: 'Brian', channel: 'phone', at: '2026-12-24T23:30:00.000Z' }),
    'Brian · Telefon · 25.12.',
  );
});

test('carStatusText shows the cancel reason of the SMS rule', () => {
  assert.equal(carStatusText(car({ status: 'cancelled', cancelReason: 'Keine Antwort' })), 'Abgesagt – keine Antwort');
  assert.equal(carStatusText(car({ status: 'cancelled', cancelReason: '' })), 'Abgesagt');
  assert.equal(carStatusText(car({ status: 'contacted' })), 'Kontaktiert');
});

test('OUTCOME_LABEL has a German label for every outcome', () => {
  assert.equal(OUTCOME_LABEL.no_answer, 'Nicht erreicht');
  assert.equal(OUTCOME_LABEL.sms_answered, 'SMS beantwortet');
});

test('dueCount counts the due cars of all entries', () => {
  const list: WishList = {
    entries: [
      wish([car({ id: 1, due: 'callback' }), car({ id: 2 })]),
      wish([car({ id: 3, due: 'available', available: true })]),
      wish([]),
    ],
    mostWanted: [],
  };
  assert.equal(dueCount(list), 2);
});

test('lastContact returns the newest contact for that car only', () => {
  const w = wish(
    [car({ id: 1 }), car({ id: 2 })],
    [
      contact({ id: 3, carId: 2, at: '2026-12-25T09:00:00.000Z' }),
      contact({ id: 2, carId: 1, at: '2026-12-24T12:00:00.000Z', channel: 'sms' }),
      contact({ id: 1, carId: 1, at: '2026-12-23T12:00:00.000Z' }),
    ],
  );
  assert.equal(lastContact(w, 1)?.id, 2);
  assert.equal(lastContact(w, 2)?.id, 3);
  assert.equal(lastContact(w, 9), null);
});

test('carDueText says why a car is due', () => {
  assert.equal(carDueText(car({ due: 'callback' })), 'Rückruf fällig');
  assert.equal(carDueText(car({ name: 'Zentorno', due: 'available' })), 'Zentorno ist da');
  assert.equal(carDueText(car()), '');
});

test('addDays counts calendar days across the year', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
});

test('carPatches sends only the changed fields of saved cars that stay', () => {
  const before = [
    car({ id: 1, status: 'contacted', callbackOn: '2026-12-28' }),
    car({ id: 2, category: 'exchange', budget: 100 }),
    car({ id: 3 }),
  ];
  const edits = new Map([
    [1, { status: 'open' as const, callbackOn: '', budget: null }],
    [2, { status: 'open' as const, callbackOn: '2027-01-02', budget: 200 }],
    [3, { status: 'cancelled' as const, callbackOn: '', budget: null }],
    [4, { status: 'sold' as const, callbackOn: '', budget: null }],
  ]);
  // Car 3 is no longer chosen, car 4 is new: neither gets a PATCH.
  assert.deepEqual(carPatches(before, [1, 2, 4], edits, true), [
    { carId: 1, changes: { status: 'open', callbackOn: null } },
    { carId: 2, changes: { callbackOn: '2027-01-02', budget: 200 } },
  ]);
  // A changed list carries the budgets itself.
  assert.deepEqual(carPatches(before, [2], edits, false), [{ carId: 2, changes: { callbackOn: '2027-01-02' } }]);
  // Nothing changed: nothing sent.
  const same = new Map(
    before.map((c) => [c.id, { status: c.status, callbackOn: c.callbackOn ?? '', budget: c.budget }]),
  );
  assert.deepEqual(carPatches(before, [1, 2, 3], same, true), []);
});

test('wishMatches finds the client, the phone by digits and the wished cars', () => {
  const w = {
    ...wish([car({ name: 'Pegassi Zentorno' }), car({ id: 2, name: 'Übermacht Zion' })]),
    customerName: 'Jörg Weber',
    phone: '015-433-6060',
  };
  assert.equal(wishMatches(w, ''), true);
  assert.equal(wishMatches(w, '   '), true);
  assert.equal(wishMatches(w, 'weber'), true);
  assert.equal(wishMatches(w, 'JÖRG'), true);
  assert.equal(wishMatches(w, '0154'), true, 'digits only');
  assert.equal(wishMatches(w, '015-433'), true);
  assert.equal(wishMatches(w, '433 60'), true);
  assert.equal(wishMatches(w, 'zentorno'), true);
  assert.equal(wishMatches(w, 'übermacht'), true);
  assert.equal(wishMatches(w, 'adder'), false);
  assert.equal(wishMatches(w, '99'), false, 'too few digits for a phone match');
  assert.equal(wishMatches(w, '0155'), false);
});
