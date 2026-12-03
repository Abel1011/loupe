// Hamming matching of BRIEF descriptors and the robust Homography fit of
// Picture_Tracking (design §15): RANSAC with 4-point solves, a normalised DLT
// least-squares refinement and Gauss–Newton steps on the reprojection error.
// Pure: typed arrays and plain numbers, no browser globals.
//
// A match set keeps scene points (`sx`, `sy`) and picture points (`dx`, `dy`)
// plus Hartley-normalised copies; every fit works on the normalised copies
// and the result is turned back into a pixel Homography (scene → picture,
// row-major, H[8] = 1) by `denormalize`.

import { DESCRIPTOR_WORDS } from './brief.js';

/** POPCOUNT16[v] is the number of set bits of the 16-bit value v. */
export const POPCOUNT16 = (() => {
  const t = new Uint8Array(65536);
  for (let i = 1; i < 65536; i++) t[i] = (i & 1) + t[i >> 1];
  return t;
})();

/** Matches need a Hamming distance of at most this many bits (of 256). */
export const MAX_HAMMING = 64;
/** The best match must be below this share of the second best. */
export const RATIO = 0.8;

/** Hamming distance between descriptor `ia` of `a` and descriptor `ib` of `b` (Uint16Array, 16 words each). */
export function hammingDistance(a, ia, b, ib) {
  const P = POPCOUNT16;
  const oa = ia * DESCRIPTOR_WORDS;
  const ob = ib * DESCRIPTOR_WORDS;
  let d = 0;
  for (let k = 0; k < DESCRIPTOR_WORDS; k++) d += P[a[oa + k] ^ b[ob + k]];
  return d;
}

/**
 * For each query descriptor `queryIdx[k]` of `query`, the best of the
 * `trainCount` descriptors of `train` by Hamming distance, kept when it is at
 * most `maxDistance` and below `ratio` times the second best. Writes the train
 * index (or −1) to outTrain[k] and the distance to outDist[k]; returns the
 * number of matches kept.
 */
export function matchDescriptors(query, queryIdx, queryCount, train, trainCount, outTrain, outDist, { maxDistance = MAX_HAMMING, ratio = RATIO } = {}) {
  const P = POPCOUNT16;
  // Distances at or above this cannot be a kept best nor reject one.
  const relevant = Math.ceil(maxDistance / ratio) + 1;
  let kept = 0;
  for (let k = 0; k < queryCount; k++) {
    const q = queryIdx[k] * DESCRIPTOR_WORDS;
    const q0 = query[q], q1 = query[q + 1], q2 = query[q + 2], q3 = query[q + 3];
    const q4 = query[q + 4], q5 = query[q + 5], q6 = query[q + 6], q7 = query[q + 7];
    const q8 = query[q + 8], q9 = query[q + 9], q10 = query[q + 10], q11 = query[q + 11];
    const q12 = query[q + 12], q13 = query[q + 13], q14 = query[q + 14], q15 = query[q + 15];
    let best = relevant;
    let second = relevant;
    let bi = -1;
    for (let t = 0, o = 0; t < trainCount; t++, o += DESCRIPTOR_WORDS) {
      let d = P[q0 ^ train[o]] + P[q1 ^ train[o + 1]] + P[q2 ^ train[o + 2]] + P[q3 ^ train[o + 3]]
        + P[q4 ^ train[o + 4]] + P[q5 ^ train[o + 5]] + P[q6 ^ train[o + 6]] + P[q7 ^ train[o + 7]];
      if (d >= second) continue;
      d += P[q8 ^ train[o + 8]] + P[q9 ^ train[o + 9]] + P[q10 ^ train[o + 10]] + P[q11 ^ train[o + 11]];
      if (d >= second) continue;
      d += P[q12 ^ train[o + 12]] + P[q13 ^ train[o + 13]] + P[q14 ^ train[o + 14]] + P[q15 ^ train[o + 15]];
      if (d < best) {
        second = best;
        best = d;
        bi = t;
      } else if (d < second) {
        second = d;
      }
    }
    if (bi >= 0 && best <= maxDistance && best < ratio * second) {
      outTrain[k] = bi;
      outDist[k] = best;
      kept++;
    } else {
      outTrain[k] = -1;
      outDist[k] = best;
    }
  }
  return kept;
}

