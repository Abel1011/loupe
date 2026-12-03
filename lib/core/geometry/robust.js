// Robust homography from markers: drop markers that do not fit, then refine
// the result by minimising the reprojection error (Gauss-Newton).

import { solveHomography, mapPoint, multiply3, invert3 } from './homography.js';

/**
 * A marker is an outlier while its reprojection error is over
 * max(minPx, sideFraction x its side length); at most maxDrops are dropped.
 */
export const OUTLIER_DEFAULTS = Object.freeze({ minPx: 2.5, sideFraction: 0.06, maxDrops: 3, refineSteps: 1 });

/** Sum of squared reprojection errors (picture pixels). */
export function reprojectionError(H, pairs) {
  let sum = 0;
  for (const { from, to } of pairs) {
    const p = mapPoint(H, from);
    sum += (p.x - to.x) ** 2 + (p.y - to.y) ** 2;
  }
  return sum;
}

// Similarity that centres points and scales their mean distance to sqrt(2).
function normaliser(points) {
  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= points.length;
  cy /= points.length;
  let d = 0;
  for (const p of points) d += Math.hypot(p.x - cx, p.y - cy);
  d /= points.length;
  const s = d > 1e-12 ? Math.SQRT2 / d : 1;
  return [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1];
}

// Solves A x = b for a small dense system (Gaussian elimination, partial pivoting).
function solveLinear(A, b, n) {
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[pivot][c])) pivot = r;
    if (Math.abs(M[pivot][c]) < 1e-14) return null;
    [M[c], M[pivot]] = [M[pivot], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

/**
 * Gauss-Newton steps on the reprojection error, in normalised coordinates so
 * the 8 unknowns are on similar scales. A step is kept only when it lowers the
 * error. Returns the refined homography (h22 = 1).
 */
export function refineHomography(H, pairs, steps = 1) {
  if (pairs.length < 4) return H;
  const Tf = normaliser(pairs.map((p) => p.from));
  const Tt = normaliser(pairs.map((p) => p.to));
  const TtInv = invert3(Tt);
  const TfInv = invert3(Tf);
  if (!TtInv || !TfInv) return H;
  const local = pairs.map(({ from, to }) => ({ from: mapPoint(Tf, from), to: mapPoint(Tt, to) }));
  let h = multiply3(multiply3(Tt, H), TfInv);
  h = h.map((v) => v / h[8]);
  let best = reprojectionError(h, local);
  for (let step = 0; step < steps; step++) {
    const JtJ = Array.from({ length: 8 }, () => new Array(8).fill(0));
    const Jtr = new Array(8).fill(0);
    for (const { from: { x, y }, to } of local) {
      const w = h[6] * x + h[7] * y + 1;
      const u = (h[0] * x + h[1] * y + h[2]) / w;
      const v = (h[3] * x + h[4] * y + h[5]) / w;
      const jx = [x / w, y / w, 1 / w, 0, 0, 0, (-x * u) / w, (-y * u) / w];
      const jy = [0, 0, 0, x / w, y / w, 1 / w, (-x * v) / w, (-y * v) / w];
      const rx = to.x - u;
      const ry = to.y - v;
      for (let i = 0; i < 8; i++) {
        Jtr[i] += jx[i] * rx + jy[i] * ry;
        for (let k = 0; k < 8; k++) JtJ[i][k] += jx[i] * jx[k] + jy[i] * jy[k];
      }
    }
    for (let i = 0; i < 8; i++) JtJ[i][i] *= 1 + 1e-9;
    const delta = solveLinear(JtJ, Jtr, 8);
    if (!delta) break;
    const candidate = [...h.slice(0, 8).map((v, i) => v + delta[i]), 1];
    const err = reprojectionError(candidate, local);
    if (!(err < best)) break;
    h = candidate;
    best = err;
  }
  const out = multiply3(multiply3(TtInv, h), Tf);
  return out.map((v) => v / out[8]);
}

/**
 * groups: [{ id, pairs: [{ from, to }] (a marker's 4 corners), side (px) }].
 * Fits all markers, then drops the marker that fits worst (relative to its
 * limit) while its error is over the limit, up to maxDrops times, keeping at
 * least one marker. Then refines with Gauss-Newton.
 * Returns { ok, H, used: [ids], dropped: [ids] } or { ok: false }.
 */
export function solveRobustHomography(groups, options = {}) {
  const o = { ...OUTLIER_DEFAULTS, ...options };
  let active = groups.slice();
  const dropped = [];
  let result = solveHomography(active.flatMap((g) => g.pairs));
  if (!result.ok) return { ok: false, reason: result.reason };
  for (let k = 0; k < o.maxDrops && active.length > 1; k++) {
    let worst = null;
    let worstRatio = 1;
    for (const g of active) {
      let err = 0;
      for (const { from, to } of g.pairs) {
        const p = mapPoint(result.H, from);
        err = Math.max(err, Math.hypot(p.x - to.x, p.y - to.y));
      }
      const ratio = err / Math.max(o.minPx, o.sideFraction * g.side);
      if (ratio > worstRatio) {
        worstRatio = ratio;
        worst = g;
      }
    }
    if (!worst) break;
    const rest = active.filter((g) => g !== worst);
    const next = solveHomography(rest.flatMap((g) => g.pairs));
    if (!next.ok) break;
    active = rest;
    dropped.push(worst.id);
    result = next;
  }
  const pairs = active.flatMap((g) => g.pairs);
  const H = refineHomography(result.H, pairs, o.refineSteps);
  return { ok: true, H, used: active.map((g) => g.id), dropped };
}
