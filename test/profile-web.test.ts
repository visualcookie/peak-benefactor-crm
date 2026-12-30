import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACTIVITY_AREAS } from '../src/domain/rules.ts';
import { AREA_LABEL, activityTime } from '../web/src/lib/profile.ts';

test('activityTime gives day, month and the Berlin time', () => {
  assert.equal(activityTime('2026-12-24T13:05:00.000Z'), '24.12. 14:05');
  // Summer time: UTC+2.
  assert.equal(activityTime('2026-07-01T22:30:00.000Z'), '02.07. 00:30');
});

test('AREA_LABEL names every area in German', () => {
  assert.equal(AREA_LABEL.merkliste, 'Merkliste');
  assert.deepEqual(
    ACTIVITY_AREAS.map((a) => AREA_LABEL[a]),
    ['Verkäufe', 'Merkliste', 'Kunden', 'Fahrzeuge', 'Team', 'Support'],
  );
});
