import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activityArea,
  benefactorPanel,
  benefactorVan,
  berlinDay,
  businessOnly,
  CAR_GROUPS,
  carAvailable,
  carGroup,
  catalogPrice,
  checkSale,
  computePool,
  contactEffect,
  DEFAULT_CATALOG_MARKUP,
  DEFAULT_PROVISION_RATE,
  discountedPrice,
  discountPercent,
  exceptionReasonOf,
  floor100,
  formatPhone,
  holdsCar,
  listPrice,
  normalizeIban,
  orderOnly,
  type PoolSale,
  phoneLooksWrong,
  provisionRateFor,
  reservationExpired,
  restockShare,
  SALE_STATUS_LABEL,
  type SaleCheck,
  saleWeek,
  smsExpired,
  unitOnly,
  unitPrice,
  unpaid,
  waitingStatus,
  weekPrice,
  weekStart,
  wishCarDue,
} from '../src/domain/rules.ts';

const sale = (o: Partial<PoolSale>): PoolSale => ({
  sellerId: 1,
  salePrice: 10_000,
  costPrice: 8_000,
  status: 'delivered',
  approval: 'none',
  payoutId: null,
  paidAt: null,
  createdAt: '2026-12-22T12:00:00.000Z',
  ...o,
});

test('provision rate of a KW: the latest change in or before it, else 25 %', () => {
  const rates = [
    { weekStart: '2027-01-11', rate: 300 },
    { weekStart: '2027-01-25', rate: 275 },
  ];
  assert.equal(DEFAULT_PROVISION_RATE, 250);
  assert.equal(provisionRateFor('2027-01-04', rates), 250);
  assert.equal(provisionRateFor('2027-01-11', rates), 300);
  assert.equal(provisionRateFor('2027-01-18', rates), 300);
  assert.equal(provisionRateFor('2027-02-01', rates), 275);
  assert.equal(provisionRateFor('2027-02-01', []), 250);
});

test('the KW of a sale: paid, else created (Berlin time)', () => {
  assert.equal(saleWeek({ paidAt: '2027-01-11T10:00:00.000Z', createdAt: '2027-01-05T10:00:00.000Z' }), '2027-01-11');
  assert.equal(saleWeek({ paidAt: null, createdAt: '2027-01-05T10:00:00.000Z' }), '2027-01-04');
  // 23:30 UTC on Sunday is already Monday in Berlin.
  assert.equal(saleWeek({ paidAt: '2027-01-10T23:30:00.000Z', createdAt: '2027-01-01T10:00:00.000Z' }), '2027-01-11');
});

test('pool: each sale at the rate of its own KW, rounded down once', () => {
  const rates = [{ weekStart: '2027-01-11', rate: 300 }];
  const r = computePool(
    [
      // paid in KW 1 (before the change), delivered later: still 25 % of 2 000
      sale({ paidAt: '2027-01-06T12:00:00.000Z' }),
      // paid in KW 2: 30 % of 2 000
      sale({ sellerId: 2, paidAt: '2027-01-12T12:00:00.000Z' }),
    ],
    rates,
  );
  assert.equal(r.pool, 1_100);
});

test('pool is 25 % of profit, rounded down, split equally', () => {
  const r = computePool([sale({ salePrice: 100_000, costPrice: 57_000 }), sale({ sellerId: 2 })]);
  assert.deepEqual(r, { pool: 11_200, sellerIds: [1, 2], equalShare: 5_600 });
});

test('unapproved and settled sales do not count', () => {
  const r = computePool([sale({ approval: 'pending' }), sale({ approval: 'rejected' }), sale({ payoutId: 1 })]);
  assert.deepEqual(r, { pool: 0, sellerIds: [], equalShare: 0 });
});

test('only a delivered sale counts; paid alone is not enough', () => {
  const statuses = ['reserved', 'onHold', 'paid', 'ordered', 'port', 'dealer', 'delivered'] as const;
  const r = computePool(statuses.map((status, i) => sale({ status, sellerId: i + 1 })));
  assert.deepEqual(r, { pool: floor100(2_000 * 0.25), sellerIds: [7], equalShare: 500 });
});

