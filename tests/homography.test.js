// Homography solver: how the lens turns matched marker corners into a perspective transform.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solveHomography, mapPoint, unmapPoint } from '../lib/index.js';
import { forAll, homography, float, int, point } from './rng.js';

const SCENE = { sceneW: 1920, sceneH: 1080 };

// A random plausible view of a 1920x1080 scene in a 960x540 or 540x960 picture.
function view(rng) {
  const landscape = rng() < 0.5;
  return homography(rng, {
    ...SCENE,
    width: landscape ? 960 : 540,
    height: landscape ? 540 : 960,
    solve: solveHomography,
    fill: [0.4, 1.2],
    tilt: 0.15,
    roll: 0.8,
  });
}

test('Feature: loupe-core, Property 13: Homography recovers exact pairs within 0.5 px', async () => {
  await forAll(3001, (rng) => {
    const { H } = view(rng);
    const n = int(rng, 4, 60);
    const points = Array.from({ length: n }, () => point(rng, 0, SCENE.sceneW, 0, SCENE.sceneH));
    return { H, points };
  }, 200, ({ H, points }) => {
    const pairs = points.map((p) => ({ from: p, to: mapPoint(H, p) }));
    const result = solveHomography(pairs);
    assert.equal(result.ok, true);
    for (const { from, to } of pairs) {
      const got = mapPoint(result.H, from);
      assert.ok(Math.hypot(got.x - to.x, got.y - to.y) <= 0.5, `error at (${from.x}, ${from.y})`);
    }
  });
});

test('Feature: loupe-core, Property 14: Map/unmap are mutual inverses', async () => {
  await forAll(3002, (rng) => ({ H: view(rng).H, p: point(rng, -200, 2100, -200, 1300) }), 300, ({ H, p }) => {
    const there = mapPoint(H, p);
    if (!Number.isFinite(there.x)) return; // the point maps to infinity
    const back = unmapPoint(H, there);
    assert.ok(Math.hypot(back.x - p.x, back.y - p.y) < 1e-6);
    const q = { x: there.x * 0.5 + 100, y: there.y * 0.5 + 50 };
    const qs = unmapPoint(H, q);
    if (!Number.isFinite(qs.x)) return;
    const q2 = mapPoint(H, qs);
    assert.ok(Math.hypot(q2.x - q.x, q2.y - q.y) < 1e-6);
  });
});

test('Feature: loupe-core, Property 15: Degenerate inputs report no homography', async () => {
  await forAll(3003, (rng) => {
    const kind = int(rng, 0, 2);
    const n = int(rng, 4, 20);
    const a = point(rng, 0, 1920, 0, 1080);
    const angle = float(rng, 0, Math.PI);
    const pts = Array.from({ length: n }, () => {
      if (kind === 0) return { ...a }; // all coincident
      const t = float(rng, -500, 500); // all on one line
      return { x: a.x + t * Math.cos(angle), y: a.y + t * Math.sin(angle) };
    });
    if (kind === 2) pts.length = 3; // too few pairs
    return pts.map((p) => ({ from: p, to: { x: p.x * 0.3 + float(rng, 0, 5), y: p.y * 0.2 + float(rng, 0, 5) } }));
  }, 200, (pairs) => {
    const result = solveHomography(pairs);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'degenerate');
  });
});
