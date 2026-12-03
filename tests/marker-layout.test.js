import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BLOCK_COUNT, MARKERS_PER_FRAME, blockRange, buildMarkerFrame, markerSize } from '../lib/index.js';
import { forAll, float, int } from './rng.js';

const EPS = 1e-6;
const MAX_SCALE = 2.6;

/** Quiet-zone box of a marker: the marker plus one cell (a sixth of its side) all round. */
function quietZone(m) {
  const cell = m.size / 6;
  return { x0: m.x - cell, y0: m.y - cell, x1: m.x + m.size + cell, y1: m.y + m.size + cell };
}

/** Checks one frame against the layout rules and returns its marker count. */
function checkFrame(markers, w, h, block, size) {
  assert.ok(markers.length >= 4 && markers.length <= MARKERS_PER_FRAME, `${markers.length} markers`);

  const { start, end } = blockRange(block);
  const ids = new Set(markers.map((m) => m.id));
  assert.equal(ids.size, markers.length, 'marker ids repeat');
  for (const m of markers) {
    assert.ok(m.id >= start && m.id < end, `id ${m.id} is outside block ${block}`);
    assert.equal(m.size, size);
  }

  const zones = markers.map(quietZone);
  for (const z of zones) {
    assert.ok(z.x0 >= -EPS && z.y0 >= -EPS && z.x1 <= w + EPS && z.y1 <= h + EPS, 'quiet zone leaves the scene');
  }
  for (let i = 0; i < zones.length; i++) {
    for (let j = i + 1; j < zones.length; j++) {
      const a = zones[i];
      const b = zones[j];
      const apart = a.x1 <= b.x0 + EPS || b.x1 <= a.x0 + EPS || a.y1 <= b.y0 + EPS || b.y1 <= a.y0 + EPS;
      assert.ok(apart, `quiet zones of markers ${markers[i].id} and ${markers[j].id} overlap`);
    }
  }

  // A marker in each scene corner: its quiet zone touches both edges of that corner.
  const corners = [
    [(z) => z.x0, 0, (z) => z.y0, 0],
    [(z) => z.x1, w, (z) => z.y0, 0],
    [(z) => z.x1, w, (z) => z.y1, h],
    [(z) => z.x0, 0, (z) => z.y1, h],
  ];
  for (const [fx, tx, fy, ty] of corners) {
    const found = zones.some((z) => Math.abs(fx(z) - tx) < EPS && Math.abs(fy(z) - ty) < EPS);
    assert.ok(found, `no marker in the corner (${tx}, ${ty})`);
  }
  return markers.length;
}

test('Feature: loupe-features, Property 19: The Marker layout fits the scene at every scale and loses Markers as it grows', async () => {
  // **Validates: Requirements 14.3, 14.8, 14.9, 14.11**
  await forAll(1919, (rng) => {
    // Scales from 1 to 2.6: both ends, the controller's ×1.2 steps, and random values, sorted.
    const scales = [1, MAX_SCALE];
    for (let s = 1.2; s < MAX_SCALE; s *= 1.2) scales.push(s);
    for (let i = int(rng, 1, 8); i > 0; i--) scales.push(float(rng, 1, MAX_SCALE));
    scales.sort((a, b) => a - b);
    return { w: int(rng, 320, 4000), h: int(rng, 240, 4000), block: int(rng, 0, BLOCK_COUNT - 1), scales };
  }, 200, ({ w, h, block, scales }) => {
    const base = markerSize(w, h);
    let previous = Infinity;
    for (const scale of scales) {
      const size = scale * base;
      const count = checkFrame(buildMarkerFrame(w, h, block, size), w, h, block, size);
      if (scale === 1) assert.equal(count, MARKERS_PER_FRAME, 'scale 1 gives the 24-marker frame');
      assert.ok(count <= previous, `scale ${scale} gives ${count} markers, more than the smaller scale's ${previous}`);
      previous = count;
    }
  });
});

/**
 * The fixed 24-marker frame of loupe-core, as it was before the Marker layout followed the
 * Marker_Size: 7 markers along every edge, evenly spaced, clockwise from the top-left marker.
 */
