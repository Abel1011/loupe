// FAST-9 corners, picture pyramid levels and the 5×5 box filter used by
// Picture_Tracking (design §15). Pure: typed arrays only, no browser globals.
//
// Coordinates: a corner's `x`, `y` are pixel-index coordinates of its level
// (the centre of pixel i is at i), refined to sub-pixel precision. Pixel i of
// a level covers [i, i + 1] in the level's geometric coordinates, so a corner
// sits at (x + 0.5, y + 0.5) there.
//
// Every buffer lives in a level, a corner list or a work object that the
// caller keeps, so a frame allocates nothing once the sizes are known.

/** FAST threshold in gray levels (design Adjustment 11). */
export const FAST_THRESHOLD = 20;
/** Corners closer than this to a level's edge get no descriptor (31×31 patch plus rotation). */
export const KEYPOINT_BORDER = 16;

// The 16-pixel Bresenham circle of radius 3, clockwise from the top.
const CIRCLE_X = [0, 1, 2, 3, 3, 3, 2, 1, 0, -1, -2, -3, -3, -3, -2, -1];
const CIRCLE_Y = [-3, -3, -2, -1, 0, 1, 2, 3, 3, 3, 2, 1, 0, -1, -2, -3];

// ARC9[mask] is 1 when the 16-bit circular mask holds 9 contiguous set bits.
const ARC9 = (() => {
  const table = new Uint8Array(65536);
  for (let m = 1; m < 65536; m++) {
    const x = (m | (m << 16)) >>> 0;
    let r = x;
    for (let k = 1; k < 9; k++) r &= x >>> k;
    table[m] = r !== 0 ? 1 : 0;
  }
  return table;
})();

const circleCache = new Map();
/** Offsets of the 16 circle pixels for a row stride. */
export function circleOffsets(stride) {
  let o = circleCache.get(stride);
  if (!o) {
    o = new Int32Array(16);
    for (let k = 0; k < 16; k++) o[k] = CIRCLE_Y[k] * stride + CIRCLE_X[k];
    circleCache.set(stride, o);
  }
  return o;
}

/**
 * FAST score at pixel offset `c`: the larger of the summed excess of the
 * circle pixels brighter than v + t and of those darker than v − t. Defined
 * for every pixel, so it can be fitted around a corner.
 */
export function fastScore(img, c, offsets, t) {
  const v = img[c];
  const hi = v + t;
  const lo = v - t;
  let sb = 0;
  let sd = 0;
  for (let k = 0; k < 16; k++) {
    const p = img[c + offsets[k]];
    if (p > hi) sb += p - hi;
    else if (p < lo) sd += lo - p;
  }
  return sb > sd ? sb : sd;
}

/** True when pixel `c` is a FAST-9 corner at threshold `t`. */
export function isFastCorner(img, c, offsets, t) {
  const v = img[c];
  const hi = v + t;
  const lo = v - t;
  let bm = 0;
  let dm = 0;
  for (let k = 0; k < 16; k++) {
    const p = img[c + offsets[k]];
    if (p > hi) bm |= 1 << k;
    else if (p < lo) dm |= 1 << k;
  }
  return (ARC9[bm] | ARC9[dm]) === 1;
}

// Tests pixel c; returns its score when it is a corner, else 0.
function cornerAt(img, c, o, t) {
  const v = img[c];
  const hi = v + t;
  const lo = v - t;
  // Quick reject: a 9-arc covers two neighbouring compass pixels (1, 5, 9, 13).
  const a = img[c + o[0]];
  const b = img[c + o[4]];
  const d = img[c + o[8]];
  const e = img[c + o[12]];
  if (!(((a > hi || d > hi) && (b > hi || e > hi)) || ((a < lo || d < lo) && (b < lo || e < lo)))) return 0;
  let bm = 0;
  let dm = 0;
  let sb = 0;
  let sd = 0;
  for (let k = 0; k < 16; k++) {
    const p = img[c + o[k]];
    if (p > hi) {
      bm |= 1 << k;
      sb += p - hi;
    } else if (p < lo) {
      dm |= 1 << k;
      sd += lo - p;
    }
  }
  if ((ARC9[bm] | ARC9[dm]) === 0) return 0;
  const s = sb > sd ? sb : sd;
  return s > 0 ? s : 1;
}