// ---- match sets ----------------------------------------------------------------

/** A set of scene → picture point matches with room for `capacity`. */
export function createMatchSet(capacity) {
  const f = () => new Float64Array(capacity);
  return {
    capacity, count: 0,
    sx: f(), sy: f(), dx: f(), dy: f(),
    nsx: f(), nsy: f(), ndx: f(), ndy: f(),
    err: f(), inlier: new Uint8Array(capacity),
    a: new Int32Array(capacity), b: new Int32Array(capacity), dist: new Int32Array(capacity),
    // Normalisation: scene x_n = s1 (x − c1x); picture x_n = s2 (x − c2x).
    s1: 1, c1x: 0, c1y: 0, s2: 1, c2x: 0, c2y: 0,
  };
}

/** Adds a match; returns false when the set is full. */
export function addMatch(m, sx, sy, dx, dy, a = -1, b = -1, dist = 0) {
  if (m.count >= m.capacity) return false;
  const i = m.count++;
  m.sx[i] = sx;
  m.sy[i] = sy;
  m.dx[i] = dx;
  m.dy[i] = dy;
  m.a[i] = a;
  m.b[i] = b;
  m.dist[i] = dist;
  m.inlier[i] = 0;
  return true;
}

/** Fills the normalised copies: each side moved to its centroid and scaled to a mean distance of √2. */
export function normalizeMatches(m) {
  const n = m.count;
  let c1x = 0, c1y = 0, c2x = 0, c2y = 0;
  for (let i = 0; i < n; i++) {
    c1x += m.sx[i];
    c1y += m.sy[i];
    c2x += m.dx[i];
    c2y += m.dy[i];
  }
  c1x /= n || 1;
  c1y /= n || 1;
  c2x /= n || 1;
  c2y /= n || 1;
  let d1 = 0, d2 = 0;
  for (let i = 0; i < n; i++) {
    d1 += Math.hypot(m.sx[i] - c1x, m.sy[i] - c1y);
    d2 += Math.hypot(m.dx[i] - c2x, m.dy[i] - c2y);
  }
  d1 /= n || 1;
  d2 /= n || 1;
  const s1 = d1 > 1e-12 ? Math.SQRT2 / d1 : 1;
  const s2 = d2 > 1e-12 ? Math.SQRT2 / d2 : 1;
  for (let i = 0; i < n; i++) {
    m.nsx[i] = s1 * (m.sx[i] - c1x);
    m.nsy[i] = s1 * (m.sy[i] - c1y);
    m.ndx[i] = s2 * (m.dx[i] - c2x);
    m.ndy[i] = s2 * (m.dy[i] - c2y);
  }
  m.s1 = s1;
  m.c1x = c1x;
  m.c1y = c1y;
  m.s2 = s2;
  m.c2x = c2x;
  m.c2y = c2y;
}

const T9 = new Float64Array(9);
const IDX4 = new Int32Array(4);
const ROW9 = new Float64Array(9);

function scaleTo1(H) {
  const s = H[8];
  if (Math.abs(s) < 1e-15) return false;
  for (let k = 0; k < 9; k++) H[k] /= s;
  return true;
}

/** Pixel Homography `H` → the normalised one of the set, into `out`. Returns false when it cannot be scaled. */
export function normalizeHomography(m, H, out) {
  // Hn = T2 · H · T1⁻¹, T1⁻¹ = [1/s1 0 c1x; 0 1/s1 c1y; 0 0 1], T2 = [s2 0 −s2 c2x; 0 s2 −s2 c2y; 0 0 1].
  const i1 = 1 / m.s1;
  const a = T9;
  // B = H · T1⁻¹
  for (let r = 0; r < 3; r++) {
    const h0 = H[r * 3], h1 = H[r * 3 + 1], h2 = H[r * 3 + 2];
    a[r * 3] = h0 * i1;
    a[r * 3 + 1] = h1 * i1;
    a[r * 3 + 2] = h0 * m.c1x + h1 * m.c1y + h2;
  }
  for (let c = 0; c < 3; c++) {
    out[c] = m.s2 * (a[c] - m.c2x * a[6 + c]);
    out[3 + c] = m.s2 * (a[3 + c] - m.c2y * a[6 + c]);
    out[6 + c] = a[6 + c];
  }
  return scaleTo1(out);
}

