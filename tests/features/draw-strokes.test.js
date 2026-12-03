// Property 10: Stroke buffering flushes on cadence and rounds coordinates.
// **Validates: Requirements 9.5, 9.9**
//
// The buffer is driven with explicit times, the way a Feature drives it: it
// calls poll() when msUntilDue() has passed, and again whenever a point is added.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, int, float, bool } from '../rng.js';

const draw = await loadFeatureLogic('draw');
const CADENCE = 50;

/** A touch: points a few ms apart, some repeated, some with long pauses. */
function touchOf(rng) {
  let t = float(rng, 0, 1000);
  const n = int(rng, 1, 60);
  const points = [];
  for (let i = 0; i < n; i++) {
    t += bool(rng, 0.15) ? float(rng, 60, 400) : float(rng, 1, 20);
    const prev = points.at(-1);
    const repeat = prev && bool(rng, 0.1);
    points.push({ t, x: repeat ? prev.x : float(rng, -50, 2000), y: repeat ? prev.y : float(rng, -50, 1200) });
  }
  return { points, endAt: t + float(rng, 0, 300) };
}

/** Plays a touch through a buffer with a scheduler that wakes it when msUntilDue says. */
function play({ points, endAt }) {
  const buffer = draw.createStrokeBuffer({ width: 8 });
  const sent = []; // { at, message }
  const take = (at, message) => message && sent.push({ at, message });
  let wake = null; // time of the next scheduled poll
  const reschedule = (now) => {
    const wait = buffer.msUntilDue(now);
    wake = wait === null ? null : now + wait;
  };
  const runWakesUntil = (limit) => {
    while (wake !== null && wake <= limit) {
      const at = wake;
      take(at, buffer.poll(at));
      reschedule(at);
    }
  };
  for (const p of points) {
    runWakesUntil(p.t);
    take(p.t, buffer.add(p, p.t));
    reschedule(p.t);
  }
  runWakesUntil(endAt);
  take(endAt, buffer.end(endAt));
  return sent;
}

test('every point reaches the Host within 50 ms, rounded to 0.1, in order, and the Stroke ends once', async () => {
  await forAll(9002, touchOf, 300, (touch) => {
    const sent = play(touch);
    const delivered = sent.flatMap(({ at, message }) => message.points.map(([x, y]) => ({ at, x, y })));

    // Rounded to 0.1 scene units.
    for (const { x, y } of delivered) {
      for (const v of [x, y]) assert.ok(Math.abs(v * 10 - Math.round(v * 10)) < 1e-9, `${v} is a multiple of 0.1`);
    }
    // The points that were sent are the touch's points, rounded, in order, minus immediate repeats.
    const expected = [];
    for (const p of touch.points) {
      const e = { x: draw.roundUnits(p.x), y: draw.roundUnits(p.y) };
      const last = expected.at(-1);
      if (!last || last.x !== e.x || last.y !== e.y) expected.push({ ...e, t: p.t, from: p });
    }
    assert.deepEqual(delivered.map(({ x, y }) => ({ x, y })), expected.map(({ x, y }) => ({ x, y })));
    for (let i = 0; i < expected.length; i++) {
      // Rounding moves a coordinate by at most 0.05 units.
      assert.ok(Math.abs(delivered[i].x - expected[i].from.x) <= 0.05 + 1e-9);
      assert.ok(Math.abs(delivered[i].y - expected[i].from.y) <= 0.05 + 1e-9);
      // At least every 50 ms: nothing waits longer.
      const wait = delivered[i].at - expected[i].t;
      assert.ok(wait <= CADENCE + 1e-9, `a point waited ${wait.toFixed(1)} ms`);
    }
    // One Stroke: one id, the last message ends it and no other does.
    const ids = new Set(sent.map(({ message }) => message.id));
    assert.equal(ids.size, 1);
    assert.deepEqual(sent.map(({ message }) => message.end), sent.map((_, i) => i === sent.length - 1));
    assert.ok(sent.every(({ message }) => message.width === 8));
  });
});

test('a new Stroke gets a new id, and a Stroke that was ended sends nothing more', () => {
  const buffer = draw.createStrokeBuffer({ width: 6 });
  assert.equal(buffer.end(0), null, 'no Stroke is open');
  assert.equal(buffer.add({ x: 1.04, y: 2.06 }, 0), null, 'the first point waits for the cadence');
  assert.equal(buffer.msUntilDue(20), 30);
  const first = buffer.end(20);
  assert.deepEqual(first, { id: 1, width: 6, points: [[1, 2.1]], end: true }, 'ending flushes the waiting point');
  assert.equal(buffer.poll(500), null);
  assert.equal(buffer.msUntilDue(500), null);
  buffer.add({ x: 5, y: 5 }, 600);
  assert.equal(buffer.end(610).id, 2);
});

test('a point that is 50 ms old is flushed by the next add, and reset forgets the open Stroke', () => {
  const buffer = draw.createStrokeBuffer();
  buffer.add({ x: 0, y: 0 }, 0);
  const message = buffer.add({ x: 10, y: 10 }, 50);
  assert.deepEqual(message.points, [[0, 0], [10, 10]]);
  assert.equal(message.end, false);
  assert.equal(buffer.isOpen, true);
  buffer.reset();
  assert.equal(buffer.isOpen, false);
  assert.equal(buffer.end(60), null);
});