// ---- levels ---------------------------------------------------------------------

/** An empty picture level; resizeLevel gives it buffers. */
export function createLevel() {
  return { width: 0, height: 0, gray: null, smooth: null, tmp: null, ownGray: null, xi: null, xf: null, yi: null, yf: null, srcW: 0, srcH: 0 };
}

/** Gives a level buffers for width × height (kept when the size is unchanged). */
export function resizeLevel(level, width, height) {
  if (level.width === width && level.height === height && level.smooth) return level;
  level.width = width;
  level.height = height;
  level.smooth = new Uint8Array(width * height);
  level.tmp = new Uint16Array(width * height);
  level.ownGray = null;
  level.srcW = 0;
  level.srcH = 0;
  return level;
}

/**
 * Resamples `src` (sw × sh) into the level's own gray buffer (dw × dh) by
 * bilinear sampling at each destination pixel centre. At a factor of 0.5 this
 * is the exact 2×2 average.
 */
export function downsampleInto(src, sw, sh, level, dw, dh) {
  resizeLevel(level, dw, dh);
  if (!level.ownGray) level.ownGray = new Uint8Array(dw * dh);
  if (level.srcW !== sw || level.srcH !== sh) {
    level.xi = new Int32Array(dw);
    level.xf = new Int32Array(dw);
    level.yi = new Int32Array(dh);
    level.yf = new Int32Array(dh);
    for (let i = 0; i < dw; i++) {
      const x = Math.min(sw - 1, Math.max(0, ((i + 0.5) * sw) / dw - 0.5));
      const x0 = Math.min(sw - 2, Math.floor(x));
      level.xi[i] = x0;
      level.xf[i] = Math.round((x - x0) * 256);
    }
    for (let j = 0; j < dh; j++) {
      const y = Math.min(sh - 1, Math.max(0, ((j + 0.5) * sh) / dh - 0.5));
      const y0 = Math.min(sh - 2, Math.floor(y));
      level.yi[j] = y0;
      level.yf[j] = Math.round((y - y0) * 256);
    }
    level.srcW = sw;
    level.srcH = sh;
  }
  const out = level.ownGray;
  const { xi, xf, yi, yf } = level;
  for (let j = 0; j < dh; j++) {
    const r0 = yi[j] * sw;
    const r1 = r0 + sw;
    const fy = yf[j];
    const gy = 256 - fy;
    let o = j * dw;
    for (let i = 0; i < dw; i++, o++) {
      const x0 = xi[i];
      const fx = xf[i];
      const gx = 256 - fx;
      const top = src[r0 + x0] * gx + src[r0 + x0 + 1] * fx;
      const bot = src[r1 + x0] * gx + src[r1 + x0 + 1] * fx;
      out[o] = (top * gy + bot * fy + 32768) >>> 16;
    }
  }
  level.gray = out;
  return level;
}

/**
 * 5×5 box filter of `src` (w × h) into `dst`, edges clamped. `tmp` is a
 * Uint16Array of w × h. Rows `rowFrom` to `rowTo` (exclusive) of `dst` are
 * written; the default is every row.
 */
export function boxBlur5(src, w, h, dst, tmp, rowFrom = 0, rowTo = h) {
  const r0 = Math.max(0, rowFrom - 2);
  const r1 = Math.min(h, rowTo + 2);
  // Horizontal sums of 5.
  for (let y = r0; y < r1; y++) {
    const row = y * w;
    const last = w - 1;
    let s = src[row] * 3 + src[row + Math.min(1, last)] + src[row + Math.min(2, last)];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s;
      const add = x + 3 > last ? last : x + 3;
      const sub = x - 2 < 0 ? 0 : x - 2;
      s += src[row + add] - src[row + sub];
    }
  }
  // Vertical sums of 5, row by row through running column sums, divided by 25.
  const lastRow = h - 1;
  const rowAt = (y) => (y < 0 ? 0 : y > lastRow ? lastRow : y) * w;
  const col = columnBuffer(w);
  col.fill(0, 0, w);
  for (let k = -2; k <= 2; k++) {
    const r = rowAt(rowFrom + k);
    for (let x = 0; x < w; x++) col[x] += tmp[r + x];
  }
  for (let y = rowFrom; y < rowTo; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) dst[o + x] = (col[x] * 2622 + 32768) >>> 16;
    if (y + 1 < rowTo) {
      const a = rowAt(y + 3);
      const s = rowAt(y - 2);
      for (let x = 0; x < w; x++) col[x] += tmp[a + x] - tmp[s + x];
    }
  }
}

