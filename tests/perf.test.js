// Performance and smoothness: the coarse pass runs only when needed, the
// detector reuses its arrays, each mesh triangle copies only its part of the
// layer, and the smoothing filter carries on through a brief miss.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDetector, renderMarkerScene, renderFrame, drawMarker, blockIds, solveHomography, mapPoint,
  adaptiveLayerMesh, layerRegion, layerSourceRect, drawLayer, createTrackingHold, createHomographyFilter, DICTIONARY,
} from '../lib/index.js';
import { createRng, homography } from './rng.js';

const W = 1920;
const H = 1080;

function viewFrame(rng, scene) {
  const { H: Hm } = homography(rng, { sceneW: W, sceneH: H, width: 960, height: 540, solve: solveHomography, fill: [0.6, 0.95] });
  return renderFrame({ scenePixels: scene.pixels, sceneW: W, sceneH: H, H: Hm, width: 960, height: 540, samples: 2 });
}

test('the coarse pass runs only when the fine pass finds nothing or only very large markers', () => {
  const rng = createRng(41);
  const scene = renderMarkerScene(W, H, 0);
  const detector = createDetector();
  const ids = blockIds(0);
  for (let i = 0; i < 5; i++) {
    const f = viewFrame(rng, scene);
    assert.ok(detector.detect(f.gray, 960, 540, ids).length >= 10);
  }
  assert.equal(detector.stats.coarseRuns, 0, 'a normal view needs no coarse pass');

  const empty = new Uint8Array(960 * 540).fill(128);
  detector.detect(empty, 960, 540, ids);
  assert.equal(detector.stats.coarseRuns, 1, 'nothing found: the coarse pass runs');

  // Close up: one marker fills most of the picture.
  const pixels = new Uint8Array(400 * 400).fill(170);
  drawMarker(pixels, 400, 400, 104, 104, 192, DICTIONARY[5]);
  const s = 400 / 256;
  const pairs = [[72, 72], [328, 72], [328, 328], [72, 328]].map(([x, y]) => ({ from: { x, y }, to: { x: 480 + (x - 200) * s, y: 270 + (y - 200) * s } }));
  const close = renderFrame({ scenePixels: pixels, sceneW: 400, sceneH: 400, H: solveHomography(pairs).H, width: 960, height: 540, samples: 2 });
  const found = detector.detect(close.gray, 960, 540, null);
  assert.equal(found.length, 1, 'the large marker is still read');
  assert.equal(detector.stats.coarseRuns, 2, 'only a large marker: the coarse pass runs');
});

test('the detector allocates its arrays once per picture size', () => {
  const rng = createRng(42);
  const scene = renderMarkerScene(W, H, 0);
  const detector = createDetector();
  for (let i = 0; i < 10; i++) {
    const f = viewFrame(rng, scene);
    detector.detect(f.gray, 960, 540, null);
  }
  assert.equal(detector.stats.allocations, 1, 'one set of arrays for 960 x 540');
  detector.detect(new Uint8Array(960 * 540).fill(128), 960, 540, null);
  assert.equal(detector.stats.allocations, 2, 'plus one set for the coarse 240 x 135 picture');
  detector.detect(new Uint8Array(960 * 540).fill(128), 960, 540, null);
  assert.equal(detector.stats.allocations, 2, 'reused on the next frame');
  // Results do not depend on what earlier frames left in the arrays.
  const f = viewFrame(createRng(7), scene);
  const again = createDetector().detect(f.gray, 960, 540, null);
  assert.deepEqual(detector.detect(f.gray, 960, 540, null), again);
});

// Records drawing calls; enough of a 2D context for drawLayer.
function recordingContext() {
  const calls = [];
  const g = new Proxy({}, { get: (_, name) => (...args) => calls.push({ name, args }) });
  return { g, calls };
}

