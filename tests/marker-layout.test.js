import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BLOCK_COUNT, MARKERS_PER_FRAME, blockRange, buildMarkerFrame, buildWindowFrame, frameGeometry, markerSize, markerLayout, stripDepth,
  MARKER_BASE, MARKER_BASE_PROJECTOR, MARKER_MIN_SIDE, MARKER_MAX_SHARE, FAINT_EXTRA,
} from '../lib/index.js';
import { forAll, float, int } from './rng.js';

const EPS = 1e-6;
// The marker-size Feature asks for scales from 1 to 2.6.
const MAX_SCALE = 2.6;
const largestSide = (w, h) => Math.max(6, Math.floor((Math.min(w, h) * MARKER_MAX_SHARE) / 6) * 6);

/** Quiet-zone box of a marker: the marker plus one cell (a sixth of its side) all round. */
function quietZone(m) {
  const cell = m.size / 6;
  return { x0: m.x - cell, y0: m.y - cell, x1: m.x + m.size + cell, y1: m.y + m.size + cell };
}

/** Checks one frame against the layout rules and returns its marker count. */
function checkFrame(markers, w, h, block, size, faint = false) {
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
    assert.ok(z.x0 >= -EPS && z.y0 >= -EPS && z.x1 <= w + EPS && z.y1 <= h + EPS, 'quiet zone leaves the window');
  }
  for (let i = 0; i < zones.length; i++) {
    for (let j = i + 1; j < zones.length; j++) {
      const a = zones[i];
      const b = zones[j];
      const apart = a.x1 <= b.x0 + EPS || b.x1 <= a.x0 + EPS || a.y1 <= b.y0 + EPS || b.y1 <= a.y0 + EPS;
      assert.ok(apart, `quiet zones of markers ${markers[i].id} and ${markers[j].id} overlap`);
    }
  }

  // Every marker is centred in the strip: its centre is half a strip depth in from the nearest window edge.
  const strip = stripDepth(size, { faint });
  const half = strip / 2;
  for (const m of markers) {
    const cx = m.x + size / 2;
    const cy = m.y + size / 2;
    const onEdge = [cx, cy, w - cx, h - cy].some((d) => Math.abs(d - half) < EPS);
    assert.ok(onEdge, `marker ${m.id} is not on the centre line of the strip`);
  }
  // A marker in each window corner, centred in the corner square of the strip.
  for (const [cx, cy] of [[half, half], [w - half, half], [w - half, h - half], [half, h - half]]) {
    assert.ok(markers.some((m) => Math.abs(m.x + size / 2 - cx) < EPS && Math.abs(m.y + size / 2 - cy) < EPS), `no marker in the corner (${cx}, ${cy})`);
  }
  return markers.length;
}

test('Marker side: round(min(W, H) · base · scale / 6) · 6, kept between 36 and the 22% limit', () => {
  // The formula, case by case.
  assert.equal(markerSize(1366, 768), Math.round((768 * 0.068) / 6) * 6); // 52.2 / 6 = 8.7 -> 9 cells of 6
  assert.equal(markerSize(1366, 768), 54);
  assert.equal(markerSize(1920, 1080), 72);
  assert.equal(markerSize(1600, 900), 60);
  assert.equal(markerSize(1080, 1920), 72, 'a portrait window uses its shorter side');
  assert.equal(MARKER_BASE, 0.068);
  assert.equal(MARKER_BASE_PROJECTOR, 0.1);
  // A projector: 10% of the shorter side.
  assert.equal(markerSize(1366, 768, { projector: true }), 78); // 76.8 / 6 = 12.8 -> 13 cells
  assert.equal(markerSize(1920, 1080, { projector: true }), 108);
  // The scale multiplies before the rounding.
  assert.equal(markerSize(1366, 768, { scale: 1.2 }), 60);
  assert.equal(markerSize(1920, 1080, { scale: 1.44 }), 108);
  // Lower limit: 36 px, however small the window.
  assert.equal(MARKER_MIN_SIDE, 36);
  assert.equal(markerSize(960, 540), 36);
  assert.equal(markerSize(640, 360), 36);
  // Upper limit: 22% of the shorter side, rounded down to a multiple of 6. At scale 2.6 on 1366x768 the formula gives 138, below 168.
  assert.equal(largestSide(1366, 768), 168);
  assert.equal(markerSize(1366, 768, { scale: 2.6 }), 138);
  assert.equal(markerSize(1366, 768, { scale: 5 }), 168, 'the 22% limit');
  assert.equal(markerSize(1920, 1080, { scale: 2.6 }), 192);
  assert.equal(markerSize(1920, 1080, { projector: true, scale: 2.6 }), 234, 'the 22% limit on a projector at scale 2.6: floor(237.6 / 6) · 6');
  assert.throws(() => markerSize(1920, 1080, { scale: 0 }), /scale/);
  assert.throws(() => markerSize(1920, 1080, { scale: -1 }), /scale/);
});