const columnCache = new Map();
function columnBuffer(w) {
  let col = columnCache.get(w);
  if (!col) {
    col = new Int32Array(w);
    columnCache.set(w, col);
  }
  return col;
}

// ---- corners ---------------------------------------------------------------------

/** A corner list with room for `capacity` corners. */
export function createCornerList(capacity) {
  return {
    capacity,
    count: 0,
    x: new Float32Array(capacity),
    y: new Float32Array(capacity),
    score: new Int32Array(capacity),
    offset: new Int32Array(capacity),
    level: new Uint8Array(capacity),
  };
}

/** Scratch buffers for corner detection on pictures up to `pixels` pixels. */
export function createFastWork(pixels) {
  return { pixels, score: new Int32Array(pixels), stamp: new Uint32Array(pixels), cur: 0, cand: new Int32Array(Math.max(1024, pixels >> 2)) };
}

function ensureWork(work, pixels) {
  if (work.pixels >= pixels) return;
  work.pixels = pixels;
  work.score = new Int32Array(pixels);
  work.stamp = new Uint32Array(pixels);
  work.cur = 0;
  work.cand = new Int32Array(Math.max(1024, pixels >> 2));
}

// Parabola vertex of three samples, clamped to half a pixel.
function vertex(l, c, r) {
  const den = l - 2 * c + r;
  if (den >= 0) return 0;
  const d = (0.5 * (l - r)) / den;
  return d > 0.5 ? 0.5 : d < -0.5 ? -0.5 : d;
}

// Non-maximum suppression in 3×3 over the candidates, sub-pixel refinement,
// and appending to `list`. With `stamped`, unscanned neighbours count as 0.
function suppress(img, w, t, o, work, candCount, stamped, list, levelIndex, border, h) {
  const { score, stamp, cand } = work;
  const cur = work.cur;
  const xMax = w - border;
  const yMax = h - border;
  for (let k = 0; k < candCount; k++) {
    const c = cand[k];
    const y = (c / w) | 0;
    const x = c - y * w;
    if (x < border || x >= xMax || y < border || y >= yMax) continue;
    const s = score[c];
    let keep = true;
    // Neighbours before c in scan order must be strictly lower or equal; after c strictly lower.
    for (let n = 0; n < 8 && keep; n++) {
      const off = n === 0 ? -w - 1 : n === 1 ? -w : n === 2 ? -w + 1 : n === 3 ? -1 : n === 4 ? 1 : n === 5 ? w - 1 : n === 6 ? w : w + 1;
      const q = c + off;
      const sq = stamped && stamp[q] !== cur ? 0 : score[q];
      if (off < 0 ? sq > s : sq >= s) keep = false;
    }
    if (!keep) continue;
    if (list.count >= list.capacity) return;
    const i = list.count++;
    const dx = vertex(fastScore(img, c - 1, o, t), s, fastScore(img, c + 1, o, t));
    const dy = vertex(fastScore(img, c - w, o, t), s, fastScore(img, c + w, o, t));
    list.x[i] = x + dx;
    list.y[i] = y + dy;
    list.score[i] = s;
    list.offset[i] = c;
    list.level[i] = levelIndex;
  }
}

/**
 * FAST-9 corners of a whole picture with 3×3 non-maximum suppression and
 * sub-pixel refinement, appended to `list`. Corners lie at least `border`
 * pixels from every edge. Returns the number appended.
 */