test('the calendar day is the one in Berlin', () => {
  assert.equal(berlinDay(new Date('2026-12-23T23:30:00Z')), '2026-12-24'); // 00:30 in Berlin
  assert.equal(berlinDay(new Date('2026-06-30T22:30:00Z')), '2026-07-01'); // summer time
  assert.equal(berlinDay(new Date('2026-12-24T12:00:00Z')), '2026-12-24');
});

test('week starts on Monday in Berlin', () => {
  assert.equal(weekStart(new Date('2026-12-24T12:00:00Z')), '2026-12-21');
  assert.equal(weekStart(new Date('2026-12-27T23:30:00Z')), '2026-12-28');
});

const base: SaleCheck = {
  isManagement: false,
  inWeek: false,
  quotaLeft: 0,
  inStock: true,
  sellsShowroomUnit: false,
  businessPrice: false,
  licenceShown: false,
  salePrice: 25_000,
  listPrice: 25_000,
  costPrice: 17_500,
  unitOnly: false,
};

test('Lagerfahrzeug sells outside the weekly catalogue without quota', () => {
  assert.deepEqual(checkSale(base), { ok: true, fromQuota: false, restock: false, approval: 'none', reasons: [] });
});

test('salesman cannot sell an on-request car', () => {
  assert.equal(checkSale({ ...base, inStock: false }).ok, false);
  assert.equal(checkSale({ ...base, inStock: false, isManagement: true }).ok, true);
});

test('a sold-out weekly car is a restock: sellable by salesmen, no approval, not from the quota', () => {
  const r = checkSale({ ...base, inStock: false, inWeek: true, quotaLeft: 0 });
  assert.deepEqual(r, { ok: true, fromQuota: false, restock: true, approval: 'none', reasons: [] });
  // A free showroom unit makes it a Lagerfahrzeug order instead: no restock.
  assert.equal((checkSale({ ...base, inStock: true, inWeek: true, quotaLeft: 0 }) as any).restock, false);
  assert.equal((checkSale({ ...base, inStock: false, inWeek: true, quotaLeft: 2 }) as any).restock, false);
  assert.equal(
    (checkSale({ ...base, inStock: true, inWeek: true, quotaLeft: 0, sellsShowroomUnit: true }) as any).restock,
    false,
  );
});

test('restock share: the category restock price split over the weekly quota, rounded up to 1,000', () => {
  assert.equal(restockShare('core', 5), 2_000); // 10 000 / 5
  assert.equal(restockShare('upscale', 3), 7_000); // 20 000 / 3 = 6 667
  assert.equal(restockShare('top', 1), 40_000);
  assert.equal(restockShare('core', 4), 3_000); // 2 500
  assert.equal(restockShare('core', 0), 10_000); // no quota: the whole restock
  assert.equal(restockShare('none', 5), 0);
});

test('Lagerfahrzeug sells outside the week without restock', () => {
  assert.equal((checkSale(base) as any).restock, false);
});

test('a discount of 10 % needs approval, a showroom unit at list price does not', () => {
  const discount = checkSale({ ...base, salePrice: 22_500 });
  assert.equal(discount.ok && discount.approval, 'pending');
  const unit = checkSale({ ...base, sellsShowroomUnit: true });
  assert.ok(unit.ok && unit.approval === 'none' && unit.reasons.length === 0);
  // A showroom unit at 10 % off still needs approval.
  const unitDiscount = checkSale({ ...base, sellsShowroomUnit: true, salePrice: 22_500 });
  assert.ok(unitDiscount.ok && unitDiscount.approval === 'pending' && unitDiscount.reasons.includes('Rabatt ab 10 %'));
});

test('unit-only categories', () => {
  assert.equal(unitOnly('special'), true);
  assert.equal(unitOnly('exchange'), true);
  assert.equal(unitOnly('core'), false);
  assert.equal(unitOnly('none'), false);
  assert.equal(catalogPrice(100_000, 'special', 625), null);
  assert.equal(catalogPrice(100_000, 'exchange', 625), null);
});