test('Marker side: a multiple of 6 within the limits, growing with the scale, for any window', async () => {
  await forAll(1717, (rng) => ({
    w: int(rng, 200, 5000), h: int(rng, 200, 5000), scale: float(rng, 1, MAX_SCALE), projector: int(rng, 0, 1) === 1,
  }), 300, ({ w, h, scale, projector }) => {
    const side = markerSize(w, h, { scale, projector });
    assert.equal(side % 6, 0, 'a whole number of cells');
    assert.ok(side <= largestSide(w, h), 'at most 22% of the shorter side');
    assert.ok(side >= Math.min(MARKER_MIN_SIDE, largestSide(w, h)), 'at least 36 px (unless 22% is smaller)');
    const smaller = markerSize(w, h, { scale: 1, projector });
    assert.ok(side >= smaller, 'a larger scale never gives a smaller marker');
    const expected = Math.round((Math.min(w, h) * (projector ? 0.1 : 0.068) * scale) / 6) * 6;
    assert.equal(side, Math.min(largestSide(w, h), Math.max(MARKER_MIN_SIDE, expected)));
  });
});

test('Strip depth: the marker and a quiet zone of one cell on each side; faint colours add three quarters of a marker side', () => {
  assert.equal(FAINT_EXTRA, 0.75);
  assert.equal(stripDepth(48), 64, 'side + 2q with q = side / 6');
  assert.equal(stripDepth(54), 72);
  assert.equal(stripDepth(72), 96);
  assert.equal(stripDepth(48, { faint: true }), 64 + 36);
  assert.equal(stripDepth(72, { faint: true }), 96 + 54);
});

test('Feature: loupe-features, Property 19: The Marker layout fits the window at every scale and loses Markers as it grows', async () => {
  // **Validates: Requirements 14.3, 14.8, 14.9, 14.11**
  await forAll(1919, (rng) => {
    // Scales from 1 to 2.6: both ends, the controller's ×1.2 steps, and random values, sorted.
    const scales = [1, MAX_SCALE];
    for (let s = 1.2; s < MAX_SCALE; s *= 1.2) scales.push(s);
    for (let i = int(rng, 1, 8); i > 0; i--) scales.push(float(rng, 1, MAX_SCALE));
    scales.sort((a, b) => a - b);
    return { w: int(rng, 320, 4000), h: int(rng, 240, 4000), block: int(rng, 0, BLOCK_COUNT - 1), faint: int(rng, 0, 1) === 1, projector: int(rng, 0, 1) === 1, scales };
  }, 200, ({ w, h, block, faint, projector, scales }) => {
    let previous = Infinity;
    for (const scale of scales) {
      const size = markerSize(w, h, { scale, projector });
      const count = checkFrame(buildMarkerFrame(w, h, block, size, { faint }), w, h, block, size, faint);
      assert.ok(count <= previous || size < markerSize(w, h, { scale: 1, projector }), `scale ${scale} gives ${count} markers, more than the smaller scale's ${previous}`);
      previous = count;
    }
  });
});

