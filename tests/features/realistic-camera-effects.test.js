// realistic-camera effects: blur, noise and vignette on gray frames, reached
// the way another Feature's tests reach them: loadFeatureLogic('realistic-camera').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadFeatureLogic, renderMarkerScene, renderFrame, detectMarkers, buildMarkerFrame, blockIds, markerCornerPairs,
  solveHomography, mapPoint, BLOCK_COUNT,
} from '../../lib/index.js';
import { forAll, int, bool, homography } from '../rng.js';

const fx = await loadFeatureLogic('realistic-camera');

function randomFrame(rng) {
  const width = int(rng, 8, 40);
  const height = int(rng, 8, 40);
  const gray = new Uint8Array(width * height).map(() => int(rng, 0, 255));
  return { width, height, gray, seed: int(rng, 0, 1e9), view: { yaw: rng(), distance: 1 + rng() } };
}

test('Feature: loupe-features, Property 31: the same seed and view give the same frame, another seed another frame', async () => {
  await forAll(31001, randomFrame, 100, ({ width, height, gray, seed, view }) => {
    const copy = gray.slice();
    const options = { blur: 1, noise: 6, vignette: 0.3, seed, view };
    const a = fx.applyRealisticEffects(gray, width, height, options);
    const b = fx.applyRealisticEffects(gray, width, height, options);
    assert.deepEqual(a, b, 'same seed, view and frame: same output');
    assert.deepEqual(gray, copy, 'the input frame is not changed');
    assert.equal(a.length, gray.length);
    const other = fx.applyRealisticEffects(gray, width, height, { ...options, seed: seed + 1 });
    assert.notDeepEqual(a, other, 'another seed: another noise');
    const moved = fx.applyRealisticEffects(gray, width, height, { ...options, view: { ...view, yaw: view.yaw + 0.1 } });
    assert.notDeepEqual(a, moved, 'another view: another noise');
  });
});

test('Feature: loupe-features, Property 31: vignette darkens the corners more than the centre', async () => {
  await forAll(31002, (rng) => ({ level: int(rng, 100, 250), strength: 0.1 + rng() * 0.5, width: int(rng, 20, 60), height: int(rng, 20, 60) }), 100, ({ level, strength, width, height }) => {
    const gray = new Uint8Array(width * height).fill(level);
    const out = fx.vignette(gray, width, height, strength);
    const at = (x, y) => out[y * width + x];
    const centre = at(width >> 1, height >> 1);
    const corners = [at(0, 0), at(width - 1, 0), at(0, height - 1), at(width - 1, height - 1)];
    assert.ok(Math.abs(centre - level) <= level * 0.02 + 1, 'the centre keeps its level');
    for (const c of corners) {
      assert.ok(c < centre, `a corner (${c}) is darker than the centre (${centre})`);
      assert.ok(Math.abs(c - Math.round(level * (1 - strength))) <= 1, `the corner loses ${strength.toFixed(2)} of its level`);
    }
    assert.deepEqual(fx.vignette(gray, width, height, 0), gray, 'strength 0 changes nothing');
  });
});

test('blur spreads an edge and keeps a flat picture; noise has the asked spread and keeps the mean', () => {
  const width = 64;
  const height = 16;
  const edge = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) edge[y * width + x] = x < width / 2 ? 0 : 200;
  const blurred = fx.gaussianBlur(edge, width, height, 1.5);
  const row = 8 * width;
  assert.ok(blurred[row + 31] > 0 && blurred[row + 32] < 200, 'the step becomes a ramp');
  assert.equal(blurred[row + 5], 0);
  assert.equal(blurred[row + 58], 200);
  assert.deepEqual(fx.gaussianBlur(edge, width, height, 0), edge, 'sigma 0 changes nothing');
  const flat = new Uint8Array(width * height).fill(90);
  assert.deepEqual(fx.gaussianBlur(flat, width, height, 2), flat, 'a flat picture stays flat');

  const big = new Uint8Array(200 * 200).fill(128);
  const noisy = fx.addGaussianNoise(big, 200, 200, 6, fx.createRng(7));
  let sum = 0;
  for (const v of noisy) sum += v;
  const mean = sum / noisy.length;
  let variance = 0;
  for (const v of noisy) variance += (v - mean) ** 2;
  const sigma = Math.sqrt(variance / noisy.length);
  assert.ok(Math.abs(mean - 128) < 0.3, `mean ${mean}`);
  assert.ok(Math.abs(sigma - 6) < 0.3, `sigma ${sigma}`);
  assert.throws(() => fx.addGaussianNoise(big, 200, 200, 6), TypeError);
  assert.throws(() => fx.gaussianBlur(new Uint8Array(5), 4, 4, 1), TypeError);
});

test('Feature: loupe-features, Property 31: Tracking_Error stays within 1.5 px RMS at blur 1.0, noise 6 and 30% vignette', async () => {
  const W = 1920;
  const H = 1080;
  const scenes = new Map();
  const sceneOf = (block) => {
    if (!scenes.has(block)) scenes.set(block, renderMarkerScene(W, H, block));
    return scenes.get(block);
  };
  const corners = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  await forAll(31003, (rng) => {
    const landscape = bool(rng);
    const width = landscape ? 960 : 540;
    const height = landscape ? 540 : 960;
    const block = int(rng, 0, BLOCK_COUNT - 1);
    const { H: Hm } = homography(rng, {
      sceneW: W, sceneH: H, width, height, solve: solveHomography,
      fill: landscape ? [0.6, 0.95] : [0.85, 1.0], tilt: 0.06, roll: 0.25,
    });
    return { width, height, block, Hm, seed: int(rng, 0, 1e9) };
  }, 100, ({ width, height, block, Hm, seed }) => {
    const frame = renderFrame({ scenePixels: sceneOf(block).pixels, sceneW: W, sceneH: H, H: Hm, width, height, samples: 2 });
    const gray = fx.applyRealisticEffects(frame.gray, width, height, { blur: 1.0, noise: 6, vignette: 0.3, seed });
    const found = detectMarkers(gray, width, height, blockIds(block));
    assert.ok(found.length >= 4, `only ${found.length} markers found`);
    const solved = solveHomography(markerCornerPairs(found, buildMarkerFrame(W, H, block)));
    assert.equal(solved.ok, true);
    let sum = 0;
    for (const c of corners) {
      const a = mapPoint(solved.H, c);
      const b = mapPoint(Hm, c);
      sum += (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
    }
    const rms = Math.sqrt(sum / 4);
    assert.ok(rms <= 1.5, `Tracking_Error ${rms.toFixed(3)} px`);
  });
});