test('a unit-only car is sold from a unit only, never ordered', () => {
  const only = { ...base, unitOnly: true, inStock: false };
  const err = { ok: false, error: 'Nur als Aussteller verfügbar.' };
  assert.deepEqual(checkSale(only), err);
  assert.deepEqual(checkSale({ ...only, isManagement: true }), err);
  const r = checkSale({ ...only, inWeek: true, quotaLeft: 0, sellsShowroomUnit: true });
  assert.ok(r.ok && !r.fromQuota && !r.restock);
});

test('a unit is priced from its own EK and margin, else the car margin', () => {
  assert.equal(unitPrice({ costPrice: 100_000, margin: 150 }, { margin: 0 }), 115_000);
  assert.equal(unitPrice({ costPrice: 100_000, margin: null }, { margin: 200 }), 120_000);
});

test('business price needs the licence', () => {
  assert.equal(checkSale({ ...base, businessPrice: true }).ok, false);
});

test('Nur Gewerbe: the car or a sale mit Panel', () => {
  assert.equal(businessOnly({ saleTo: 'business' }), true);
  assert.equal(businessOnly({ saleTo: 'all' }), false);
  assert.equal(businessOnly({ saleTo: 'all' }, true), true);
  assert.equal(businessOnly({ saleTo: 'all' }, false), false);
  assert.equal(businessOnly({ saleTo: 'business' }, false), true);
});

test('vans are order only: the van flag overrides the category, except Börse', () => {
  assert.equal(orderOnly('special', true), true);
  assert.equal(orderOnly('core', true), true);
  assert.equal(orderOnly('exchange', true), false);
  assert.equal(orderOnly('special', false), false);
  assert.equal(unitOnly('special', true), false, 'a van Sondermodell is ordered');
  assert.equal(unitOnly('exchange', true), true);
  assert.equal(unitOnly('special', false), true);
  assert.equal(carAvailable({ category: 'special', van: true, inWeek: false, freeUnits: 0 }), true);
});

test('a van is ordered without quota, in the week or not, and never as a unit', () => {
  const van = { ...base, orderOnly: true, inStock: false };
  assert.deepEqual(checkSale(van), { ok: true, fromQuota: false, restock: false, approval: 'none', reasons: [] });
  const inWeek = checkSale({ ...van, inWeek: true, quotaLeft: 3 });
  assert.ok(inWeek.ok && !inWeek.fromQuota && !inWeek.restock);
  const usedUp = checkSale({ ...van, inWeek: true, quotaLeft: 0 });
  assert.ok(usedUp.ok && !usedUp.fromQuota && !usedUp.restock);
  assert.deepEqual(checkSale({ ...van, sellsShowroomUnit: true }), {
    ok: false,
    error: 'Vans werden nur bestellt, nicht als Aussteller verkauft.',
  });
  const discount = checkSale({ ...van, salePrice: 22_500 });
  assert.ok(discount.ok && discount.approval === 'pending');
  const panel = checkSale({ ...van, businessOnly: true, exceptionReason: 'Umzug' });
  assert.ok(panel.ok && panel.approval === 'pending');
});

test('Zurückgestellt: a van waits on hold, never expires, holds nothing and is not paid', () => {
  assert.equal(SALE_STATUS_LABEL.onHold, 'Zurückgestellt');
  assert.equal(waitingStatus(true), 'onHold');
  assert.equal(waitingStatus(false), 'reserved');
  assert.equal(unpaid('onHold'), true);
  assert.equal(unpaid('reserved'), true);
  assert.equal(unpaid('paid'), false);
  const past = '2020-01-01T00:00:00.000Z';
  assert.equal(reservationExpired({ status: 'onHold', approval: 'none', reservedUntil: past }), false);
  assert.equal(reservationExpired({ status: 'reserved', approval: 'none', reservedUntil: past }), true);
  assert.equal(holdsCar({ status: 'onHold', approval: 'none', reservedUntil: null }), false);
  assert.equal(computePool([sale({ status: 'onHold' })]).pool, 0);
  assert.equal(computePool([sale({ status: 'onHold' }), sale({ status: 'delivered' })]).pool, 500);
});

