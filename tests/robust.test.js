// Robust homography: a misread or partly covered marker does not pull the layer off the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMarkerFrame, solveMarkerHomography, solveHomography, refineHomography, reprojectionError, mapPoint, markerCornerPairs,
} from '../lib/index.js';
import { forAll, homography, int, float, pick } from './rng.js';

const W = 1920;
const H = 1080;
const FRAME = buildMarkerFrame(W, H, 0);

function gaussian(rng) {
  const u = Math.max(rng(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

// Detected markers as the detector would report them: true picture corners plus noise.
function detected(rng, Hm, noise) {
  return FRAME.map((m) => ({ id: m.id, rotation: 0, corners: m.corners.map((c) => {
    const p = mapPoint(Hm, c);
    return { x: p.x + noise * gaussian(rng), y: p.y + noise * gaussian(rng) };
  }) }));
}

function rms(Hest, Htrue) {
  let sum = 0;
  let n = 0;
  for (const m of FRAME) {
    for (const c of m.corners) {
      const a = mapPoint(Hest, c);
      const b = mapPoint(Htrue, c);
      sum += (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
      n++;
    }
  }
  return Math.sqrt(sum / n);
}

test('Feature: loupe-core, Property 35: Markers that do not fit are dropped', async () => {
  await forAll(3501, (rng) => {
    const { H: Hm } = homography(rng, { sceneW: W, sceneH: H, width: 960, height: 540, solve: solveHomography, fill: [0.6, 0.95] });
    const markers = detected(rng, Hm, 0.3);
    const bad = new Set();
    const count = int(rng, 1, 3);
    while (bad.size < count) bad.add(pick(rng, markers).id);
    for (const m of markers) {
      if (!bad.has(m.id)) continue;
      // A misread corner, or a marker seen half covered: 10 to 30 px off.
      const k = int(rng, 0, 3);
      const angle = float(rng, 0, 2 * Math.PI);
      const off = float(rng, 10, 30);
      m.corners[k] = { x: m.corners[k].x + off * Math.cos(angle), y: m.corners[k].y + off * Math.sin(angle) };
    }
    return { Hm, markers, bad };
  }, 200, ({ Hm, markers, bad }) => {
    const result = solveMarkerHomography(markers, FRAME);
    assert.equal(result.ok, true);
    for (const id of bad) assert.ok(result.dropped.includes(id), `marker ${id} was not dropped`);
    assert.ok(result.dropped.length <= 3);
    const plain = solveHomography(markerCornerPairs(markers, FRAME)).H;
    const robustError = rms(result.H, Hm);
    assert.ok(robustError <= 0.5, `robust error ${robustError.toFixed(3)} px`);
    assert.ok(robustError < rms(plain, Hm), 'better than using every marker');
  });
});

test('markers that fit are kept, and the refinement lowers the reprojection error', async () => {
  await forAll(3502, (rng) => {
    const { H: Hm } = homography(rng, { sceneW: W, sceneH: H, width: 960, height: 540, solve: solveHomography, fill: [0.6, 0.95], tilt: 0.12 });
    return { Hm, markers: detected(rng, Hm, 0.5) };
  }, 100, ({ markers }) => {
    const result = solveMarkerHomography(markers, FRAME);
    assert.deepEqual(result.dropped, [], 'no marker is dropped for ordinary noise');
    const pairs = markerCornerPairs(markers, FRAME);
    const dlt = solveHomography(pairs).H;
    const refined = refineHomography(dlt, pairs, 1);
    assert.ok(reprojectionError(refined, pairs) <= reprojectionError(dlt, pairs) + 1e-9);
  });
});

test('one marker alone still gives a homography', () => {
  const Hm = [0.4, 0.02, 100, 0.01, 0.42, 50, 1e-5, 2e-5, 1];
  const one = [{ id: FRAME[3].id, rotation: 0, corners: FRAME[3].corners.map((c) => mapPoint(Hm, c)) }];
  const result = solveMarkerHomography(one, FRAME);
  assert.equal(result.ok, true);
  assert.deepEqual(result.used, [FRAME[3].id]);
});
