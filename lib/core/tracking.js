// Pure lens logic: pairing marker corners, the tracking-lost rule, keeping each
// shown camera frame together with the homography computed from it, and the
// triangle mesh used to draw the layer in perspective on a 2D canvas.

import { blockRange } from './markers/frame.js';
import { mapPoint, multiply3, invert3, homogeneousW } from './geometry/homography.js';
import { solveRobustHomography } from './geometry/robust.js';

/** How long the last homography is kept when a frame finds no markers. */
export const HOLD_MS = 600;

/**
 * The homography of the joined screen from detected markers, robust to
 * markers that do not fit (see solveRobustHomography). Returns
 * { ok, H, used, dropped, ref } where ref is the centroid of the used markers
 * in scene coordinates (a point known to be in front of the camera).
 */
export function solveMarkerHomography(detected, frameMarkers, options) {
  const byId = new Map(frameMarkers.map((m) => [m.id, m]));
  const groups = [];
  for (const d of detected) {
    const m = byId.get(d.id);
    if (!m) continue;
    let side = 0;
    for (let i = 0; i < 4; i++) {
      const a = d.corners[i];
      const b = d.corners[(i + 1) % 4];
      side += Math.hypot(b.x - a.x, b.y - a.y) / 4;
    }
    groups.push({ id: d.id, side, pairs: m.corners.map((from, i) => ({ from, to: d.corners[i] })) });
  }
  if (!groups.length) return { ok: false, reason: 'no-markers' };
  const result = solveRobustHomography(groups, options);
  if (!result.ok) return result;
  let x = 0;
  let y = 0;
  let n = 0;
  for (const g of groups) {
    if (!result.used.includes(g.id)) continue;
    for (const p of g.pairs) {
      x += p.from.x;
      y += p.from.y;
      n++;
    }
  }
  return { ...result, ref: { x: x / n, y: y / n } };
}

/** How old the last good fit may be before the smoothing filter restarts. */
export const FILTER_RESET_MS = 250;

/**
 * Keeps tracking through short losses: when a frame gives no homography,
 * update() returns the last one for up to holdMs, so the layer stays and the
 * current gesture goes on. Returns { H, held, lost, extra, resetFilter }:
 * resetFilter is true once the last good fit is older than filterResetMs, so
 * the smoothing filter carries on through a brief miss and restarts after a
 * longer one.
 */
export function createTrackingHold({ holdMs = HOLD_MS, filterResetMs = FILTER_RESET_MS } = {}) {
  let last = null;
  return {
    update(H, tMs, extra = null) {
      if (H) {
        last = { H, t: tMs, extra };
        return { H, held: false, lost: false, extra, resetFilter: false };
      }
      if (last && tMs - last.t <= holdMs) {
        return { H: last.H, held: true, lost: false, extra: last.extra, resetFilter: tMs - last.t > filterResetMs };
      }
      last = null;
      return { H: null, held: false, lost: true, extra: null, resetFilter: true };
    },
    reset() {
      last = null;
    },
  };
}

/**
 * Turns a homography into the detection picture (detW x detH) into one for
 * the full camera picture (picW x picH) the detection picture was reduced from.
 */
export function scaleHomography(H, detW, detH, picW, picH) {
  return multiply3([picW / detW, 0, 0, 0, picH / detH, 0, 0, 0, 1], H);
}

/**
 * Point pairs from scene corners to detected picture corners, for every
 * detected marker that belongs to the frame. Detected corners are already in
 * the marker's own order (top-left first), so corner i pairs with corner i.
 */
export function markerCornerPairs(detected, frameMarkers) {
  const byId = new Map(frameMarkers.map((m) => [m.id, m]));
  const pairs = [];
  for (const d of detected) {
    const m = byId.get(d.id);
    if (!m) continue;
    for (let i = 0; i < 4; i++) pairs.push({ from: m.corners[i], to: d.corners[i], id: d.id });
  }
  return pairs;
}

