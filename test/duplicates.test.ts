import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findDuplicates } from '../web/src/lib/duplicates.ts';

const c = (id: number, name: string, phone = '') => ({ id, name, phone });

test('the same phone digits in different formats make one group', () => {
  assert.deepEqual(
    findDuplicates([c(1, 'Anna', '015-433-6060'), c(2, 'Berta', '015 433 6060'), c(3, 'Carl', '017-000-0000')]),
    [[1, 2]],
  );
});

test('names equal in letters only make one group', () => {
  assert.deepEqual(findDuplicates([c(1, 'Nick O´Brien'), c(2, 'Nick O Brien'), c(3, 'Nick Other')]), [[1, 2]]);
  assert.deepEqual(findDuplicates([c(4, 'José Müller'), c(5, 'jose muller')]), [[4, 5]]);
});

test('matches are transitive: A–B by phone and B–C by name make one group of 3', () => {
  assert.deepEqual(findDuplicates([c(1, 'Alpha', '0154336060'), c(2, 'Beta', '015-433-6060'), c(3, 'beta.')]), [
    [1, 2, 3],
  ]);
});

test('a phone with fewer than 9 digits never matches', () => {
  assert.deepEqual(
    findDuplicates([c(1, 'Anna', '555-0100'), c(2, 'Berta', '555-0100'), c(3, 'Carl', ''), c(4, 'Dora', '')]),
    [],
  );
});

test('single clients are left out; groups are sorted by the first member name', () => {
  assert.deepEqual(
    findDuplicates([
      c(1, 'Zora'),
      c(2, 'Single'),
      c(3, 'zora'),
      c(4, 'Adam', '019-312-6717'),
      c(5, 'Eve', '0193126717'),
    ]),
    [
      [4, 5],
      [1, 3],
    ],
  );
});
