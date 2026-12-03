// Detection on simulated camera frames: the lens finds the screen and computes
// the homography, even when a hand covers part of the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  renderMarkerScene, renderFrame, detectMarkers, buildMarkerFrame, blockIds, markerCornerPairs,
  solveHomography, mapPoint, BLOCK_COUNT,
} from '../lib/index.js';
import { forAll, homography, int, float, bool } from './rng.js';

const W = 1920;
const H = 1080;

// Scene pictures are reused across iterations: one per block.
const scenes = new Map();
function scene(block) {
  if (!scenes.has(block)) scenes.set(block, renderMarkerScene(W, H, block));
  return scenes.get(block);
}

// Root-mean-square distance, in Detection_Picture pixels, between where the
// estimated and the true homography put every marker corner of the frame.
function rmsError(Hest, Htrue, block) {
  let sum = 0;
  let n = 0;
  for (const m of buildMarkerFrame(W, H, block)) {
    for (const c of m.corners) {
      const a = mapPoint(Hest, c);
      const b = mapPoint(Htrue, c);
      sum += (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
      n++;
    }
  }
  return Math.sqrt(sum / n);
}

// The quiet-zone box of a marker in picture coordinates.
function pictureBox(Hm, m) {
  const cell = m.size / 6;
  const pts = [
    { x: m.x - cell, y: m.y - cell }, { x: m.x + m.size + cell, y: m.y - cell },
    { x: m.x + m.size + cell, y: m.y + m.size + cell }, { x: m.x - cell, y: m.y + m.size + cell },
  ].map((p) => mapPoint(Hm, p));
  return {
    x0: Math.min(...pts.map((p) => p.x)), x1: Math.max(...pts.map((p) => p.x)),
    y0: Math.min(...pts.map((p) => p.y)), y1: Math.max(...pts.map((p) => p.y)),
  };
}

function frameCase(rng) {
  const landscape = bool(rng);
  const width = landscape ? 960 : 540;
  const height = landscape ? 540 : 960;
  const block = int(rng, 0, BLOCK_COUNT - 1);
  const { H: Hm } = homography(rng, {
    sceneW: W, sceneH: H, width, height, solve: solveHomography,
    fill: landscape ? [0.6, 0.95] : [0.85, 1.0], tilt: 0.06, roll: 0.25,
  });
  let occlusion = null;
  if (bool(rng, 0.5)) {
    const ow = float(rng, 0.1, 0.35) * width;
    const oh = float(rng, 0.15, 0.5) * height;
    occlusion = { x: float(rng, 0, width - ow), y: float(rng, 0, height - oh), w: ow, h: oh };
  }
  return { width, height, block, Hm, occlusion };
}

test('Feature: loupe-core, Property 16: Detector + solver recover the perspective from simulated frames', async () => {
  await forAll(8001, frameCase, 100, ({ width, height, block, Hm, occlusion }) => {
    const s = scene(block);
    const frame = renderFrame({ scenePixels: s.pixels, sceneW: W, sceneH: H, H: Hm, width, height, occlusion });
    const ids = blockIds(block);
    const found = detectMarkers(frame.gray, width, height, ids);
    for (const d of found) assert.ok(ids.has(d.id), 'only markers of the joined block');
    // Every marker whose quiet zone is fully visible and not covered is found.
    const foundIds = new Set(found.map((d) => d.id));
    for (const m of buildMarkerFrame(W, H, block)) {
      const b = pictureBox(Hm, m);
      const inPicture = b.x0 > 2 && b.y0 > 2 && b.x1 < width - 2 && b.y1 < height - 2;
      const covered = occlusion && !(b.x1 < occlusion.x || b.x0 > occlusion.x + occlusion.w || b.y1 < occlusion.y || b.y0 > occlusion.y + occlusion.h);
      if (inPicture && !covered) assert.ok(foundIds.has(m.id), `marker ${m.id} was not found`);
    }
    assert.ok(found.length >= 4, `only ${found.length} markers found`);
    const solved = solveHomography(markerCornerPairs(found, buildMarkerFrame(W, H, block)));
    assert.equal(solved.ok, true);
    const rms = rmsError(solved.H, Hm, block);
    assert.ok(rms <= 1.0, `RMS error ${rms.toFixed(3)} px`);
  });
});

test('markers of another screen are ignored', () => {
  const rng = (() => { let i = 0; const v = [0.3, 0.6, 0.4, 0.5, 0.2, 0.7, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]; return () => v[i++ % v.length]; })();
  const { H: Hm } = homography(rng, { sceneW: W, sceneH: H, width: 960, height: 540, solve: solveHomography, fill: [0.8, 0.8] });
  const s = scene(1);
  const frame = renderFrame({ scenePixels: s.pixels, sceneW: W, sceneH: H, H: Hm, width: 960, height: 540 });
  assert.ok(detectMarkers(frame.gray, 960, 540, blockIds(1)).length >= 20);
  assert.deepEqual(detectMarkers(frame.gray, 960, 540, blockIds(2)), []);
});

test('a picture with no screen in it yields no markers', () => {
  const gray = new Uint8Array(540 * 960).map((_, i) => (i * 7919) % 97 + 80);
  assert.deepEqual(detectMarkers(gray, 540, 960, null), []);
});