test('the Benefactor Läufer can be ordered mit Panel', () => {
  assert.equal(benefactorPanel('Benefactor', 'Läufer'), true);
  assert.equal(benefactorPanel('benefactor', 'Laufer'), true);
  assert.equal(benefactorPanel('Benefactor', 'Jogger Passenger'), false);
  assert.equal(benefactorPanel('Albany', 'Läufer'), false);
});

test('Nur Gewerbe sold privately needs a reason and approval; at the business price it does not', () => {
  const only = { ...base, businessOnly: true };
  const missing = { ok: false, error: 'Bitte den Grund für die Ausnahme angeben.' };
  assert.deepEqual(checkSale(only), missing);
  assert.deepEqual(checkSale({ ...only, exceptionReason: '   ' }), missing);
  assert.deepEqual(checkSale({ ...only, isManagement: true }), missing);

  const r = checkSale({ ...only, exceptionReason: ' Fahrdienst, Familie ' });
  assert.equal(r.ok && r.approval, 'pending');
  assert.deepEqual(r.ok && r.reasons, ['Privatverkauf trotz „Nur Gewerbe“: Fahrdienst, Familie']);
  const m = checkSale({ ...only, exceptionReason: 'Fahrdienst', isManagement: true });
  assert.equal(m.ok && m.approval, 'approved');

  // With a discount too, the exception comes last, so its Grund can be read back (it may contain commas).
  const both = checkSale({ ...only, exceptionReason: 'a, b', salePrice: 22_500 });
  assert.ok(both.ok);
  const stored = both.reasons.join(', ');
  assert.equal(stored, 'Rabatt ab 10 %, Privatverkauf trotz „Nur Gewerbe“: a, b');
  assert.equal(exceptionReasonOf(stored), 'a, b');
  assert.equal(exceptionReasonOf('Rabatt ab 10 %'), null);

  const business = checkSale({ ...only, businessPrice: true, licenceShown: true });
  assert.deepEqual(business, { ok: true, fromQuota: false, restock: false, approval: 'none', reasons: [] });
  // A car sold to anyone ignores a reason sent along.
  assert.deepEqual(checkSale({ ...base, exceptionReason: 'x' }), checkSale(base));
});

test('VK Woche: EK plus margin, rounded up to 1,000', () => {
  assert.equal(weekPrice(130_000, 225), 160_000); // 811
  assert.equal(weekPrice(220_000, 203), 265_000); // Jubilee
  assert.equal(weekPrice(6_000, 300), 8_000); // Panto
  assert.equal(weekPrice(25_000, 0), 25_000);
});

test('VK Katalog: EK plus 62.5 %, rounded up to 10,000, not for Sondermodell or Börse', () => {
  assert.equal(catalogPrice(130_000, 'upscale', DEFAULT_CATALOG_MARKUP), 220_000);
  assert.equal(catalogPrice(6_000, 'core', 625), 10_000);
  assert.equal(catalogPrice(315_000, 'top', 625), 520_000); // Krieger
  assert.equal(catalogPrice(195_000, 'none', 625), null);
});

test('list price per situation', () => {
  const base = {
    inWeek: false,
    restock: 0,
    hasFreeUnit: false,
    sellsShowroomUnit: false,
    weekPrice: 34_000,
    catalogPrice: 50_000,
  };
  assert.equal(listPrice({ ...base, inWeek: true }), 34_000);
  assert.equal(listPrice({ ...base, inWeek: true, restock: 2_000 }), 36_000);
  assert.equal(
    listPrice({ ...base, inWeek: true, restock: 2_000, hasFreeUnit: true, sellsShowroomUnit: true }),
    34_000,
  );
  assert.equal(listPrice({ ...base, hasFreeUnit: true }), 34_000);
  assert.equal(listPrice(base), 50_000);
  assert.equal(listPrice({ ...base, catalogPrice: null }), 34_000);
});

test('a discount in percent gives the sale price, rounded to the dollar', () => {
  assert.equal(discountedPrice(265_000, 5), 251_750);
  assert.equal(discountedPrice(265_000, 0), 265_000);
  assert.equal(discountedPrice(265_000, 12.5), 231_875);
  assert.equal(discountedPrice(99_999, 3.3), 96_699); // 96 699.033
  assert.equal(discountedPrice(265_000, 100), 0);
});