/** Markers of the joined block among the detected ones. */
export function markersInBlock(detected, block) {
  if (block === null || block === undefined) return [];
  const { start, end } = blockRange(block);
  return detected.filter((d) => d.id >= start && d.id < end);
}

/**
 * True when tracking is lost: no block is known yet, or fewer markers of the
 * block were detected than needed. One marker gives the 4 corners a
 * homography needs, so the default minimum is 1.
 */
export function isTrackingLost(detected, block, minMarkers = 1) {
  if (block === null || block === undefined) return true;
  return markersInBlock(detected, block).length < minMarkers;
}

/**
 * Keeps the shown frame and its homography together. A frame is offered when
 * the camera delivers it; it is accepted only when no detection is running.
 * When detection of that frame finishes, the frame and its homography become
 * the current pair together. Frames that arrive while detection runs are
 * dropped, so the picture never moves ahead of its layer.
 */
export function createFramePairing() {
  let pending = null;
  let current = null;
  return {
    get busy() {
      return pending !== null;
    },
    /** Offers a frame { index, ... }. Returns true when detection should start on it. */
    offer(frame) {
      if (pending) return false;
      pending = frame;
      return true;
    },
    /** Finishes detection of the pending frame with its homography (or null when lost). */
    finish(index, H) {
      if (!pending || pending.index !== index) throw new Error(`No pending frame ${index}`);
      current = { index, frame: pending, H };
      pending = null;
      return current;
    },
    /** The last analysed frame with the homography computed from it, or null. */
    current() {
      return current;
    },
  };
}

// Affine transform [a, b, c, d, e, f] (canvas setTransform order) that maps
// the three source points onto the three destination points:
// x' = a x + c y + e, y' = b x + d y + f.
export function affineFromTriangles(src, dst) {
  const [p0, p1, p2] = src;
  const [q0, q1, q2] = dst;
  const ux = p1.x - p0.x;
  const uy = p1.y - p0.y;
  const vx = p2.x - p0.x;
  const vy = p2.y - p0.y;
  const det = ux * vy - vx * uy;
  if (Math.abs(det) < 1e-12) return null;
  const sx = q1.x - q0.x;
  const sy = q1.y - q0.y;
  const tx = q2.x - q0.x;
  const ty = q2.y - q0.y;
  const a = (sx * vy - tx * uy) / det;
  const c = (tx * ux - sx * vx) / det;
  const b = (sy * vy - ty * uy) / det;
  const d = (ty * ux - sy * vx) / det;
  const e = q0.x - a * p0.x - c * p0.y;
  const f = q0.y - b * p0.x - d * p0.y;
  return [a, b, c, d, e, f];
}

/** Applies an affine transform in canvas setTransform order. */
export function applyAffine(m, p) {
  return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
}

/**
 * Splits the scene into a grid of triangles, each with the affine transform
 * that maps it through H. A 2D canvas can only draw affine transforms, so the
 * lens draws the layer triangle by triangle.
 * Returns [{ src: [p0, p1, p2], dst: [q0, q1, q2], transform }].
 */
export function layerMesh(H, sceneW, sceneH, cells = 16) {
  const cols = Math.max(1, Math.round(cells));
  const rows = Math.max(1, Math.round((cells * sceneH) / sceneW));
  const grid = [];
  for (let j = 0; j <= rows; j++) {
    const row = [];
    for (let i = 0; i <= cols; i++) {
      const p = { x: (i * sceneW) / cols, y: (j * sceneH) / rows };
      row.push({ p, q: mapPoint(H, p) });
    }
    grid.push(row);
  }
  const triangles = [];
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = grid[j][i];
      const b = grid[j][i + 1];
      const c = grid[j + 1][i + 1];
      const d = grid[j + 1][i];
      for (const tri of [[a, b, c], [a, c, d]]) {
        const src = tri.map((v) => v.p);
        const dst = tri.map((v) => v.q);
        if (!dst.every((q) => Number.isFinite(q.x) && Number.isFinite(q.y))) continue;
        const transform = affineFromTriangles(src, dst);
        if (transform) triangles.push({ src, dst, transform });
      }
    }
  }
  return triangles;
}