function coreFrame(w, h, block) {
  const size = markerSize(w, h);
  const m = size / 6;
  const xs = Array.from({ length: 7 }, (_, i) => m + (i * (w - 2 * m - size)) / 6);
  const ys = Array.from({ length: 7 }, (_, j) => m + (j * (h - 2 * m - size)) / 6);
  const spots = [];
  for (let i = 0; i < 7; i++) spots.push([xs[i], ys[0]]);
  for (let j = 1; j < 6; j++) spots.push([xs[6], ys[j]]);
  for (let i = 6; i >= 0; i--) spots.push([xs[i], ys[6]]);
  for (let j = 5; j >= 1; j--) spots.push([xs[0], ys[j]]);
  const { start } = blockRange(block);
  return spots.map(([x, y], k) => ({ id: start + k, x, y, size }));
}

test('without a size, buildMarkerFrame returns the 24-marker frame of loupe-core', () => {
  for (const [w, h, block] of [[1920, 1080, 0], [1080, 1920, 3], [1280, 720, BLOCK_COUNT - 1], [800, 800, 1]]) {
    const markers = buildMarkerFrame(w, h, block);
    const expected = coreFrame(w, h, block);
    assert.equal(markers.length, MARKERS_PER_FRAME);
    assert.deepEqual(markers.map(({ id, x, y, size }) => ({ id, x, y, size })), expected, `${w}x${h}`);
    assert.deepEqual(buildMarkerFrame(w, h, block, markerSize(w, h)), markers, 'the default size is markerSize');
  }
});

test('on 1920x1080 the grow steps of the Marker_Scale give 24, 24, 24, 18, 14, 12 and 10 markers', () => {
  const steps = [[1, 24], [1.2, 24], [1.44, 24], [1.728, 18], [2.074, 14], [2.488, 12], [2.6, 10]];
  for (const [scale, count] of steps) {
    // Marker_Size = round(scale × min(W, H) / 10), as the marker-size Feature sets it.
    const size = Math.round((scale * 1080) / 10);
    const markers = buildMarkerFrame(1920, 1080, 2, size);
    assert.equal(markers.length, count, `scale ${scale}`);
    checkFrame(markers, 1920, 1080, 2, size); // includes a marker in each of the four corners
    assert.deepEqual(markers.map((m) => m.id), Array.from({ length: count }, (_, k) => blockRange(2).start + k));
  }
});

test('a Marker_Size too large for the four corner markers throws', () => {
  // Quiet-zone box side 4·size/3 = 600 > 1080 / 2, so two boxes no longer fit along the shorter side.
  assert.throws(() => buildMarkerFrame(1920, 1080, 0, 450), /corner markers do not fit/);
});

test('an inset of 0 gives the frame exactly as without it; a positive inset keeps every Marker and quiet zone inside the band', () => {
  for (const [w, h, block] of [[1920, 1080, 0], [1080, 1920, 3], [800, 800, 1]]) {
    const size = markerSize(w, h);
    assert.deepEqual(buildMarkerFrame(w, h, block, size, 0), buildMarkerFrame(w, h, block), `${w}x${h} inset 0`);
    const inset = size;
    const markers = buildMarkerFrame(w, h, block, size, inset);
    const cell = size / 6;
    assert.ok(markers.length >= 4 && markers.length <= MARKERS_PER_FRAME);
    for (const m of markers) {
      assert.ok(m.x - cell >= inset - 1e-9 && m.y - cell >= inset - 1e-9, 'quiet zone starts inside the band');
      assert.ok(m.x + size + cell <= w - inset + 1e-9 && m.y + size + cell <= h - inset + 1e-9, 'quiet zone ends inside the band');
    }
  }
});

test('drawMarkerFrame draws the same calls with no inset as before, and the light band only with an inset', async () => {
  const { drawMarkerFrame } = await import('../lib/index.js');
  const record = (opts) => {
    const calls = [];
    const g = new Proxy({}, {
      get: (_, name) => (...args) => calls.push([name, ...args]),
      set: (_, name, value) => { calls.push(['set', name, value]); return true; },
    });
    drawMarkerFrame(g, buildMarkerFrame(1920, 1080, 0), opts);
    return calls;
  };
  const plain = record({ dark: '#000', light: '#fff' });
  assert.deepEqual(record({ dark: '#000', light: '#fff', inset: 0, sceneW: 1920, sceneH: 1080 }), plain);
  assert.deepEqual(record(), plain);
  const banded = record({ dark: '#000', light: '#fff', inset: 108, sceneW: 1920, sceneH: 1080 });
  assert.equal(banded.filter((c) => c[0] === 'fillRect').length, plain.filter((c) => c[0] === 'fillRect').length + 4);
});
