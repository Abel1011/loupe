// Tracking filter: the layer stops trembling while the phone is still and
// keeps up when the phone moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOneEuroFilter, createHomographyFilter, filterPoints, solveHomography, mapPoint, unmapPoint, multiply3 } from '../lib/index.js';
import { forAll, float, int, homography } from './rng.js';

// Normal noise from the seeded generator (Box-Muller).
function gaussian(rng) {
  const u = Math.max(rng(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

function std(values, mean) {
  return Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length);
}

// Frame times at a camera rate, with a little timing jitter.
function times(rng, fps, count) {
  const step = 1000 / fps;
  return Array.from({ length: count }, (_, i) => i * step + float(rng, -0.1, 0.1) * step);
}

test('Feature: loupe-core, Property 31: The tracking filter removes jitter when still and adds little lag when moving', async () => {
  await forAll(3101, (rng) => ({
    fps: int(rng, 24, 60),
    level: float(rng, 0, 960),
    noise: float(rng, 0.2, 1.0),
    speed: float(rng, 50, 1500) * (rng() < 0.5 ? -1 : 1),
    seed: int(rng, 1, 1e9),
  }), 200, ({ fps, level, noise, speed }, rng) => {
    // Still phone: detected positions tremble around one value.
    const still = createOneEuroFilter();
    const t1 = times(rng, fps, fps * 10);
    const input = [];
    const output = [];
    for (const t of t1) {
      const v = level + noise * gaussian(rng);
      input.push(v);
      output.push(still.filter(v, t));
    }
    const settled = output.slice(fps);
    const inStd = std(input.slice(fps), level);
    const outStd = std(settled, level);
    assert.ok(outStd < 0.6 * inStd, `jitter only reduced from ${inStd.toFixed(3)} to ${outStd.toFixed(3)} px`);

    // Moving phone: a steady motion is followed within 2 px after half a second.
    const moving = createOneEuroFilter();
    const t2 = times(rng, fps, fps * 2);
    for (const t of t2) {
      const truth = level + (speed * t) / 1000;
      const out = moving.filter(truth, t);
      if (t > 500) assert.ok(Math.abs(out - truth) <= 2, `lag ${Math.abs(out - truth).toFixed(2)} px at ${speed.toFixed(0)} px/s`);
    }
  });
});

test('after a pause the filter starts again at the new position', () => {
  const f = createOneEuroFilter();
  f.filter(100, 0);
  f.filter(100, 33);
  assert.equal(f.filter(400, 1000), 400, 'a 967 ms gap restarts the filter');
  f.reset();
  assert.equal(f.filter(10, 1050), 10, 'reset restarts the filter');
});

const W = 1920;
const H = 1080;
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];

const SIZE = { width: 540, height: 960 };

test('the homography filter keeps a steady view unchanged and smooths a trembling one', async () => {
  await forAll(3102, (rng) => homography(rng, { sceneW: W, sceneH: H, width: 540, height: 960, solve: solveHomography, fill: [0.85, 1] }).H, 100, (Htrue, rng) => {
    const steady = createHomographyFilter();
    let out;
    for (let i = 0; i < 30; i++) out = steady.filter(Htrue, i * 33, SIZE);
    for (const c of CORNERS) {
      const a = mapPoint(out, c);
      const b = mapPoint(Htrue, c);
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6);
    }
    // Detected corners tremble by about half a pixel.
    const trembling = createHomographyFilter();
    let inErr = 0;
    let outErr = 0;
    for (let i = 0; i < 300; i++) {
      const noisy = solveHomography(CORNERS.map((c) => {
        const p = mapPoint(Htrue, c);
        return { from: c, to: { x: p.x + 0.5 * gaussian(rng), y: p.y + 0.5 * gaussian(rng) } };
      })).H;
      const smoothed = trembling.filter(noisy, i * 33, SIZE);
      if (i < 30) continue;
      for (const c of CORNERS) {
        const t = mapPoint(Htrue, c);
        const n = mapPoint(noisy, c);
        const s = mapPoint(smoothed, c);
        inErr += (n.x - t.x) ** 2 + (n.y - t.y) ** 2;
        outErr += (s.x - t.x) ** 2 + (s.y - t.y) ** 2;
      }
    }
    assert.ok(outErr < 0.36 * inErr, `corner jitter not reduced enough (${Math.sqrt(outErr / inErr).toFixed(2)})`);
  });
});

test('Feature: loupe-core, Property 39: Smoothing on fixed image points follows a moving phone, also up close', async () => {
  await forAll(3901, (rng) => {
    const base = homography(rng, { sceneW: W, sceneH: H, width: 540, height: 960, solve: solveHomography, fill: [0.85, 1] }).H;
    // Up close the screen's corners are far outside the picture.
    const z = rng() < 0.5 ? 1 : float(rng, 3, 8);
    const c = mapPoint(base, { x: float(rng, 400, 1520), y: float(rng, 250, 830) });
    const H0 = multiply3([z, 0, c.x * (1 - z), 0, z, c.y * (1 - z), 0, 0, 1], base);
    const speed = float(rng, 50, 800);
    const angle = float(rng, 0, 2 * Math.PI);
    return { H0, vx: speed * Math.cos(angle), vy: speed * Math.sin(angle), fps: int(rng, 24, 60) };
  }, 200, ({ H0, vx, vy, fps }) => {
    const filter = createHomographyFilter();
    const points = filterPoints(SIZE.width, SIZE.height);
    for (let i = 0; i < fps * 1.5; i++) {
      const t = (i * 1000) / fps;
      // The picture slides steadily across the screen.
      const Ht = multiply3([1, 0, (vx * t) / 1000, 0, 1, (vy * t) / 1000, 0, 0, 1], H0);
      const out = filter.filter(Ht, t, SIZE);
      if (t < 500) continue;
      for (const p of points) {
        const s = unmapPoint(Ht, p); // where on the screen this image point looks now
        const q = mapPoint(out, s);
        assert.ok(Math.hypot(q.x - p.x, q.y - p.y) <= 2, `lag ${Math.hypot(q.x - p.x, q.y - p.y).toFixed(2)} px at ${Math.hypot(vx, vy).toFixed(0)} px/s`);
      }
    }
  });
});
