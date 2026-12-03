// Layer drawing: the layer follows the perspective to within 0.4 CSS px and stays sharp up close.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adaptiveLayerMesh, meshTriangleError, layerRegion, layerMesh, applyAffine, mapPoint, unmapPoint, homogeneousW,
  solveHomography, multiply3,
} from '../lib/index.js';
import { forAll, homography, float } from './rng.js';

const W = 1920;
const H = 1080;
const VIEW = { x0: 0, y0: 0, x1: 400, y1: 800 };

// A view of the scene on a 400 x 800 CSS px lens: from far away, or close up
// to a part of the screen, with strong perspective.
function lensView(rng) {
  const close = rng() < 0.5;
  const base = homography(rng, { sceneW: W, sceneH: H, width: 400, height: 800, solve: solveHomography, fill: [0.8, 1.0], tilt: 0.25, roll: 0.5 });
  if (!close) return { H: base.H, close };
  // Zoom 3x to 6x around where a point of the screen appears.
  const z = float(rng, 3, 6);
  const c = mapPoint(base.H, { x: float(rng, 300, 1620), y: float(rng, 200, 880) });
  return { H: multiply3([z, 0, c.x * (1 - z), 0, z, c.y * (1 - z), 0, 0, 1], base.H), close };
}

function inView(p, margin = 0) {
  return p.x >= VIEW.x0 - margin && p.x <= VIEW.x1 + margin && p.y >= VIEW.y0 - margin && p.y <= VIEW.y1 + margin;
}

test('Feature: loupe-core, Property 37: The adaptive mesh follows the perspective within 0.4 px where it is seen', async () => {
  await forAll(3701, lensView, 200, ({ H: Hm }, rng) => {
    const mesh = adaptiveLayerMesh(Hm, W, H, { view: VIEW, maxError: 0.4, maxDepth: 3 });
    assert.ok(mesh.length > 0);
    for (const t of mesh) {
      // Every vertex is in front of the camera and lands where H puts it.
      for (let i = 0; i < 3; i++) {
        assert.ok(homogeneousW(Hm, t.src[i]) > 0);
        const a = applyAffine(t.transform, t.src[i]);
        const b = mapPoint(Hm, t.src[i]);
        assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6);
      }
      // Cells outside the view are skipped: each cell's image reaches the view.
      const cellTris = mesh.filter((o) => o.cell === t.cell);
      const xs = cellTris.flatMap((o) => o.dst.map((p) => p.x));
      const ys = cellTris.flatMap((o) => o.dst.map((p) => p.y));
      assert.ok(!(Math.max(...xs) < -2 || Math.min(...xs) > 402 || Math.max(...ys) < -2 || Math.min(...ys) > 802), 'cell outside the view');
      // Below the depth limit, the measured error is within 0.4 px.
      assert.ok(meshTriangleError(Hm, t) <= t.error + 1e-12, 'the reported cell error covers its triangles');
      if (t.depth < 3) assert.ok(meshTriangleError(Hm, t) <= 0.4 + 1e-9, `error ${meshTriangleError(Hm, t).toFixed(3)} px at depth ${t.depth}`);
      // At random points of a visible triangle the error stays close to that bound.
      if (t.depth < 3) {
        const u = rng();
        const v = rng() * (1 - u);
        const p = {
          x: t.src[0].x + u * (t.src[1].x - t.src[0].x) + v * (t.src[2].x - t.src[0].x),
          y: t.src[0].y + u * (t.src[1].y - t.src[0].y) + v * (t.src[2].y - t.src[0].y),
        };
        const exact = mapPoint(Hm, p);
        if (inView(exact)) {
          const approx = applyAffine(t.transform, p);
          assert.ok(Math.hypot(exact.x - approx.x, exact.y - approx.y) <= 0.6, 'large error inside a triangle');
        }
      }
    }
  });
});

test('the adaptive mesh is more accurate than the fixed 12-cell grid on a strong perspective', () => {
  // Looking along the screen at a steep angle.
  const corners = [{ x: 60, y: 120 }, { x: 340, y: 60 }, { x: 390, y: 760 }, { x: 20, y: 640 }];
  const scene = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  const Hm = solveHomography(scene.map((from, i) => ({ from, to: corners[i] }))).H;
  const worst = (mesh) => Math.max(...mesh.map((t) => meshTriangleError(Hm, t)));
  const fixed = worst(layerMesh(Hm, W, H, 12));
  const adaptive = worst(adaptiveLayerMesh(Hm, W, H, { view: VIEW }));
  assert.ok(adaptive <= 0.4, `adaptive error ${adaptive.toFixed(3)} px`);
  assert.ok(adaptive < fixed, `fixed grid error ${fixed.toFixed(3)} px`);
});

test('points behind the camera are rejected', () => {
  // A plane seen so steeply that part of it lies behind the camera (w < 0).
  const Hm = [1, 0, 200, 0, 1, 400, 0, -0.0015, 1];
  const mesh = adaptiveLayerMesh(Hm, W, H, { view: VIEW, front: 1 });
  assert.ok(mesh.length > 0);
  for (const t of mesh) for (const p of t.src) assert.ok(homogeneousW(Hm, p) > 0);
  assert.ok(mesh.every((t) => t.src.every((p) => p.y < 1 / 0.0015)), 'no triangle crosses the horizon');
});

test('Feature: loupe-core, Property 38: The layer is drawn at screen sharpness for the part in view', async () => {
  await forAll(3801, lensView, 200, ({ H: Hm, close }) => {
    const dpr = 2;
    const region = layerRegion(Hm, W, H, VIEW, { dpr, maxPx: 2048 });
    assert.ok(region, 'some of the scene is in view');
    assert.ok(region.x >= 0 && region.y >= 0 && region.x + region.w <= W + 1e-6 && region.y + region.h <= H + 1e-6);
    // The centre of the view, if it looks at the scene, is inside the region.
    const centre = unmapPoint(Hm, { x: 200, y: 400 });
    if (centre.x >= 0 && centre.x <= W && centre.y >= 0 && centre.y <= H) {
      assert.ok(centre.x >= region.x - 1e-6 && centre.x <= region.x + region.w + 1e-6 && centre.y >= region.y - 1e-6 && centre.y <= region.y + region.h + 1e-6);
      // At the centre, one layer pixel is at most one device pixel, unless the 2048 px cap applies.
      const eps = 0.01;
      const a = mapPoint(Hm, centre);
      const b = mapPoint(Hm, { x: centre.x + eps, y: centre.y });
      const mag = (Math.hypot(b.x - a.x, b.y - a.y) / eps) * dpr;
      const capped = region.k >= 2048 / Math.max(region.w, region.h) - 1e-9;
      assert.ok(region.k >= mag * 0.999 || capped, `layer is blurry: ${region.k.toFixed(3)} < ${mag.toFixed(3)} px per unit`);
    }
    // Up close the layer is drawn finer than the old fixed 1024 px canvas.
    if (close) assert.ok(region.k > 1024 / W, 'sharper than before up close');
    assert.ok(Math.max(region.w, region.h) * region.k <= 2048 + 1e-6);
  });
});