export function detectCorners(img, w, h, { threshold = FAST_THRESHOLD, border = KEYPOINT_BORDER, work, list, level = 0 }) {
  ensureWork(work, w * h);
  const o = circleOffsets(w);
  const { score, cand } = work;
  const capacity = cand.length;
  const b = Math.max(3, border - 1);
  let n = 0;
  for (let y = b; y < h - b; y++) {
    let c = y * w + b;
    for (let x = b; x < w - b; x++, c++) {
      const s = cornerAt(img, c, o, threshold);
      score[c] = s;
      if (s > 0 && n < capacity) cand[n++] = c;
    }
  }
  // Rows and columns just outside the scanned area read as no corner.
  for (let x = b - 1; x <= w - b; x++) {
    score[(b - 1) * w + x] = 0;
    score[(h - b) * w + x] = 0;
  }
  for (let y = b - 1; y <= h - b; y++) {
    score[y * w + b - 1] = 0;
    score[y * w + w - b] = 0;
  }
  const before = list.count;
  suppress(img, w, threshold, o, work, n, false, list, level, border, h);
  return list.count - before;
}

/**
 * FAST-9 corners inside square windows only: `centres` holds x, y pairs in
 * pixel-index coordinates, each window reaching `half` pixels around its
 * centre. Overlapping windows test each pixel once. Corners are appended to
 * `list`; returns the number appended.
 */
export function detectCornersInWindows(img, w, h, { centres, count, half, threshold = FAST_THRESHOLD, border = KEYPOINT_BORDER, work, list, level = 0 }) {
  ensureWork(work, w * h);
  const o = circleOffsets(w);
  work.cur = (work.cur + 1) >>> 0;
  if (work.cur === 0) {
    work.stamp.fill(0);
    work.cur = 1;
  }
  const { score, stamp, cand } = work;
  const cur = work.cur;
  const capacity = cand.length;
  const b = Math.max(3, border - 1);
  let n = 0;
  for (let k = 0; k < count; k++) {
    const cx = Math.round(centres[2 * k]);
    const cy = Math.round(centres[2 * k + 1]);
    const x0 = Math.max(b, cx - half);
    const x1 = Math.min(w - b, cx + half + 1);
    const y0 = Math.max(b, cy - half);
    const y1 = Math.min(h - b, cy + half + 1);
    for (let y = y0; y < y1; y++) {
      let c = y * w + x0;
      for (let x = x0; x < x1; x++, c++) {
        if (stamp[c] === cur) continue;
        stamp[c] = cur;
        const s = cornerAt(img, c, o, threshold);
        score[c] = s;
        if (s > 0 && n < capacity) cand[n++] = c;
      }
    }
  }
  const before = list.count;
  suppress(img, w, threshold, o, work, n, true, list, level, border, h);
  return list.count - before;
}

/**
 * Picks at most `budget` corners of `list[from, to)` spread over a
 * cols × rows grid of a w × h level: first the best scores of every cell up
 * to an even share, then the best of the rest. Writes the chosen indices to
 * `out` from `outStart` and returns how many it wrote. `order` (Int32Array)
 * and `cells` (Int32Array of cols × rows) are scratch.
 */
export function spreadCorners(list, from, to, w, h, { cols, rows, budget, order, cells, taken, out, outStart = 0 }) {
  const n = to - from;
  if (n <= 0 || budget <= 0) return 0;
  for (let i = 0; i < n; i++) order[i] = from + i;
  const score = list.score;
  order.subarray(0, n).sort((a, b) => score[b] - score[a] || a - b);
  const cellCount = cols * rows;
  cells.fill(0, 0, cellCount);
  taken.fill(0, 0, n);
  const share = Math.max(1, Math.ceil(budget / cellCount));
  let written = 0;
  for (let k = 0; k < n && written < budget; k++) {
    const i = order[k];
    const cx = Math.min(cols - 1, Math.max(0, Math.floor(((list.x[i] + 0.5) * cols) / w)));
    const cy = Math.min(rows - 1, Math.max(0, Math.floor(((list.y[i] + 0.5) * rows) / h)));
    const cell = cy * cols + cx;
    if (cells[cell] >= share) continue;
    cells[cell]++;
    taken[k] = 1;
    out[outStart + written++] = i;
  }
  for (let k = 0; k < n && written < budget; k++) {
    if (taken[k]) continue;
    out[outStart + written++] = order[k];
  }
  return written;
}
