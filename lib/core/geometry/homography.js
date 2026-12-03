// Homography: the 3x3 projective transform from scene coordinates to picture
// coordinates, solved by hand with a normalised DLT and a Jacobi eigen solver.
//
// H is a row-major array of 9 numbers [h00, h01, h02, h10, h11, h12, h20, h21, h22],
// scaled so that h22 = 1.

const EPS = 1e-12;

/**
 * The homogeneous w of a point mapped through H. Points on one side of the
 * camera share its sign; a sign change means the point is behind the camera.
 */
export function homogeneousW(H, p) {
  return H[6] * p.x + H[7] * p.y + H[8];
}

/** Maps a point through H. Returns { x: NaN, y: NaN } when the point maps to infinity. */
export function mapPoint(H, p) {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  if (Math.abs(w) < EPS) return { x: NaN, y: NaN };
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / w,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / w,
  };
}

/** Inverse of a 3x3 matrix, or null when it is singular. */
export function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  const scale = Math.max(...m.map(Math.abs));
  if (!Number.isFinite(det) || Math.abs(det) < 1e-14 * scale * scale * scale) return null;
  const inv = [
    A, -(b * i - c * h), b * f - c * e,
    B, a * i - c * g, -(a * f - c * d),
    C, -(a * h - b * g), a * e - b * d,
  ].map((v) => v / det);
  return normalise(inv);
}

/** Product of two 3x3 matrices (a then applied after b: a * b). */
export function multiply3(a, b) {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
    }
  }
  return out;
}

function normalise(m) {
  const s = Math.abs(m[8]) > EPS ? m[8] : 1;
  return m.map((v) => v / s);
}

/** Maps a picture point back to the scene through the inverse of H. */
export function unmapPoint(H, p) {
  const inv = invert3(H);
  if (!inv) return { x: NaN, y: NaN };
  return mapPoint(inv, p);
}

// Similarity transform that moves points to their centroid and scales their
// mean distance to sqrt(2) (Hartley normalisation).
function normalisation(points) {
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
  const s = d > EPS ? Math.SQRT2 / d : 1;
  return { T: [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1], s, cx, cy };
}

// True when the points do not span two dimensions (all on one line or all coincident).
function collinear(points) {
  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= points.length;
  cy /= points.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const tr = sxx + syy;
  if (tr < EPS) return true;
  const det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const small = tr / 2 - disc;
  const large = tr / 2 + disc;
  return small / large < 1e-10;
}

function distinctCount(points) {
  const seen = new Set();
  for (const p of points) seen.add(`${p.x.toPrecision(12)},${p.y.toPrecision(12)}`);
  return seen.size;
}

/** True when the pairs cannot define a homography: fewer than 4, coincident, or collinear points. */
export function isDegenerate(pairs) {
  if (!Array.isArray(pairs) || pairs.length < 4) return true;
  const from = pairs.map((p) => p.from);
  const to = pairs.map((p) => p.to);
  for (const p of [...from, ...to]) if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return true;
  if (distinctCount(from) < 4 || distinctCount(to) < 4) return true;
  return collinear(from) || collinear(to);
}

// Eigen decomposition of a symmetric n x n matrix by cyclic Jacobi rotations.
// Returns { values, vectors } with vectors stored as columns of an n x n array.
function jacobiEigen(matrix, n) {
  const a = Float64Array.from(matrix);
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p * n + q] * a[p * n + q];
    if (off < 1e-30) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (Math.abs(apq) < 1e-300) continue;
        const app = a[p * n + p];
        const aqq = a[q * n + q];
        const theta = (aqq - app) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k];
          const aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p];
          const vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const values = Array.from({ length: n }, (_, i) => a[i * n + i]);
  return { values, vectors: v };
}

/**
 * Solves the homography that best fits the pairs in the least-squares sense.
 * pairs: [{ from: {x, y} (scene), to: {x, y} (picture) }], at least 4.
 * Returns { ok: true, H } or { ok: false, reason: 'degenerate' }.
 */
export function solveHomography(pairs) {
  if (isDegenerate(pairs)) return { ok: false, reason: 'degenerate' };
  const nf = normalisation(pairs.map((p) => p.from));
  const nt = normalisation(pairs.map((p) => p.to));
  // Accumulate A^T A directly (9 x 9) from the 2n DLT rows.
  const ata = new Float64Array(81);
  const row = new Float64Array(9);
  const addRow = () => {
    for (let i = 0; i < 9; i++) {
      const ri = row[i];
      if (ri === 0) continue;
      for (let j = 0; j < 9; j++) ata[i * 9 + j] += ri * row[j];
    }
  };
  for (const { from, to } of pairs) {
    const x = nf.s * (from.x - nf.cx);
    const y = nf.s * (from.y - nf.cy);
    const u = nt.s * (to.x - nt.cx);
    const w = nt.s * (to.y - nt.cy);
    row.set([-x, -y, -1, 0, 0, 0, u * x, u * y, u]);
    addRow();
    row.set([0, 0, 0, -x, -y, -1, w * x, w * y, w]);
    addRow();
  }
  const { values, vectors } = jacobiEigen(ata, 9);
  const order = values.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]);
  const largest = order[8][0];
  // A second near-zero eigenvalue means the solution is not unique.
  if (largest <= 0 || order[1][0] / largest < 1e-13) return { ok: false, reason: 'degenerate' };
  const k = order[0][1];
  const hn = Array.from({ length: 9 }, (_, i) => vectors[i * 9 + k]);
  // Undo the normalisations: H = T_to^-1 * Hn * T_from.
  const tInv = invert3(nt.T);
  const H = multiply3(multiply3(tInv, hn), nf.T);
  if (Math.abs(H[8]) < EPS || !H.every(Number.isFinite)) return { ok: false, reason: 'degenerate' };
  const out = normalise(H);
  if (!invert3(out)) return { ok: false, reason: 'degenerate' };
  return { ok: true, H: out };
}