/** Error estimate of drawing triangles with affine transforms instead of H: max over edge midpoints and centroids. */
function triangleError(H, tri) {
  const [p0, p1, p2] = tri.src;
  let worst = 0;
  for (const p of [
    { x: (p0.x + p1.x) / 2, y: (p0.y + p1.y) / 2 },
    { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 },
    { x: (p2.x + p0.x) / 2, y: (p2.y + p0.y) / 2 },
    { x: (p0.x + p1.x + p2.x) / 3, y: (p0.y + p1.y + p2.y) / 3 },
  ]) {
    const exact = mapPoint(H, p);
    const approx = applyAffine(tri.transform, p);
    worst = Math.max(worst, Math.hypot(exact.x - approx.x, exact.y - approx.y));
  }
  return worst;
}

/** Exported for tests: the error measure the adaptive mesh uses for one triangle. */
export function meshTriangleError(H, tri) {
  return triangleError(H, tri);
}

/**
 * A mesh that follows the perspective closely where it matters. The scene
 * starts as a grid of `cells` along its longer side. A cell is split in four
 * while its error (edge midpoints and centroids, in output pixels) is over
 * maxError, up to maxDepth times. Cells whose image lies outside `view`
 * ({ x0, y0, x1, y1 }) are skipped, and cells with any corner behind the
 * camera are split or dropped (`front` is the sign of homogeneousW for points
 * in front of the camera).
 * Returns [{ src, dst, transform, depth, error, cell }]; the two triangles of a cell share `cell`.
 */
export function adaptiveLayerMesh(H, sceneW, sceneH, { maxError = 0.4, maxDepth = 3, cells = 8, view = null, front = 1, margin = 2 } = {}) {
  const long = Math.max(sceneW, sceneH);
  const size = long / Math.max(1, Math.round(cells));
  const cols = Math.max(1, Math.round(sceneW / size));
  const rows = Math.max(1, Math.round(sceneH / size));
  const out = [];
  const outside = (q) => {
    if (!view) return false;
    const xs = q.map((p) => p.x);
    const ys = q.map((p) => p.y);
    return Math.max(...xs) < view.x0 - margin || Math.min(...xs) > view.x1 + margin
      || Math.max(...ys) < view.y0 - margin || Math.min(...ys) > view.y1 + margin;
  };
  const cell = (x0, y0, x1, y1, depth) => {
    const c = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    const behind = c.filter((p) => homogeneousW(H, p) * front <= 1e-12).length;
    const split = () => {
      const mx = (x0 + x1) / 2;
      const my = (y0 + y1) / 2;
      cell(x0, y0, mx, my, depth + 1);
      cell(mx, y0, x1, my, depth + 1);
      cell(mx, my, x1, y1, depth + 1);
      cell(x0, my, mx, y1, depth + 1);
    };
    if (behind === 4) return;
    if (behind > 0) {
      if (depth < maxDepth) split();
      return;
    }
    const q = c.map((p) => mapPoint(H, p));
    if (outside(q)) return;
    const tris = [];
    for (const [a, b, d] of [[0, 1, 2], [0, 2, 3]]) {
      const transform = affineFromTriangles([c[a], c[b], c[d]], [q[a], q[b], q[d]]);
      if (transform) tris.push({ src: [c[a], c[b], c[d]], dst: [q[a], q[b], q[d]], transform });
    }
    const error = Math.max(0, ...tris.map((t) => triangleError(H, t)));
    if (error > maxError && depth < maxDepth) {
      split();
      return;
    }
    const id = out.length;
    for (const t of tris) out.push({ ...t, depth, error, cell: id });
  };
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      cell((i * sceneW) / cols, (j * sceneH) / rows, ((i + 1) * sceneW) / cols, ((j + 1) * sceneH) / rows, 0);
    }
  }
  return out;
}

/**
 * The part of the scene the view shows, and the resolution to draw the layer
 * at so it stays sharp: { x, y, w, h, k } with k layer pixels per scene unit,
 * at least the largest magnification in the region times dpr, unless that
 * would need more than maxPx pixels along the longer side. Returns null when
 * the view shows no part of the scene.
 */