test('The default frame of a window: markers centred in the strip, evenly spaced, corners included, 24 at most', () => {
  // 1920 x 1080: side 72, strip 96, centre line 48 in from the edge, so the first marker starts at 48 - 36 = 12 = one quiet zone.
  const markers = buildMarkerFrame(1920, 1080, 3);
  assert.equal(markers.length, MARKERS_PER_FRAME);
  // Spans between corner centres: 1824 and 984; 12 gaps shared in proportion: 8 along the top, 4 down the side.
  const top = markers.slice(0, 9);
  const right = markers.slice(9, 12);
  const bottom = markers.slice(12, 21);
  const left = markers.slice(21);
  assert.equal(right.length, 3);
  assert.equal(left.length, 3);
  const stepX = 1824 / 8;
  const stepY = 984 / 4;
  top.forEach((m, i) => assert.ok(Math.abs(m.x - (12 + i * stepX)) < 1e-9 && m.y === 12, `top ${i}`));
  right.forEach((m, j) => assert.ok(Math.abs(m.x - (1920 - 12 - 72)) < 1e-9 && Math.abs(m.y - (12 + (j + 1) * stepY)) < 1e-9, `right ${j}`));
  bottom.forEach((m, i) => assert.ok(Math.abs(m.x - (12 + (8 - i) * stepX)) < 1e-9 && Math.abs(m.y - (1080 - 12 - 72)) < 1e-9, `bottom ${i}`));
  left.forEach((m, j) => assert.ok(m.x === 12 && Math.abs(m.y - (12 + (3 - j) * stepY)) < 1e-9, `left ${j}`));
  assert.deepEqual(markers.map((m) => m.id), Array.from({ length: 24 }, (_, k) => blockRange(3).start + k), 'ids run clockwise from the top-left Marker');
  assert.ok(markers.every((m) => m.size === 72));
  assert.deepEqual(buildMarkerFrame(1920, 1080, 3, markerSize(1920, 1080)), markers, 'the default size is markerSize');
  checkFrame(markers, 1920, 1080, 3, 72);

  // A portrait window is the same frame turned.
  const portrait = buildMarkerFrame(1080, 1920, 1);
  assert.equal(portrait.length, MARKERS_PER_FRAME);
  assert.equal(portrait.filter((m) => m.y === 12).length, 5);
  assert.equal(portrait.filter((m) => m.x === 12).length, 9);

  // A square window shares the gaps evenly: 7 markers on every side.
  assert.equal(buildMarkerFrame(800, 800, 1).length, 24);
  assert.equal(buildMarkerFrame(1280, 720, BLOCK_COUNT - 1).length, MARKERS_PER_FRAME);
});

test('Fewer Markers fit when they are large: on 1920x1080 the grow steps give 24 down to 18 (plain) and 14 (faint), corners kept', () => {
  const plain = [];
  const faint = [];
  for (const scale of [1, 1.2, 1.44, 1.728, 2.0736, MAX_SCALE]) {
    const size = markerSize(1920, 1080, { scale });
    plain.push(buildMarkerFrame(1920, 1080, 2, size).length);
    faint.push(buildMarkerFrame(1920, 1080, 2, size, { faint: true }).length);
    checkFrame(buildMarkerFrame(1920, 1080, 2, size), 1920, 1080, 2, size);
    checkFrame(buildMarkerFrame(1920, 1080, 2, size, { faint: true }), 1920, 1080, 2, size, true);
  }
  assert.deepEqual(plain, [24, 24, 24, 24, 24, 18]);
  assert.deepEqual(faint, [24, 24, 24, 24, 22, 14]);
});

