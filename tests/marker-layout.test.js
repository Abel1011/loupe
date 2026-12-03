import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BLOCK_COUNT, MARKERS_PER_FRAME, blockRange, buildMarkerFrame, buildWindowFrame, frameGeometry, markerSize,
  STRIP_MARGIN, maxMarkerScale,
} from '../lib/index.js';
import { forAll, float, int } from './rng.js';

const EPS = 1e-6;
// The largest Marker_Scale the frame allows (the scene keeps a tenth of the window's shorter side); the marker-size Feature asks for up to 2.6.
const MAX_SCALE = maxMarkerScale();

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

  // A marker in each window corner: its quiet zone is one margin (STRIP_MARGIN marker sides) in from both edges of that corner.
  const pad = STRIP_MARGIN * size;
  const corners = [
    [(z) => z.x0, pad, (z) => z.y0, pad],
    [(z) => z.x1, w - pad, (z) => z.y0, pad],
    [(z) => z.x1, w - pad, (z) => z.y1, h - pad],
    [(z) => z.x0, pad, (z) => z.y1, h - pad],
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
      if (scale === 1) {
        assert.ok(count >= 20, 'scale 1 gives at least 20 markers');
        if (Math.max(w, h) >= 1.3 * Math.min(w, h)) assert.equal(count, MARKERS_PER_FRAME, 'scale 1 gives the 24-marker frame on a wide window');
      }
      assert.ok(count <= previous, `scale ${scale} gives ${count} markers, more than the smaller scale's ${previous}`);
      previous = count;
    }
  });
});

test('without a size, buildMarkerFrame lays out the default frame: as many Markers as fit, evenly spaced, one margin in from the window edge', () => {
  // 1920 x 1080: side 108, cell 18, margin 0.75 side = 81, so the first Marker starts at 18 + 81 = 99.
  const markers = buildMarkerFrame(1920, 1080, 3);
  assert.equal(markers.length, MARKERS_PER_FRAME);
  const top = markers.slice(0, 8);
  const right = markers.slice(8, 12);
  const bottom = markers.slice(12, 20);
  const left = markers.slice(20);
  assert.equal(right.length, 4);
  assert.equal(left.length, 4);
  const stepX = (1920 - 2 * 99 - 108) / 7;
  const stepY = (1080 - 2 * 99 - 108) / 5;
  top.forEach((m, i) => assert.ok(Math.abs(m.x - (99 + i * stepX)) < 1e-9 && m.y === 99, `top ${i}`));
  right.forEach((m, j) => assert.ok(Math.abs(m.x - (1920 - 99 - 108)) < 1e-9 && Math.abs(m.y - (99 + (j + 1) * stepY)) < 1e-9, `right ${j}`));
  bottom.forEach((m, i) => assert.ok(Math.abs(m.x - (99 + (7 - i) * stepX)) < 1e-9 && Math.abs(m.y - (1080 - 99 - 108)) < 1e-9, `bottom ${i}`));
  left.forEach((m, j) => assert.ok(m.x === 99 && Math.abs(m.y - (99 + (4 - j) * stepY)) < 1e-9, `left ${j}`));
  assert.deepEqual(markers.map((m) => m.id), Array.from({ length: 24 }, (_, k) => blockRange(3).start + k), 'ids run clockwise from the top-left Marker');
  assert.ok(markers.every((m) => m.size === 108));
  assert.deepEqual(buildMarkerFrame(1920, 1080, 3, markerSize(1920, 1080)), markers, 'the default size is markerSize');

  // A portrait window is the same frame turned: 6 along the top and bottom, 8 down the sides.
  const portrait = buildMarkerFrame(1080, 1920, 1);
  assert.equal(portrait.length, MARKERS_PER_FRAME);
  assert.equal(portrait.filter((m) => m.y === 99).length, 6);
  assert.equal(portrait.filter((m) => m.x === 99).length, 8);

  // A square window has no longer edge to use: 6 along every side, 20 in all.
  assert.equal(buildMarkerFrame(800, 800, 1).length, 20);
  assert.equal(buildMarkerFrame(1280, 720, BLOCK_COUNT - 1).length, MARKERS_PER_FRAME);
});

test('on 1920x1080 the grow steps of the Marker_Scale give 24, 24, 20, 14 and 10 Markers, and the last step is the largest scale the frame allows', () => {
  const steps = [[1, 24], [1.2, 24], [1.44, 20], [1.728, 14], [2.0736, 10], [MAX_SCALE, 10]];
  for (const [scale, count] of steps) {
    // Marker_Size = round(scale × min(w, h) / 10), as for a window of that size.
    const size = Math.round((scale * 1080) / 10);
    const markers = buildMarkerFrame(1920, 1080, 2, size);
    assert.equal(markers.length, count, `scale ${scale}`);
    checkFrame(markers, 1920, 1080, 2, size); // includes a marker in each of the four corners
    assert.deepEqual(markers.map((m) => m.id), Array.from({ length: count }, (_, k) => blockRange(2).start + k));
  }
  assert.ok(MAX_SCALE > 2 && MAX_SCALE < 2.6, `the largest scale is ${MAX_SCALE}`);
});
test('a Marker_Size too large for the four corner markers throws', () => {
  // Two quiet-zone boxes of side 4·size/3 = 600 and two margins no longer fit along the 1080 side.
  assert.throws(() => buildMarkerFrame(1920, 1080, 0, 450), /corner markers do not fit/);
});


