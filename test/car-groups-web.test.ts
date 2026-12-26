import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CAR_GROUP, CAR_GROUPS, costLabel, groupOf } from '../web/src/lib/carGroups.ts';

test('every display group has its label and Badge tone, none of them gold', () => {
  assert.deepEqual(Object.keys(CAR_GROUP), [...CAR_GROUPS]);
  assert.deepEqual(Object.fromEntries(CAR_GROUPS.map((g) => [g, [CAR_GROUP[g].label, CAR_GROUP[g].tone]])), {
    sortiment: ['Sortiment', 'neutral'],
    van: ['Van', 'blue'],
    special: ['Sondermodell', 'violet'],
    exchange: ['Börse', 'amber'],
  });
});

test('groupOf follows carGroup; a Börse car is never a van', () => {
  assert.equal(groupOf({ category: 'core', van: false }).label, 'Sortiment');
  assert.equal(groupOf({ category: 'top', van: true }).label, 'Van');
  assert.equal(groupOf({ category: 'special', van: false }).label, 'Sondermodell');
  assert.equal(groupOf({ category: 'exchange', van: true }).label, 'Börse');
});

test('a Börse purchase price is the Startgebot, everything else an EK', () => {
  assert.equal(costLabel('exchange'), 'Startgebot');
  for (const c of ['core', 'upscale', 'top', 'none', 'special'] as const) assert.equal(costLabel(c), 'EK');
});