test('the percent shown for a price edited by hand has one decimal; above the base it is 0', () => {
  assert.equal(discountPercent(265_000, 251_750), 5);
  assert.equal(discountPercent(265_000, 250_000), 5.7); // 5.66 %
  assert.equal(discountPercent(265_000, 300_000), 0);
  assert.equal(discountPercent(0, 0), 0);
});

test('10 % off via the percent field needs approval, 9.9 % does not', () => {
  const check = (salePrice: number) =>
    checkSale({
      isManagement: false,
      inWeek: true,
      quotaLeft: 1,
      inStock: false,
      sellsShowroomUnit: false,
      businessPrice: false,
      licenceShown: false,
      salePrice,
      listPrice: 265_000,
      costPrice: 200_000,
      unitOnly: false,
    });
  const ten = check(discountedPrice(265_000, 10));
  const below = check(discountedPrice(265_000, 9.9));
  assert.ok(ten.ok && ten.approval === 'pending');
  assert.ok(below.ok && below.approval === 'none');
});

test('a car is available with a free unit, or as a regular car in the week', () => {
  assert.equal(carAvailable({ category: 'exchange', inWeek: false, freeUnits: 1 }), true);
  assert.equal(carAvailable({ category: 'core', inWeek: true, freeUnits: 0 }), true);
  assert.equal(carAvailable({ category: 'special', inWeek: true, freeUnits: 0 }), false);
  assert.equal(carAvailable({ category: 'core', inWeek: false, freeUnits: 0 }), false);
});

test('a wished car is due when its callback day has come, or when it is available and no later callback is set', () => {
  const today = '2026-12-24';
  const c = (status: any, callbackOn: string | null, available: boolean, smsSentAt: string | null = null) => ({
    status,
    callbackOn,
    smsSentAt,
    available,
  });
  assert.equal(wishCarDue(c('open', null, true), today), 'available');
  assert.equal(wishCarDue(c('open', null, false), today), null);
  assert.equal(wishCarDue(c('contacted', '2026-12-27', true), today), null);
  assert.equal(wishCarDue(c('contacted', '2026-12-24', false), today), 'callback');
  assert.equal(wishCarDue(c('contacted', '2026-12-20', true), today), 'callback');
  assert.equal(wishCarDue(c('sold', '2026-12-20', true), today), null);
  assert.equal(wishCarDue(c('cancelled', null, true), today), null);
  assert.equal(wishCarDue(c('contacted', '2026-12-20', true, '2026-12-24T10:00:00.000Z'), today), null);
});

test('an SMS expires after 48 hours', () => {
  const now = new Date('2026-12-26T10:00:00.000Z');
  assert.equal(smsExpired(null, now), false);
  assert.equal(smsExpired('2026-12-24T10:00:00.000Z', now), true);
  assert.equal(smsExpired('2026-12-24T10:00:01.000Z', now), false);
});

test('a contact sets status, callback and SMS wait of the car', () => {
  const now = '2026-12-25T10:00:00.000Z';
  assert.deepEqual(contactEffect('phone', 'waiting', '2026-12-30', now), {
    status: 'contacted',
    callbackOn: '2026-12-30',
    smsSentAt: null,
  });
  assert.deepEqual(contactEffect('phone', 'no_interest', '2026-12-30', now), {
    status: 'cancelled',
    callbackOn: null,
    smsSentAt: null,
  });
  assert.deepEqual(contactEffect('phone', 'no_answer', '2026-12-26', now), {
    status: 'contacted',
    callbackOn: '2026-12-26',
    smsSentAt: null,
  });
  assert.deepEqual(contactEffect('sms', 'sms_sent', '2026-12-30', now), {
    status: 'contacted',
    callbackOn: null,
    smsSentAt: now,
  });
  assert.deepEqual(contactEffect('sms', 'sms_answered', '2026-12-30', now), {
    status: 'contacted',
    callbackOn: '2026-12-30',
    smsSentAt: null,
  });
  assert.equal(contactEffect('phone', 'sms_sent', null, now), 'invalid');
  assert.equal(contactEffect('phone', 'no_answer', null, now), 'invalid');
  assert.equal(contactEffect('sms', 'waiting', null, now), 'invalid');
});