test('a Marker_Size too large for the four corner markers throws', () => {
  // The strip of side 450 is 600 deep: no two corner centres fit along the 1080 side.
  assert.throws(() => buildMarkerFrame(1920, 1080, 0, 450), /corner markers do not fit/);
  assert.throws(() => buildMarkerFrame(1920, 1080, 0, -3), /positive/);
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
      block: int(rng, 0, BLOCK_COUNT - 1), scale: scales[int(rng, 0, 2)], faint: int(rng, 0, 1) === 1, projector: int(rng, 0, 1) === 1,
    };
  }, 300, ({ sceneW, sceneH, winW, winH, block, scale, faint, projector }) => {
    const geo = frameGeometry({ sceneW, sceneH, winW, winH, scale, faint, projector });
    const { fit, sizePx, stripPx, quietPx, inner } = geo;
    assert.equal(sizePx, markerSize(winW, winH, { scale, projector }));
    assert.ok(Math.abs(quietPx - sizePx / 6) < 1e-9, 'the quiet zone is one cell');
    assert.ok(Math.abs(stripPx - (sizePx + 2 * quietPx + (faint ? 0.75 * sizePx : 0))) < 1e-9, 'the strip is the marker, two quiet zones and, with faint colours, 0.75 sides more');
    assert.equal(geo.faint, faint);
    assert.deepEqual(inner, { x: stripPx, y: stripPx, w: winW - 2 * stripPx, h: winH - 2 * stripPx });

    // The scene keeps its aspect ratio, sits inside the strip's inner rectangle and is centred in it.
    const x0 = fit.offsetX;
    const y0 = fit.offsetY;
    const x1 = fit.offsetX + sceneW * fit.scale;
    const y1 = fit.offsetY + sceneH * fit.scale;
    assert.ok(Math.abs(fit.scale - Math.min(inner.w / sceneW, inner.h / sceneH)) < 1e-12);
    assert.ok(x0 >= stripPx - EPS && y0 >= stripPx - EPS && x1 <= winW - stripPx + EPS && y1 <= winH - stripPx + EPS, 'the scene is inside the strip');
    assert.ok(Math.abs(x0 - (winW - x1)) < EPS && Math.abs(y0 - (winH - y1)) < EPS, 'the scene is centred in the window');
    assert.ok(Math.abs(x0 - stripPx) < EPS || Math.abs(y0 - stripPx) < EPS, 'the scene is as large as the inner rectangle allows');

    // The window rectangle in scene units, and the Marker side in scene units.
    const [wx, wy, ww, wh] = geo.win;
    assert.ok(Math.abs(wx + fit.offsetX / fit.scale) < 1e-5 && Math.abs(wy + fit.offsetY / fit.scale) < 1e-5);
    assert.ok(Math.abs(ww * fit.scale - winW) < 1e-4 * fit.scale && Math.abs(wh * fit.scale - winH) < 1e-4 * fit.scale);
    assert.ok(Math.abs(geo.size * fit.scale - sizePx) < 1e-4 * fit.scale);

    // The Markers: in the strip (quiet zones inside the window, none over the inner rectangle), not over the scene.
    const markers = buildWindowFrame(geo.win, block, geo.size, { faint });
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

test('Frame geometry on 1366x768: side 54, strip 72, a 1109x624 scene at scale 1; 24 Markers', () => {
  const geo = frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1366, winH: 768 });
  assert.equal(geo.sizePx, 54);
  assert.equal(geo.quietPx, 9);
  assert.equal(geo.stripPx, 72);
  assert.deepEqual(geo.inner, { x: 72, y: 72, w: 1222, h: 624 });
  // The 16:9 scene is limited by the inner height: s = 624 / 1080, centred horizontally.
  assert.ok(Math.abs(geo.fit.scale - 624 / 1080) < 1e-12);
  assert.ok(Math.abs(geo.fit.offsetY - 72) < 1e-9 && Math.abs(geo.fit.offsetX - (72 + (1222 - 1920 * geo.fit.scale) / 2)) < 1e-9);
  const markers = buildWindowFrame(geo.win, 0, geo.size);
  assert.equal(markers.length, 24);
  assert.equal(markers.filter((m) => Math.abs(m.y - markers[0].y) < 1e-9).length, 9, '9 along the top');
  assert.equal(markers.filter((m) => Math.abs(m.x - markers[0].x) < 1e-9).length, 5, '5 down the left side');

  // With faint colours the strip is 0.75 sides deeper on every edge.
  const faint = frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1366, winH: 768, faint: true });
  assert.equal(faint.sizePx, 54);
  assert.equal(faint.stripPx, 72 + 40.5);
  assert.deepEqual(faint.inner, { x: 112.5, y: 112.5, w: 1366 - 225, h: 768 - 225 });
  assert.ok(Math.abs(faint.fit.scale - (768 - 225) / 1080) < 1e-12);

  // At the largest scale the scene is about half the window's shorter side.
  const big = frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1366, winH: 768, scale: MAX_SCALE });
  assert.equal(big.sizePx, 138);
  assert.equal(big.stripPx, 184);
  const sceneHeight = 1080 * big.fit.scale;
  assert.equal(sceneHeight, 400);
  assert.ok(sceneHeight / 768 > 0.5 && sceneHeight / 768 < 0.55, `the scene is ${(sceneHeight / 768).toFixed(2)} of the shorter side`);
  assert.equal(buildWindowFrame(big.win, 0, big.size).length, 18);
});

