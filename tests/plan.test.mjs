import assert from 'node:assert/strict';
import test from 'node:test';
import { oldDrills, pickReviews, reviewStyle, spread, warmUpCards, wordSteps } from '../static/js/plan.js';

test('every new word is met, recognised and produced, in that order and never back to back', () => {
  for (const n of [1, 2, 3, 4, 5]) {
    const items = Array.from({ length: n }, (_, i) => `w${i}`);
    const steps = wordSteps(items);
    assert.equal(steps.length, n * 3);
    for (const item of items) {
      const at = ['intro', 'recognise', 'produce'].map((s) => steps.findIndex((x) => x.item === item && x.step === s));
      assert.ok(at[0] >= 0 && at[0] < at[1] && at[1] < at[2], `${item} of ${n}: ${at}`);
      if (n >= 3) assert.ok(at[2] - at[1] > 1, `${item} of ${n}: ${at}`);
    }
  }
  assert.deepEqual(wordSteps([]), []);
});

test('old grammar comes from units at widening distances', () => {
  const units = Array.from({ length: 20 }, (_, u) => ({ drills: Array.from({ length: 6 }, (_, d) => `${u}-${d}`) }));
  assert.deepEqual(oldDrills(units, 0), []);
  assert.deepEqual(oldDrills(units, 1), ['0-0']);
  assert.deepEqual(oldDrills(units, 10), ['9-0', '7-1', '2-2']);
  assert.deepEqual(oldDrills(units, 10, (u) => u !== units[7]), ['9-0', '2-2']);
});

test('spread keeps the order, loses nothing and never starts with an extra', () => {
  assert.deepEqual(spread([1, 2, 3, 4], ['a']), [1, 2, 'a', 3, 4]);
  assert.deepEqual(spread([1, 2, 3, 4, 5, 6], ['a', 'b']), [1, 2, 'a', 3, 4, 'b', 5, 6]);
  assert.deepEqual(spread([1], ['a', 'b']), [1, 'a', 'b']);
  assert.deepEqual(spread([1, 2], []), [1, 2]);
});

test('warm-up takes the most overdue words and skips the lesson\'s own', () => {
  const cards = [
    { it: 'ciao', due: '2027-01-01' }, { it: 'pane', due: '2026-12-01' },
    { it: 'vino', due: '2026-11-01' }, { it: 'acqua', due: '2027-01-02' },
  ];
  assert.deepEqual(warmUpCards(cards, '2027-01-01', [{ it: 'Vino' }]).map((c) => c.it), ['pane', 'ciao']);
});

test('reviews start with recognition, move to production, and take the oldest first', () => {
  assert.equal(reviewStyle({ reps: 0 }), 'flip-it');
  assert.equal(reviewStyle({ reps: 1 }), 'type');
  const cards = [{ due: '3' }, { due: '1' }, { due: '2' }];
  assert.deepEqual(pickReviews(cards, 2).map((c) => c.due).sort(), ['1', '2']);
});
