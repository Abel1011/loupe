// Pure lens logic: pairing marker corners, the tracking-lost rule, keeping each
// shown camera frame together with the homography computed from it, and the
// triangle mesh used to draw the layer in perspective on a 2D canvas.

import { blockRange } from './markers/frame.js';
import { mapPoint, multiply3 } from './geometry/homography.js';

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