test('Frame geometry on 1920x1080: side 72, strip 96, a 1579x888 scene; a projector uses 10%', () => {
  const geo = frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1920, winH: 1080 });
  assert.equal(geo.sizePx, 72);
  assert.equal(geo.stripPx, 96);
  assert.ok(Math.abs(geo.fit.scale - 888 / 1080) < 1e-12);
  assert.ok(Math.abs(geo.fit.offsetY - 96) < 1e-9 && Math.abs(geo.fit.offsetX - (1920 - 1920 * geo.fit.scale) / 2) < 1e-9);
  assert.equal(buildWindowFrame(geo.win, 0, geo.size).length, MARKERS_PER_FRAME);
  assert.ok(buildWindowFrame(geo.win, 0, geo.size).every((m) => m.x < 0 || m.y < 0 || m.x + m.size > 1920 || m.y + m.size > 1080), 'every Marker lies outside the scene rectangle');

  const projector = frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1920, winH: 1080, projector: true });
  assert.equal(projector.sizePx, 108);
  assert.equal(projector.stripPx, 144);
  assert.ok(Math.abs(projector.fit.scale - 792 / 1080) < 1e-12);

  // A scene with the shape of the inner rectangle leaves no letterbox: it touches the strip all round.
  const exact = frameGeometry({ sceneW: 1600 - 120, sceneH: 900 - 120, winW: 1600, winH: 900 });
  assert.equal(exact.sizePx, 60);
  assert.equal(exact.stripPx, 80, 'a strip of 80 on each side leaves 1440 x 740');
  const fits = frameGeometry({ sceneW: 1440, sceneH: 740, winW: 1600, winH: 900 });
  assert.ok(Math.abs(fits.fit.scale - 1) < 1e-12);
  assert.ok(Math.abs(fits.fit.offsetX - 80) < 1e-9 && Math.abs(fits.fit.offsetY - 80) < 1e-9);
});

test('Frame geometry: each Marker_Scale step grows the Markers and the strip, and the scene shrinks', () => {
  let previous = null;
  for (const scale of [1, 1.2, 1.44, 1.728, 2.0736, MAX_SCALE]) {
    const geo = frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1366, winH: 768, scale });
    if (previous) {
      assert.ok(geo.sizePx > previous.sizePx && geo.stripPx > previous.stripPx, `scale ${scale}`);
      assert.ok(geo.fit.scale < previous.fit.scale, 'the scene shrinks');
    }
    previous = geo;
  }
});

test('Frame geometry: even at the 22% limit some room is left for the scene; a bad window is refused', () => {
  for (const [w, h] of [[1920, 1080], [1366, 768], [800, 800], [1080, 1920]]) {
    const geo = frameGeometry({ sceneW: 1920, sceneH: 1080, winW: w, winH: h, scale: 10, faint: true });
    assert.equal(geo.sizePx, largestSide(w, h));
    assert.ok(geo.inner.w > 0 && geo.inner.h > 0);
  }
  assert.throws(() => frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 0, winH: 1080 }), /positive/);
  assert.throws(() => frameGeometry({ sceneW: 1920, sceneH: 1080, winW: 1920, winH: 1080, scale: -1 }), /scale/);
});

test('markerLayout is buildMarkerFrame; buildWindowFrame is the same frame of a window moved by its corner, and refuses a bad window', () => {
  assert.deepEqual(markerLayout(1920, 1080, 2, 72), buildMarkerFrame(1920, 1080, 2, 72));
  const win = [-120, -80, 2160, 1240];
  for (const faint of [false, true]) {
    const plain = buildMarkerFrame(2160, 1240, 4, 100, { faint });
    const moved = buildWindowFrame(win, 4, 100, { faint });
    assert.equal(moved.length, plain.length);
    moved.forEach((m, i) => {
      assert.equal(m.id, plain[i].id);
      assert.equal(m.x, plain[i].x - 120);
      assert.equal(m.y, plain[i].y - 80);
      assert.equal(m.corners[0].x, m.x);
      assert.ok(Math.abs(m.corners[2].y - (m.y + 100)) < 1e-9);
    });
  }
  assert.ok(buildMarkerFrame(2160, 1240, 4, 100, { faint: true })[0].x > buildMarkerFrame(2160, 1240, 4, 100)[0].x, 'the faint strip is deeper: the markers sit further in');
  assert.throws(() => buildWindowFrame([0, 0, 0, 10], 0, 5), /\[x, y, w, h\]/);
  assert.throws(() => buildWindowFrame([0, 0, 100], 0, 5), /\[x, y, w, h\]/);
});

test('drawMarkerFrame draws one quiet zone, one border and the 0 bits per Marker', async () => {
  const { drawMarkerFrame } = await import('../lib/index.js');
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
  // The first quiet zone is one cell (a sixth of the side) around the first marker.
  const first = plain.find((c) => c[0] === 'fillRect');
  const m = markers[0];
  assert.deepEqual(first.slice(1), [m.x - m.size / 6, m.y - m.size / 6, m.size + m.size / 3, m.size + m.size / 3]);
});