/** The normalised Homography `Hn` of the set → a pixel Homography (scene → picture, H[8] = 1), into `out`. */
export function denormalize(m, Hn, out) {
  // H = T2⁻¹ · Hn · T1, T2⁻¹ = [1/s2 0 c2x; 0 1/s2 c2y; 0 0 1], T1 = [s1 0 −s1 c1x; 0 s1 −s1 c1y; 0 0 1].
  const i2 = 1 / m.s2;
  const b = T9;
  for (let c = 0; c < 3; c++) {
    b[c] = i2 * Hn[c] + m.c2x * Hn[6 + c];
    b[3 + c] = i2 * Hn[3 + c] + m.c2y * Hn[6 + c];
    b[6 + c] = Hn[6 + c];
  }
  for (let r = 0; r < 3; r++) {
    const b0 = b[r * 3], b1 = b[r * 3 + 1], b2 = b[r * 3 + 2];
    out[r * 3] = b0 * m.s1;
    out[r * 3 + 1] = b1 * m.s1;
    out[r * 3 + 2] = b2 - m.s1 * (b0 * m.c1x + b1 * m.c1y);
  }
  return scaleTo1(out);
}

// ---- linear algebra --------------------------------------------------------------

/** Solves the n × n system in the augmented n × (n + 1) matrix `A` in place; x into `out`. False when singular. */
export function solveLinear(A, n, out) {
  const cols = n + 1;
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let best = Math.abs(A[col * cols + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(A[r * cols + col]);
      if (v > best) {
        best = v;
        pivot = r;
      }
    }
    if (!(best > 1e-14)) return false;
    if (pivot !== col) {
      for (let k = col; k < cols; k++) {
        const t = A[col * cols + k];
        A[col * cols + k] = A[pivot * cols + k];
        A[pivot * cols + k] = t;
      }
    }
    const inv = 1 / A[col * cols + col];
    for (let r = col + 1; r < n; r++) {
      const f = A[r * cols + col] * inv;
      if (f === 0) continue;
      for (let k = col; k < cols; k++) A[r * cols + k] -= f * A[col * cols + k];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = A[r * cols + n];
    for (let k = r + 1; k < n; k++) s -= A[r * cols + k] * out[k];
    out[r] = s / A[r * cols + r];
    if (!Number.isFinite(out[r])) return false;
  }
  return true;
}

const A8 = new Float64Array(72);
const X8 = new Float64Array(8);

/** The exact Homography through the four normalised matches i, j, k, l, into `out` (H[8] = 1). */
export function solveFour(m, i, j, k, l, out) {
  const idx = IDX4;
  idx[0] = i;
  idx[1] = j;
  idx[2] = k;
  idx[3] = l;
  A8.fill(0);
  for (let p = 0; p < 4; p++) {
    const q = idx[p];
    const x = m.nsx[q], y = m.nsy[q], u = m.ndx[q], v = m.ndy[q];
    let r = (2 * p) * 9;
    A8[r] = x; A8[r + 1] = y; A8[r + 2] = 1; A8[r + 6] = -x * u; A8[r + 7] = -y * u; A8[r + 8] = u;
    r += 9;
    A8[r + 3] = x; A8[r + 4] = y; A8[r + 5] = 1; A8[r + 6] = -x * v; A8[r + 7] = -y * v; A8[r + 8] = v;
  }
  if (!solveLinear(A8, 8, X8)) return false;
  for (let p = 0; p < 8; p++) out[p] = X8[p];
  out[8] = 1;
  return true;
}

/**
 * Marks the inliers of the normalised Homography `Hn`: matches whose
 * reprojection error is below `threshold` picture pixels. Stores each error
 * in pixels in `m.err`. Returns the inlier count.
 */
export function markInliers(m, Hn, threshold) {
  const t2 = (threshold * m.s2) ** 2;
  const inv = 1 / m.s2;
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = Hn;
  let count = 0;
  for (let i = 0, n = m.count; i < n; i++) {
    const x = m.nsx[i], y = m.nsy[i];
    const w = h6 * x + h7 * y + h8;
    if (w <= 1e-12) {
      m.inlier[i] = 0;
      m.err[i] = Infinity;
      continue;
    }
    const ex = (h0 * x + h1 * y + h2) / w - m.ndx[i];
    const ey = (h3 * x + h4 * y + h5) / w - m.ndy[i];
    const e2 = ex * ex + ey * ey;
    m.err[i] = Math.sqrt(e2) * inv;
    if (e2 < t2) {
      m.inlier[i] = 1;
      count++;
    } else {
      m.inlier[i] = 0;
    }
  }
  return count;
}

// MSAC cost of a hypothesis (sum of truncated squared errors) and its inlier count.
let lastCount = 0;
function msacCost(m, H, t2) {
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
  let cost = 0;
  let count = 0;
  for (let i = 0, n = m.count; i < n; i++) {
    const x = m.nsx[i], y = m.nsy[i];
    const w = h6 * x + h7 * y + h8;
    if (w <= 1e-12) {
      cost += t2;
      continue;
    }
    const ex = (h0 * x + h1 * y + h2) / w - m.ndx[i];
    const ey = (h3 * x + h4 * y + h5) / w - m.ndy[i];
    const e2 = ex * ex + ey * ey;
    if (e2 < t2) {
      cost += e2;
      count++;
    } else {
      cost += t2;
    }
  }
  lastCount = count;
  return cost;
}

// Signed area of the triangle a, b, c of the normalised scene or picture points.
function cross(xs, ys, a, b, c) {
  return (xs[b] - xs[a]) * (ys[c] - ys[a]) - (ys[b] - ys[a]) * (xs[c] - xs[a]);
}

// A sample can give a Homography of a screen seen from the front: no three of
// its points on a line, and every triangle keeps its turning direction.
function goodSample(m, i, j, k, l) {
  const T = [i, j, k, j, k, l, i, k, l, i, j, l];
  for (let t = 0; t < 12; t += 3) {
    const a = cross(m.nsx, m.nsy, T[t], T[t + 1], T[t + 2]);
    const b = cross(m.ndx, m.ndy, T[t], T[t + 1], T[t + 2]);
    if (Math.abs(a) < 1e-3 || Math.abs(b) < 1e-3 || a * b <= 0) return false;
  }
  return true;
}

/** xorshift32 state for RANSAC samples, reset per fit so results repeat. */
export function createSampler(seed = 0x9e3779b9) {
  let s = seed >>> 0 || 1;
  return {
    reset(next = seed) {
      s = next >>> 0 || 1;
    },
    below(n) {
      s ^= s << 13;
      s >>>= 0;
      s ^= s >>> 17;
      s ^= s << 5;
      s >>>= 0;
      return s % n;
    },
  };
}

const HYP = new Float64Array(9);

/**
 * RANSAC on the normalised matches of `m`. Tries `prior` (a normalised
 * Homography or null) first, then random 4-point samples, at most
 * `maxIterations`, stopping early once `confidence` is reached. Scores with
 * MSAC at `threshold` picture pixels. Writes the best normalised Homography
 * to `out`, marks its inliers and returns their count (0 when none was found).
 */
export function ransac(m, { prior = null, maxIterations, threshold, confidence = 0.99, sampler }, out) {
  const n = m.count;
  const t2 = (threshold * m.s2) ** 2;
  let bestCost = Infinity;
  let bestCount = 0;
  if (prior) {
    bestCost = msacCost(m, prior, t2);
    bestCount = lastCount;
    for (let k = 0; k < 9; k++) out[k] = prior[k];
  }
  if (n < 4) return bestCount > 0 ? markInliers(m, out, threshold) : 0;
  let limit = maxIterations;
  const logFail = Math.log(1 - confidence);
  const update = () => {
    const w = bestCount / n;
    const p = w ** 4;
    if (p >= 1) limit = 0;
    else if (p > 0) limit = Math.min(limit, Math.ceil(logFail / Math.log(1 - p)));
  };
  if (bestCount > 0) update();
  let draws = 0;
  for (let it = 0; it < limit && draws < maxIterations * 20; draws++) {
    const i = sampler.below(n);
    const j = sampler.below(n);
    const k = sampler.below(n);
    const l = sampler.below(n);
    if (i === j || i === k || i === l || j === k || j === l || k === l) continue;
    it++;
    if (!goodSample(m, i, j, k, l)) continue;
    if (!solveFour(m, i, j, k, l, HYP)) continue;
    const cost = msacCost(m, HYP, t2);
    if (cost < bestCost) {
      bestCost = cost;
      bestCount = lastCount;
      for (let q = 0; q < 9; q++) out[q] = HYP[q];
      update();
    }
  }
  if (bestCost === Infinity) return 0;
  return markInliers(m, out, threshold);
}

/** Least-squares Homography (normalised DLT with H[8] = 1) through the inliers of `m`, into `Hn`. */
export function fitInliers(m, Hn) {
  A8.fill(0);
  let used = 0;
  const row = ROW9;
  const addRow = () => {
    for (let r = 0; r < 8; r++) {
      const v = row[r];
      if (v === 0) continue;
      for (let c = r; c < 9; c++) A8[r * 9 + c] += v * row[c];
    }
  };
  for (let i = 0, n = m.count; i < n; i++) {
    if (!m.inlier[i]) continue;
    used++;
    const x = m.nsx[i], y = m.nsy[i], u = m.ndx[i], v = m.ndy[i];
    row.fill(0);
    row[0] = x; row[1] = y; row[2] = 1; row[6] = -x * u; row[7] = -y * u; row[8] = u;
    addRow();
    row.fill(0);
    row[3] = x; row[4] = y; row[5] = 1; row[6] = -x * v; row[7] = -y * v; row[8] = v;
    addRow();
  }
  if (used < 4) return false;
  for (let r = 0; r < 8; r++) for (let c = 0; c < r; c++) A8[r * 9 + c] = A8[c * 9 + r];
  if (!solveLinear(A8, 8, X8)) return false;
  for (let p = 0; p < 8; p++) Hn[p] = X8[p];
  Hn[8] = 1;
  return true;
}

const J = new Float64Array(8);

/** Gauss–Newton steps on the reprojection error of the inliers of `m`, refining the normalised `Hn` in place. */
export function gaussNewton(m, Hn, steps = 2) {
  for (let step = 0; step < steps; step++) {
    A8.fill(0);
    let used = 0;
    const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = Hn;
    for (let i = 0, n = m.count; i < n; i++) {
      if (!m.inlier[i]) continue;
      const x = m.nsx[i], y = m.nsy[i];
      const w = h6 * x + h7 * y + h8;
      if (w <= 1e-12) continue;
      used++;
      const iw = 1 / w;
      const u = (h0 * x + h1 * y + h2) * iw;
      const v = (h3 * x + h4 * y + h5) * iw;
      const ru = u - m.ndx[i];
      const rv = v - m.ndy[i];
      // Row for u.
      J.fill(0);
      J[0] = x * iw; J[1] = y * iw; J[2] = iw; J[6] = -u * x * iw; J[7] = -u * y * iw;
      for (let r = 0; r < 8; r++) {
        const jr = J[r];
        if (jr === 0) continue;
        for (let c = r; c < 8; c++) A8[r * 9 + c] += jr * J[c];
        A8[r * 9 + 8] -= jr * ru;
      }
      // Row for v.
      J.fill(0);
      J[3] = x * iw; J[4] = y * iw; J[5] = iw; J[6] = -v * x * iw; J[7] = -v * y * iw;
      for (let r = 0; r < 8; r++) {
        const jr = J[r];
        if (jr === 0) continue;
        for (let c = r; c < 8; c++) A8[r * 9 + c] += jr * J[c];
        A8[r * 9 + 8] -= jr * rv;
      }
    }
    if (used < 4) return false;
    let trace = 0;
    for (let r = 0; r < 8; r++) trace += A8[r * 9 + r];
    for (let r = 0; r < 8; r++) {
      A8[r * 9 + r] += 1e-12 * trace;
      for (let c = 0; c < r; c++) A8[r * 9 + c] = A8[c * 9 + r];
    }
    if (!solveLinear(A8, 8, X8)) return false;
    for (let p = 0; p < 8; p++) Hn[p] += X8[p];
  }
  return true;
}

/** Median reprojection error in pixels of the inliers of `m` (after markInliers); `scratch` is a Float64Array of the set's capacity. */
export function medianInlierError(m, scratch) {
  let n = 0;
  for (let i = 0; i < m.count; i++) if (m.inlier[i]) scratch[n++] = m.err[i];
  if (n === 0) return null;
  const view = scratch.subarray(0, n);
  view.sort();
  return n % 2 ? view[n >> 1] : (view[n / 2 - 1] + view[n / 2]) / 2;
}