test('phone numbers get one format: 015-433-6060', () => {
  assert.equal(formatPhone('0154336060'), '015-433-6060');
  assert.equal(formatPhone('015 433 6060'), '015-433-6060');
  assert.equal(formatPhone('015-433-6060'), '015-433-6060');
  assert.equal(formatPhone('193126717'), '019-312-6717');
  assert.equal(formatPhone('19 312 6717'), '019-312-6717');
  assert.equal(formatPhone(' KEINE NR '), 'KEINE NR');
  assert.equal(formatPhone('555-0100'), '555-0100');
  assert.equal(formatPhone(''), '');
});

test('phoneLooksWrong flags what is not in the format', () => {
  assert.equal(phoneLooksWrong('555-0100'), true);
  assert.equal(phoneLooksWrong('KEINE NR'), true);
  assert.equal(phoneLooksWrong(''), false);
  assert.equal(phoneLooksWrong('015-433-6060'), false);
});

test('normalizeIban keeps 5 or 6 digits, drops spaces', () => {
  assert.equal(normalizeIban('12345'), '12345');
  assert.equal(normalizeIban(' 12 3456 '), '123456');
  assert.equal(normalizeIban(''), '');
  assert.equal(normalizeIban('   '), '');
  for (const bad of ['1234', '1234567', '12a45']) assert.equal(normalizeIban(bad), null);
});

test('activityArea maps the kind prefix', () => {
  assert.equal(activityArea('sale.status'), 'sales');
  assert.equal(activityArea('payout'), 'sales');
  assert.equal(activityArea('wish.contact'), 'merkliste');
  assert.equal(activityArea('customer.merge'), 'customers');
  assert.equal(activityArea('unit.add'), 'cars');
  assert.equal(activityArea('week.set'), 'cars');
  assert.equal(activityArea('settings'), 'cars');
  assert.equal(activityArea('profile.update'), 'team');
  assert.equal(activityArea('nonsense.x'), 'team');
});

test('display group: Sortiment for the quota categories, vans apart, Börse stays Börse', () => {
  assert.deepEqual(CAR_GROUPS, ['sortiment', 'van', 'special', 'exchange']);
  for (const category of ['core', 'upscale', 'top', 'none'] as const) {
    assert.equal(carGroup({ category, van: false }), 'sortiment');
    assert.equal(carGroup({ category, van: true }), 'van');
  }
  assert.equal(carGroup({ category: 'special', van: false }), 'special');
  assert.equal(carGroup({ category: 'special', van: true }), 'van');
  assert.equal(carGroup({ category: 'exchange', van: false }), 'exchange');
  assert.equal(carGroup({ category: 'exchange', van: true }), 'exchange', 'a van flag on a Börse car is ignored');
});

test('benefactorVan: the five Benefactor vans, case-insensitive maker, nothing else', () => {
  for (const name of ['Jogger (Kastenwagen)', 'Jogger Passenger', 'Imperial', 'Imperial (EV)', 'Läufer', 'Laufer'])
    assert.equal(benefactorVan('Benefactor', name), true, name);
  assert.equal(benefactorVan('BENEFACTOR', 'imperial'), true);
  assert.equal(benefactorVan('Albany', 'Imperial'), false, 'a non-Benefactor Imperial is no van');
  assert.equal(benefactorVan('Benefactor', 'Schafter'), false);
  assert.equal(benefactorVan('', 'Jogger'), false);
});

test('support tickets: activity area and labels', async () => {
  const rules = await import('../src/domain/rules.ts');
  assert.equal(activityArea('ticket.create'), 'support');
  for (const s of rules.TICKET_STATUSES) assert.ok(rules.TICKET_STATUS_LABEL[s], s);
  for (const t of rules.TICKET_TYPES) assert.ok(rules.TICKET_TYPE_LABEL[t], t);
  for (const p of rules.TICKET_PRIORITIES) assert.ok(rules.TICKET_PRIORITY_LABEL[p], p);
  assert.equal(rules.IT_FIRM_NAME, 'Benefactor IT-Consulting');
});
