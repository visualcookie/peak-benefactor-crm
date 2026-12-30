import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeTileLayout, MAX_CARD_WIDTH, posterFileName, tileCardHeight } from '../web/src/lib/posterLayout.ts';

const W = 1840;
const H = 700;

test('no cars, no layout', () => {
  assert.equal(computeTileLayout(0, W, H), null);
});

for (const count of [1, 2, 15, 40]) {
  test(`${count} tiles fit the area`, () => {
    const l = computeTileLayout(count, W, H);
    assert.ok(l);
    assert.ok(l.columns * l.rows >= count);
    assert.ok(l.columns * l.cardWidth + (l.columns - 1) * l.gap <= W);
    assert.ok(l.rows * tileCardHeight(l.cardWidth) + (l.rows - 1) * l.gap <= H);
    assert.ok(l.cardWidth <= MAX_CARD_WIDTH);
  });
}

test('a short week keeps the tiles at their largest size', () => {
  assert.equal(MAX_CARD_WIDTH, 340);
  assert.equal(computeTileLayout(2, W, H)?.cardWidth, 340);
});

test('file name uses the ISO week and its year', () => {
  assert.equal(posterFileName('2026-12-28'), 'Wochensortiment-KW53-2026.png');
  assert.equal(posterFileName('2027-01-04'), 'Wochensortiment-KW01-2027.png');
  assert.equal(posterFileName('2027-03-15'), 'Wochensortiment-KW11-2027.png');
});
