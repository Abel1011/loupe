// Lens tracking logic: how the layer stays glued to the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMarkerFrame, markerCornerPairs, isTrackingLost, createFramePairing, layerMesh, meshTriangleAt,
  applyAffine, mapPoint, solveHomography, createGestureReducer, scaleHomography, BLOCK_COUNT, MARKERS_PER_FRAME,
} from '../lib/index.js';
import { forAll, homography, int, float, bool } from './rng.js';

const W = 1920;
const H = 1080;

function view(rng) {
  return homography(rng, { sceneW: W, sceneH: H, width: 960, height: 540, solve: solveHomography, fill: [0.6, 0.95], tilt: 0.08, roll: 0.3 }).H;
}

test('Feature: loupe-core, Property 17: Layer transform matches the detected corners', async () => {
  await forAll(7001, (rng) => ({ Hm: view(rng), block: int(rng, 0, BLOCK_COUNT - 1) }), 150, ({ Hm, block }) => {
    const frame = buildMarkerFrame(W, H, block);
    // Detected corners as the detector reports them: picture positions of the scene corners.
    const detected = frame.map((m) => ({ id: m.id, rotation: 0, corners: m.corners.map((c) => mapPoint(Hm, c)) }));
    const pairs = markerCornerPairs(detected, frame);
    assert.equal(pairs.length, 4 * MARKERS_PER_FRAME);
    const solved = solveHomography(pairs);
    assert.equal(solved.ok, true);
    const mesh = layerMesh(solved.H, W, H, 24);
    for (const { from, to } of pairs) {
      const tri = meshTriangleAt(mesh, from);
      assert.ok(tri, 'every marker corner lies in the mesh');
      const drawn = applyAffine(tri.transform, from);
      assert.ok(Math.hypot(drawn.x - to.x, drawn.y - to.y) < 1, `layer is off by more than 1 px at marker corner`);
    }
  });
});

test('Feature: loupe-core, Property 32: A homography found on the reduced picture lands on the full picture', async () => {
  await forAll(7004, (rng) => {
    const detW = int(rng, 300, 960);
    const detH = int(rng, 300, 960);
    const factor = float(rng, 1, 4);
    return { Hm: view(rng), detW, detH, picW: Math.round(detW * factor), picH: Math.round(detH * factor), p: { x: float(rng, 0, W), y: float(rng, 0, H) } };
  }, 200, ({ Hm, detW, detH, picW, picH, p }) => {
    const onDetection = mapPoint(Hm, p);
    const onPicture = mapPoint(scaleHomography(Hm, detW, detH, picW, picH), p);
    assert.ok(Math.abs(onPicture.x - (onDetection.x * picW) / detW) < 1e-6);
    assert.ok(Math.abs(onPicture.y - (onDetection.y * picH) / detH) < 1e-6);
  });
});

test('Feature: loupe-core, Property 18: Frame and layer stay paired under lag', async () => {
  await forAll(7002, (rng) => ({
    frameMs: float(rng, 10, 40),
    delays: Array.from({ length: 60 }, () => float(rng, 2, 120)),
  }), 200, ({ frameMs, delays }) => {
    const pairing = createFramePairing();
    let now = 0;
    let doneAt = Infinity;
    let running = null;
    let d = 0;
    for (let index = 0; index < 60; index++) {
      now = index * frameMs;
      // Detection results arrive in time order on a mock clock.
      if (running !== null && doneAt <= now) {
        pairing.finish(running, { from: running });
        running = null;
      }
      if (pairing.offer({ index, image: `frame-${index}` })) {
        running = index;
        doneAt = now + delays[d++ % delays.length];
      }
      const shown = pairing.current();
      if (shown) {
        assert.equal(shown.frame.index, shown.index);
        assert.equal(shown.H.from, shown.index);
        assert.equal(shown.frame.image, `frame-${shown.index}`);
      }
    }
  });
});

test('Feature: loupe-core, Property 19: Tracking-lost predicate follows the marker count', async () => {
  await forAll(7003, (rng) => {
    const block = bool(rng, 0.85) ? int(rng, 0, BLOCK_COUNT - 1) : null;
    const other = int(rng, 0, BLOCK_COUNT - 1);
    const ownCount = int(rng, 0, 4);
    const foreignCount = int(rng, 0, 4);
    return { block, other, ownCount, foreignCount, min: int(rng, 1, 3) };
  }, 300, ({ block, other, ownCount, foreignCount, min }) => {
    const own = block === null ? [] : buildMarkerFrame(W, H, block).slice(0, ownCount);
    const foreign = other === block ? [] : buildMarkerFrame(W, H, other).slice(0, foreignCount);
    const detected = [...own, ...foreign].map((m) => ({ id: m.id, rotation: 0, corners: m.corners }));
    const lost = isTrackingLost(detected, block, min);
    assert.equal(lost, block === null || own.length < min);
    // While lost, the lens turns the gesture reducer off and touches produce nothing.
    const reducer = createGestureReducer([0.3, 0, 0, 0, 0.3, 0, 0, 0, 1], W, H);
    reducer.setActive(!lost);
    reducer.push({ id: 1, phase: 'down', x: 20, y: 20, t: 0 });
    reducer.push({ id: 1, phase: 'up', x: 20, y: 20, t: 10 });
    assert.equal(reducer.events().length, lost ? 0 : 1);
  });
});