/** Rectangle of a quiet-zone box in window pixels, from a marker in scene units and the scene's fit. */
function boxInWindow(m, fit) {
  const cell = m.size / 6;
  return {
    x0: fit.offsetX + fit.scale * (m.x - cell),
    y0: fit.offsetY + fit.scale * (m.y - cell),
    x1: fit.offsetX + fit.scale * (m.x + m.size + cell),
    y1: fit.offsetY + fit.scale * (m.y + m.size + cell),
  };
}

test('Frame geometry: the strip runs along the whole window, the Markers sit in it and the scene fits inside it', async () => {
  await forAll(2025, (rng) => {
    const scales = [1, MAX_SCALE, float(rng, 1, MAX_SCALE)];
    return {
      sceneW: int(rng, 200, 4000), sceneH: int(rng, 200, 4000),
      winW: int(rng, 320, 4000), winH: int(rng, 240, 4000),
      block: int(rng, 0, BLOCK_COUNT - 1), scale: scales[int(rng, 0, 2)],
    };
  }, 300, ({ sceneW, sceneH, winW, winH, block, scale }) => {
    const geo = frameGeometry({ sceneW, sceneH, winW, winH, scale });
    const { fit, sizePx, stripPx } = geo;
    assert.ok(Math.abs(sizePx - (scale * Math.min(winW, winH)) / 10) < 1e-9, 'the Marker side is the scale times a tenth of the shorter window side');
    assert.ok(Math.abs(stripPx - sizePx * (4 / 3 + STRIP_MARGIN)) < 1e-9, 'the strip is a quiet-zone box and a light margin deep');

    // The scene keeps its aspect ratio, sits inside the strip's inner rectangle and is centred in it.
    const x0 = fit.offsetX;
    const y0 = fit.offsetY;
    const x1 = fit.offsetX + sceneW * fit.scale;
    const y1 = fit.offsetY + sceneH * fit.scale;
    const eps = 1e-6;
    assert.ok(x0 >= stripPx - eps && y0 >= stripPx - eps && x1 <= winW - stripPx + eps && y1 <= winH - stripPx + eps, 'the scene is inside the strip');
    assert.ok(Math.abs(x0 - (winW - x1)) < eps && Math.abs(y0 - (winH - y1)) < eps, 'the scene is centred in the window');
    const touchesX = Math.abs(x0 - stripPx) < eps;
    const touchesY = Math.abs(y0 - stripPx) < eps;
    assert.ok(touchesX || touchesY, 'the scene is as large as the inner rectangle allows');

    // The window rectangle in scene units, and the Marker side in scene units.
    const [wx, wy, ww, wh] = geo.win;
    assert.ok(Math.abs(wx + fit.offsetX / fit.scale) < 1e-5 && Math.abs(wy + fit.offsetY / fit.scale) < 1e-5);
    assert.ok(Math.abs(ww * fit.scale - winW) < 1e-4 * fit.scale && Math.abs(wh * fit.scale - winH) < 1e-4 * fit.scale);
    assert.ok(Math.abs(geo.size * fit.scale - sizePx) < 1e-4 * fit.scale);

    // The Markers: in the strip (quiet zones inside the window, none over the inner rectangle), not over the scene.
    const markers = buildWindowFrame(geo.win, block, geo.size);
    assert.ok(markers.length >= 4 && markers.length <= MARKERS_PER_FRAME);
    const tol = 1e-3;
    for (const m of markers) {
      const b = boxInWindow(m, fit);
      assert.ok(b.x0 >= -tol && b.y0 >= -tol && b.x1 <= winW + tol && b.y1 <= winH + tol, 'quiet zone leaves the window');
      const inInner = b.x1 > stripPx + tol && b.x0 < winW - stripPx - tol && b.y1 > stripPx + tol && b.y0 < winH - stripPx - tol;
      assert.equal(inInner, false, `marker ${m.id} reaches into the inner rectangle`);
      const overScene = b.x1 > x0 + tol && b.x0 < x1 - tol && b.y1 > y0 + tol && b.y0 < y1 - tol;
      assert.equal(overScene, false, `marker ${m.id} lies over the scene`);
      assert.ok(Math.abs(m.corners[2].x - (m.x + m.size)) < 1e-9 && Math.abs(m.corners[2].y - (m.y + m.size)) < 1e-9, 'corners are in scene coordinates');
    }
  });
});