test('each mesh triangle copies only its own part of the layer canvas', () => {
  const corners = [{ x: 40, y: 90 }, { x: 360, y: 60 }, { x: 380, y: 740 }, { x: 30, y: 700 }];
  const scene = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  const Hm = solveHomography(scene.map((from, i) => ({ from, to: corners[i] }))).H;
  const view = { x0: 0, y0: 0, x1: 400, y1: 800 };
  const region = layerRegion(Hm, W, H, view, { dpr: 2 });
  const canvas = { width: Math.ceil(region.w * region.k), height: Math.ceil(region.h * region.k) };
  const mesh = adaptiveLayerMesh(Hm, W, H, { view });
  const { g, calls } = recordingContext();
  drawLayer(g, canvas, region, mesh, 2);
  const draws = calls.filter((c) => c.name === 'drawImage');
  assert.equal(draws.length, mesh.length);
  for (const [i, call] of draws.entries()) {
    const [source, sx, sy, sw, sh, dx, dy, dw, dh] = call.args;
    assert.equal(call.args.length, 9, 'a source rectangle is given');
    assert.equal(source, canvas);
    assert.deepEqual([dx, dy, dw, dh], [sx, sy, sw, sh], 'drawn in place');
    assert.ok(sx >= 0 && sy >= 0 && sx + sw <= canvas.width && sy + sh <= canvas.height);
    assert.ok(sw * sh < canvas.width * canvas.height / 4, 'much less than the whole canvas');
    // The rectangle holds the whole triangle.
    for (const p of mesh[i].src) {
      const u = region.k * (p.x - region.x);
      const v = region.k * (p.y - region.y);
      if (u >= 0 && v >= 0 && u <= canvas.width && v <= canvas.height) {
        assert.ok(u >= sx && u <= sx + sw && v >= sy && v <= sy + sh, 'vertex inside its source rectangle');
      }
    }
  }
  const outside = { src: [{ x: -500, y: -500 }, { x: -400, y: -500 }, { x: -400, y: -400 }], transform: [1, 0, 0, 1, 0, 0] };
  assert.equal(layerSourceRect(outside, region, canvas.width, canvas.height), null);
});

test('the smoothing filter carries on through a brief miss and restarts after 250 ms', () => {
  const rng = createRng(43);
  const truth = homography(rng, { sceneW: W, sceneH: H, width: 540, height: 960, solve: solveHomography, fill: [0.85, 1] }).H;
  const size = { width: 540, height: 960 };
  const C = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  const noisy = () => solveHomography(C.map((c) => {
    const p = mapPoint(truth, c);
    return { from: c, to: { x: p.x + 2 * (rng() - 0.5), y: p.y + 2 * (rng() - 0.5) } };
  })).H;
  // Run the lens's policy: filter good fits, reset only when the hold says so.
  const run = (missMs) => {
    const hold = createTrackingHold();
    const filter = createHomographyFilter();
    let t = 0;
    for (; t < 1000; t += 33) hold.update(filter.filter(noisy(), t, size), t);
    for (let m = 33; m <= missMs; m += 33) if (hold.update(null, t - 33 + m).resetFilter) filter.reset();
    t += missMs;
    const raw = noisy();
    return { raw, out: filter.filter(raw, t, size) };
  };
  const err = (Hx) => Math.max(...C.map((c) => {
    const a = mapPoint(Hx, c);
    const b = mapPoint(truth, c);
    return Math.hypot(a.x - b.x, a.y - b.y);
  }));
  const brief = run(132);
  assert.notDeepEqual(brief.out, brief.raw, 'after a 132 ms miss the output is still smoothed');
  assert.ok(err(brief.out) < err(brief.raw) + 1e-9);
  const long = run(400);
  for (let i = 0; i < 9; i++) assert.ok(Math.abs(long.out[i] - long.raw[i]) < 1e-9 * Math.max(1, Math.abs(long.raw[i])), 'after 400 ms the filter starts again');
});
