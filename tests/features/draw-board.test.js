// The Board of the `draw` Feature on its own: erasing one phone's Strokes and
// letting Strokes expire. Time is a fake clock: the test passes `now` itself,
// the way the screen passes its frame time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';

const draw = await loadFeatureLogic('draw');
const MINUTES_3 = 180000;

/** A Stroke message with one point; `end` finishes the Stroke. */
const message = (id, x, end = false) => ({ id, width: 4, points: [{ x, y: 10 }], end });

test('erase removes only the Strokes of that phone and says how many went', () => {
  const board = draw.createBoard();
  board.apply('a', message(1, 1, true), '#f00');
  board.apply('b', message(1, 2, true), '#0f0');
  board.apply('a', message(2, 3), '#f00');
  assert.equal(board.erase('a'), 2);
  assert.deepEqual(board.list().map((s) => s.phoneId), ['b']);
  assert.equal(board.erase('a'), 0, 'nothing left to erase');

  // The erased Stroke ids are free again: a late message starts a new Stroke.
  board.apply('a', message(2, 4, true), '#f00');
  assert.deepEqual(board.list().map((s) => [s.phoneId, s.id, s.points.length]), [['b', 1, 1], ['a', 2, 1]]);
});

test('a Stroke expires 3 minutes after its last point, counted from the first expire() that saw it', () => {
  const board = draw.createBoard();
  board.apply('a', message(1, 1, true), '#f00');
  assert.equal(board.expire(1000, MINUTES_3), 0, 'the first call starts its age');
  board.apply('b', message(1, 2), '#0f0');
  assert.equal(board.expire(61000, MINUTES_3), 0, 'the second Stroke starts its age a minute later');
  assert.equal(board.expire(1000 + MINUTES_3 - 1, MINUTES_3), 0, 'still there a millisecond before');
  assert.equal(board.expire(1000 + MINUTES_3, MINUTES_3), 1, 'gone at 3 minutes');
  assert.deepEqual(board.list().map((s) => s.phoneId), ['b']);

  // Points added to an open Stroke start its age again.
  board.apply('b', message(1, 3), '#0f0');
  assert.equal(board.expire(61000 + MINUTES_3, MINUTES_3), 0, 'drawn to again, so its age starts here');
  assert.equal(board.expire(61000 + 2 * MINUTES_3, MINUTES_3), 1);
  assert.deepEqual(board.list(), []);
});
