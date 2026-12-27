import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  carsSearch,
  customersSearch,
  loginSearch,
  parseSearch,
  safeRedirect,
  sellSearch,
  stringifySearch,
} from '../web/src/lib/navigation.ts';

test('search values stay text', () => {
  assert.deepEqual(parseSearch('?q=1e3&token=1234e5&stueck=5'), { q: '1e3', token: '1234e5', stueck: '5' });
  assert.equal(stringifySearch({ filter: 'woche', q: '', stueck: 5, x: undefined }), '?filter=woche&stueck=5');
  assert.equal(stringifySearch({}), '');
});
test('safeRedirect keeps app paths only', () => {
  assert.equal(safeRedirect('/kunden?kunde=3'), '/kunden?kunde=3');
  for (const bad of [
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/anmelden?token=x',
    undefined,
    3,
  ])
    assert.equal(safeRedirect(bad), '/');
});
test('sellSearch checks each key', () => {
  assert.deepEqual(sellSearch({ filter: 'lager', q: '123', stueck: '7' }), { filter: 'lager', q: '123', stueck: 7 });
  assert.deepEqual(sellSearch({ filter: 'x', q: '', stueck: '-1' }), {});
});
test('carsSearch takes a known group and the search text', () => {
  assert.deepEqual(carsSearch({ gruppe: 'sondermodell', q: 'Adder' }), { gruppe: 'sondermodell', q: 'Adder' });
  assert.deepEqual(carsSearch({ gruppe: 'special', q: '' }), {});
});
test('customersSearch takes a positive id', () => {
  assert.deepEqual(customersSearch({ kunde: '12' }), { kunde: 12 });
  assert.deepEqual(customersSearch({ kunde: 'abc' }), {});
});
test('loginSearch keeps the token and the redirect as text', () => {
  assert.deepEqual(loginSearch({ token: '1234e5', redirect: '/kunden?kunde=3' }), {
    token: '1234e5',
    redirect: '/kunden?kunde=3',
  });
});
