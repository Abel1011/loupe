// Short losses: when a frame misses the markers (motion blur, a hand), the
// layer stays for about 600 ms and the gesture in progress goes on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrackingHold, createGestureReducer, createHomographyFilter, solveHomography, mapPoint, HOLD_MS, FILTER_RESET_MS } from '../lib/index.js';
import { forAll, bool, int, float } from './rng.js';

test('Feature: loupe-core, Property 36: The last homography is kept through losses up to 600 ms', async () => {
  assert.equal(HOLD_MS, 600);
  await forAll(3601, (rng) => {
    const fps = int(rng, 24, 60);
    return Array.from({ length: int(rng, 10, 120) }, (_, i) => ({ t: (i * 1000) / fps, seen: bool(rng, 0.6) }));
  }, 300, (frames) => {
    const hold = createTrackingHold();
    let lastSeen = null;
    frames.forEach(({ t, seen }, i) => {
      const H = seen ? [i, 0, 0, 0, 1, 0, 0, 0, 1] : null;
      const out = hold.update(H, t, { i });
      if (seen) {
        lastSeen = { t, i };
        assert.deepEqual(out, { H, held: false, lost: false, extra: { i }, resetFilter: false });
      } else if (lastSeen && t - lastSeen.t <= HOLD_MS) {
        assert.equal(out.held, true);
        assert.equal(out.H[0], lastSeen.i, 'the last homography is kept');
        assert.equal(out.resetFilter, t - lastSeen.t > FILTER_RESET_MS, 'the filter restarts only after 250 ms');
      } else {
        assert.equal(out.lost, true);
        assert.equal(out.H, null);
        assert.equal(out.resetFilter, true);
        lastSeen = null;
      }
    });
  });
});

test('a drag goes on through a short loss and is dropped after a long one', async () => {
  await forAll(3602, (rng) => ({ gapMs: float(rng, 50, 1200) }), 100, ({ gapMs }) => {
    const hold = createTrackingHold();
    const reducer = createGestureReducer([0.5, 0, 0, 0, 0.5, 0, 0, 0, 1], 1920, 1080);
    const H = [0.5, 0, 0, 0, 0.5, 0, 0, 0, 1];
    // The lens keeps gestures active while it has a homography, held or not.
    const frame = (t, seen) => reducer.setActive(!hold.update(seen ? H : null, t).lost);
    frame(0, true);
    reducer.push({ id: 1, phase: 'down', x: 100, y: 100, t: 0 });
    reducer.push({ id: 1, phase: 'move', x: 130, y: 100, t: 30 });
    // The markers are missed for gapMs while the finger keeps moving.
    for (let t = 33; t <= gapMs; t += 33) {
      frame(t, false);
      reducer.push({ id: 1, phase: 'move', x: 130 + t / 10, y: 100, t });
    }
    frame(gapMs + 33, true);
    reducer.push({ id: 1, phase: 'up', x: 250, y: 100, t: gapMs + 40 });
    const types = reducer.events().map((e) => e.type);
    // Missed frames come every 33 ms; the first one more than HOLD_MS after the last seen frame ends tracking.
    const firstLostFrame = 33 * (Math.floor(HOLD_MS / 33) + 1);
    if (gapMs < firstLostFrame) {
      assert.equal(types[0], 'dragstart');
      assert.equal(types.at(-1), 'dragend', 'the drag ended normally');
    } else {
      assert.ok(!types.includes('dragend'), 'the drag was dropped after the long loss');
    }
  });
});