test('Frame geometry on 1920x1080: 24 Markers at scale 1, the strip and the letterbox of a 1920x1080 scene', () => {
  const geo = frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1920, winH: 1080 });
  assert.equal(geo.sizePx, 108);
  assert.ok(Math.abs(geo.stripPx - 225) < 1e-9, 'the quiet-zone box (144) and the light margin (81)');
  // The inner rectangle is 1470 x 630: the 16:9 scene is limited by its height.
  assert.ok(Math.abs(geo.fit.scale - 630 / 1080) < 1e-12);
  assert.ok(Math.abs(geo.fit.offsetY - 225) < 1e-9 && Math.abs(geo.fit.offsetX - (1920 - 1920 * geo.fit.scale) / 2) < 1e-9);
  const markers = buildWindowFrame(geo.win, 0, geo.size);
  assert.equal(markers.length, MARKERS_PER_FRAME);
  assert.ok(markers.every((m) => m.x < 0 || m.y < 0 || m.x + m.size > 1920 || m.y + m.size > 1080), 'every Marker lies outside the scene rectangle');
  // A scene with the shape of the inner rectangle leaves no letterbox: it touches the strip all round.
  const exact = frameGeometry({ sceneW: 1225, sceneH: 525, winW: 1600, winH: 900 });
  assert.ok(Math.abs(exact.fit.scale - 1) < 1e-12);
  assert.ok(Math.abs(exact.fit.offsetX - 187.5) < 1e-9 && Math.abs(exact.fit.offsetY - 187.5) < 1e-9);
});

test('Frame geometry: each Marker_Scale step grows the Markers and the strip, and the scene shrinks; the 1.2x steps lose Markers', () => {
  let previous = null;
  const counts = [];
  for (const scale of [1, 1.2, 1.44, 1.728, 2.0736]) {
    const geo = frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1920, winH: 1080, scale });
    counts.push(buildWindowFrame(geo.win, 2, geo.size).length);
    if (previous) {
      assert.ok(geo.sizePx > previous.sizePx && geo.stripPx > previous.stripPx);
      assert.ok(geo.fit.scale < previous.fit.scale, 'the scene shrinks');
    }
    previous = geo;
  }
  assert.deepEqual(counts, [24, 24, 20, 14, 10]);
});

test('Frame geometry: a Marker_Scale with no room for the scene throws, the largest allowed scale keeps a tenth of the window; a bad window is refused', () => {
  assert.throws(() => frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1920, winH: 1080, scale: 2.5 }), /no room|do not fit/);
  const largest = frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1920, winH: 1080, scale: MAX_SCALE });
  assert.ok(Math.abs(largest.fit.scale * 1080 - 108) < 1e-6, 'the scene is a tenth of the window height');
  assert.throws(() => frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 0, winH: 1080 }), /positive/);
  assert.throws(() => frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1920, winH: 1080, scale: -1 }), /scale/);
});

test('buildWindowFrame is buildMarkerFrame of the window moved by its corner, and refuses a bad window', () => {
  const win = [-120, -80, 2160, 1240];
  const plain = buildMarkerFrame(2160, 1240, 4, 100);
  const moved = buildWindowFrame(win, 4, 100);
  assert.equal(moved.length, plain.length);
  moved.forEach((m, i) => {
    assert.equal(m.id, plain[i].id);
    assert.equal(m.x, plain[i].x - 120);
    assert.equal(m.y, plain[i].y - 80);
    assert.equal(m.corners[0].x, m.x);
    assert.ok(Math.abs(m.corners[2].y - (m.y + 100)) < 1e-9);
  });
  assert.throws(() => buildWindowFrame([0, 0, 0, 10], 0, 5), /\[x, y, w, h\]/);
  assert.throws(() => buildWindowFrame([0, 0, 100], 0, 5), /\[x, y, w, h\]/);
});

test('drawMarkerFrame draws one quiet zone, one border and the 0 bits per Marker; drawFrameStrip fills four pieces that tile the strip', async () => {
  const { drawMarkerFrame, drawFrameStrip } = await import('../lib/index.js');
  const record = (draw) => {
    const calls = [];
    const g = new Proxy({}, {
      get: (_, name) => (...args) => calls.push([name, ...args]),
      set: (_, name, value) => { calls.push(['set', name, value]); return true; },
    });
    draw(g);
    return calls;
  };
  const markers = buildMarkerFrame(1920, 1080, 0);
  const plain = record((g) => drawMarkerFrame(g, markers));
  assert.deepEqual(record((g) => drawMarkerFrame(g, markers, { dark: '#000', light: '#fff', shown: true })), plain);
  assert.deepEqual(record((g) => drawMarkerFrame(g, markers, { shown: false })), []);
  assert.equal(plain.filter((c) => c[0] === 'fillRect').length >= 24 * 2, true);

  const strip = record((g) => drawFrameStrip(g, { x: 0, y: 0, w: 200, h: 100, depth: 20, color: '#eee' }));
  const rects = strip.filter((c) => c[0] === 'fillRect').map((c) => c.slice(1));
  assert.equal(rects.length, 4);
  assert.equal(rects.reduce((sum, [, , w, h]) => sum + w * h, 0), 200 * 100 - 160 * 60, 'the pieces cover the strip once');
  assert.ok(strip.some((c) => c[0] === 'set' && c[1] === 'fillStyle' && c[2] === '#eee'));
});