export function layerRegion(H, sceneW, sceneH, view, { maxPx = 2048, dpr = 1, front = 1 } = {}) {
  const inv = invert3(H);
  if (!inv) return null;
  const corners = [
    { x: view.x0, y: view.y0 }, { x: view.x1, y: view.y0 },
    { x: view.x1, y: view.y1 }, { x: view.x0, y: view.y1 },
  ].map((p) => mapPoint(inv, p));
  const allInFront = corners.every((s) => Number.isFinite(s.x) && homogeneousW(H, s) * front > 0);
  let x0 = 0;
  let y0 = 0;
  let x1 = sceneW;
  let y1 = sceneH;
  if (allInFront) {
    // The view rectangle maps to a convex quad on the screen plane.
    x0 = Math.max(0, Math.min(...corners.map((s) => s.x)));
    y0 = Math.max(0, Math.min(...corners.map((s) => s.y)));
    x1 = Math.min(sceneW, Math.max(...corners.map((s) => s.x)));
    y1 = Math.min(sceneH, Math.max(...corners.map((s) => s.y)));
    if (x1 <= x0 || y1 <= y0) return null;
  }
  // Largest magnification (output px per scene unit) over the region's corners and centre.
  let mag = 0;
  const eps = Math.max(1e-3, (x1 - x0 + y1 - y0) * 1e-4);
  for (const p of [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }]) {
    if (homogeneousW(H, p) * front <= 0) continue;
    const a = mapPoint(H, p);
    const bx = mapPoint(H, { x: p.x + eps, y: p.y });
    const by = mapPoint(H, { x: p.x, y: p.y + eps });
    const m = Math.max(Math.hypot(bx.x - a.x, bx.y - a.y), Math.hypot(by.x - a.x, by.y - a.y)) / eps;
    if (Number.isFinite(m)) mag = Math.max(mag, m);
  }
  const w = x1 - x0;
  const h = y1 - y0;
  const k = Math.max(1e-3, Math.min(mag * dpr, maxPx / Math.max(w, h)));
  return { x: x0, y: y0, w, h, k };
}

/**
 * The part of the layer canvas a mesh triangle needs, in layer pixels:
 * { sx, sy, sw, sh }, or null when the triangle lies outside the canvas.
 * The layer pixel of scene point p is (k (p.x - region.x), k (p.y - region.y)).
 * The rectangle covers the triangle plus a margin for the small growth the
 * lens gives each triangle (growCss CSS pixels) to hide seams.
 */
export function layerSourceRect(tri, region, canvasW, canvasH, growCss = 0.6) {
  const { x: rx, y: ry, k } = region;
  const us = tri.src.map((p) => k * (p.x - rx));
  const vs = tri.src.map((p) => k * (p.y - ry));
  const [a, b, c, d] = tri.transform;
  const cssPerUnit = Math.sqrt(Math.abs(a * d - b * c)) || 1;
  const pad = Math.ceil((growCss * k) / cssPerUnit) + 1;
  const x0 = Math.max(0, Math.floor(Math.min(...us)) - pad);
  const y0 = Math.max(0, Math.floor(Math.min(...vs)) - pad);
  const x1 = Math.min(canvasW, Math.ceil(Math.max(...us)) + pad);
  const y1 = Math.min(canvasH, Math.ceil(Math.max(...vs)) + pad);
  if (x1 <= x0 || y1 <= y0) return null;
  return { sx: x0, sy: y0, sw: x1 - x0, sh: y1 - y0 };
}

/** The mesh triangle whose scene triangle contains p, or null. */
export function meshTriangleAt(mesh, p) {
  for (const t of mesh) {
    const [a, b, c] = t.src;
    const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    const l1 = ((b.y - c.y) * (p.x - c.x) + (c.x - b.x) * (p.y - c.y)) / d;
    const l2 = ((c.y - a.y) * (p.x - c.x) + (a.x - c.x) * (p.y - c.y)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) return t;
  }
  return null;
}
