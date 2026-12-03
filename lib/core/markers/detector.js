// Marker detector: finds coded markers in a grayscale picture and reads their
// ids and corners.
//
// Two passes over the picture:
// - a fine pass, with a local threshold window of about min(w, h) / 10, for
//   markers of ordinary size;
// - a coarse pass on a picture reduced 4 times, with a much larger window, for
//   markers too large for the fine window (the phone close to the screen).
// Candidates from both passes are refined and read on the full picture.

import { DICTIONARY } from './dictionary.js';
import { rotate4x4, hamming, gridToBits, MIN_DISTANCE } from './bits.js';

// Bits that can be corrected while still matching one code unambiguously.
const CORRECTABLE = Math.floor((MIN_DISTANCE - 1) / 2);

/**
 * offset: a pixel is dark when it is this far below its local mean.
 * minContrast: least median gray difference between the white quiet zone and
 *   the black border for a marker to be read.
 * coarseFactor: reduction of the picture for the coarse pass.
 */
/**
 * coarse: 'auto' runs the coarse pass only when the fine pass found nothing
 *   or only markers whose side is at least largeFraction x min(w, h);
 *   'always' and 'never' force it on or off.
 */
export const DETECTOR_DEFAULTS = Object.freeze({
  offset: 7, minContrast: 15, minEdgeContrast: 8, coarseFactor: 4, coarse: 'auto', largeFraction: 0.15,
});

// All four rotations of every code: ROTATIONS[id * 4 + r] = rotate4x4(code, r).
const ROTATIONS = new Uint16Array(DICTIONARY.length * 4);
DICTIONARY.forEach((code, id) => {
  for (let r = 0; r < 4; r++) ROTATIONS[id * 4 + r] = rotate4x4(code, r);
});

/** Bilinear gray value at a continuous point; pixel (i, j) has its centre at (i + 0.5, j + 0.5). */
function sample(gray, w, h, x, y) {
  let u = x - 0.5;
  let v = y - 0.5;
  if (u < 0) u = 0;
  if (v < 0) v = 0;
  if (u > w - 1.001) u = w - 1.001;
  if (v > h - 1.001) v = h - 1.001;
  const i = Math.floor(u);
  const j = Math.floor(v);
  const fx = u - i;
  const fy = v - j;
  const k = j * w + i;
  const top = gray[k] * (1 - fx) + gray[k + 1] * fx;
  const bottom = gray[k + w] * (1 - fx) + gray[k + w + 1] * fx;
  return top * (1 - fy) + bottom * fy;
}

function median(values) {
  const s = Float64Array.from(values).sort();
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

// Dark pixels by local mean: dark when the pixel is clearly below the mean of
// the square window around it. Writes into buf.dark, using buf.integral
// (whose first row and column stay 0).
function threshold(gray, w, h, radius, offset, buf) {
  const W1 = w + 1;
  const integral = buf.integral;
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      integral[(y + 1) * W1 + x + 1] = integral[y * W1 + x + 1] + row;
    }
  }
  const dark = buf.dark;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h, y + radius + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w, x + radius + 1);
      const sum = integral[y1 * W1 + x1] - integral[y0 * W1 + x1] - integral[y1 * W1 + x0] + integral[y0 * W1 + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      dark[y * w + x] = gray[y * w + x] < mean - offset ? 1 : 0;
    }
  }
  return dark;
}

// Box-averaged copy of the picture, reduced f times in each direction, into `out`.
function downsample(gray, w, h, f, out) {
  const sw = Math.floor(w / f);
  const sh = Math.floor(h / f);
  const n = f * f;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      let sum = 0;
      for (let dy = 0; dy < f; dy++) {
        const row = (y * f + dy) * w + x * f;
        for (let dx = 0; dx < f; dx++) sum += gray[row + dx];
      }
      out[y * sw + x] = Math.round(sum / n);
    }
  }
  return { gray: out, width: sw, height: sh };
}

function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

// Convex hull (monotone chain).
function convexHull(points) {
  const pts = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

function polygonArea(poly) {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

// Four hull vertices that enclose the largest area.
function bestQuad(hull) {
  const n = hull.length;
  if (n < 4) return null;
  let i0 = 0;
  let k0 = 0;
  let best = -1;
  for (let i = 0; i < n; i++) {
    for (let k = i + 1; k < n; k++) {
      const d = (hull[i].x - hull[k].x) ** 2 + (hull[i].y - hull[k].y) ** 2;
      if (d > best) {
        best = d;
        i0 = i;
        k0 = k;
      }
    }
  }
  const farthest = (from, to) => {
    let idx = -1;
    let dist = -Infinity;
    for (let s = (from + 1) % n; s !== to; s = (s + 1) % n) {
      const d = Math.abs(cross(hull[i0], hull[k0], hull[s]));
      if (d > dist) {
        dist = d;
        idx = s;
      }
    }
    return idx;
  };
  const q = [i0, farthest(i0, k0), k0, farthest(k0, i0)];
  if (q[1] < 0 || q[3] < 0) return null;
  const area = (idx) => Math.abs(polygonArea(idx.map((v) => hull[v])));
  for (let iter = 0; iter < 3; iter++) {
    for (let c = 0; c < 4; c++) {
      const prev = q[(c + 3) % 4];
      const next = q[(c + 1) % 4];
      let bestIdx = q[c];
      let bestArea = area(q);
      for (let s = (prev + 1) % n; s !== next; s = (s + 1) % n) {
        const trial = q.slice();
        trial[c] = s;
        const a = area(trial);
        if (a > bestArea) {
          bestArea = a;
          bestIdx = s;
        }
      }
      q[c] = bestIdx;
    }
  }
  return q.map((v) => ({ x: hull[v].x, y: hull[v].y }));
}

// Total-least-squares line through points: { px, py, dx, dy }.
function fitLine(points) {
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
    sxx += (p.x - cx) ** 2;
    syy += (p.y - cy) ** 2;
    sxy += (p.x - cx) * (p.y - cy);
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { px: cx, py: cy, dx: Math.cos(angle), dy: Math.sin(angle) };
}

function intersect(a, b) {
  const det = a.dx * b.dy - a.dy * b.dx;
  if (Math.abs(det) < 1e-9) return null;
  const t = ((b.px - a.px) * b.dy - (b.py - a.py) * b.dx) / det;
  return { x: a.px + t * a.dx, y: a.py + t * a.dy };
}

// Moves each side of the quad onto the gray-level edge with sub-pixel
// accuracy, then intersects neighbouring sides for the corners. `maxReach` is
// how far (in pixels) an edge may lie from the first estimate. Returns
// { corners, ok }: ok is false when a side or corner could not be refined.
function refineCorners(gray, w, h, quad, maxReach, minEdgeContrast) {
  const lines = [];
  let ok = true;
  for (let k = 0; k < 4; k++) {
    const a = quad[k];
    const b = quad[(k + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const dx = (b.x - a.x) / len;
    const dy = (b.y - a.y) / len;
    const nx = dy; // outward normal for a clockwise quad (y down)
    const ny = -dx;
    const reach = Math.min(maxReach, Math.max(1, 0.4 * (len / 6)));
    const step = Math.max(0.25, reach / 24);
    const count = Math.max(6, Math.min(60, Math.round(len / 1.5)));
    const edge = [];
    for (let s = 0; s < count; s++) {
      const t = 0.12 + (0.76 * s) / (count - 1);
      const px = a.x + dx * len * t;
      const py = a.y + dy * len * t;
      const inside = sample(gray, w, h, px - nx * reach, py - ny * reach);
      const outside = sample(gray, w, h, px + nx * reach, py + ny * reach);
      if (outside - inside < minEdgeContrast) continue;
      const thr = (inside + outside) / 2;
      let prev = inside;
      for (let o = -reach + step; o <= reach + 1e-9; o += step) {
        const g = sample(gray, w, h, px + nx * o, py + ny * o);
        if (g >= thr) {
          const f = g === prev ? 0 : (thr - prev) / (g - prev);
          const off = o - step + step * f;
          edge.push({ x: px + nx * off, y: py + ny * off });
          break;
        }
        prev = g;
      }
    }
    if (edge.length >= 4) lines.push(fitLine(edge));
    else {
      ok = false;
      lines.push({ px: a.x, py: a.y, dx, dy });
    }
  }
  const out = [];
  for (let k = 0; k < 4; k++) {
    const p = intersect(lines[(k + 3) % 4], lines[k]);
    if (!p || Math.hypot(p.x - quad[k].x, p.y - quad[k].y) > maxReach) return { corners: quad, ok: false };
    out.push(p);
  }
  return { corners: out, ok };
}

// Perspective map from marker cell space (0..6 x 0..6) to the picture quad.
function cellMap(q) {
  const [p0, p1, p2, p3] = q;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  const dx1 = p1.x - p2.x;
  const dx2 = p3.x - p2.x;
  const dy1 = p1.y - p2.y;
  const dy2 = p3.y - p2.y;
  const det = dx1 * dy2 - dx2 * dy1;
  if (Math.abs(det) < 1e-12) return null;
  const g = (sx * dy2 - dx2 * sy) / det;
  const hh = (dx1 * sy - sx * dy1) / det;
  const a = p1.x - p0.x + g * p1.x;
  const b = p3.x - p0.x + hh * p3.x;
  const c = p0.x;
  const d = p1.y - p0.y + g * p1.y;
  const e = p3.y - p0.y + hh * p3.y;
  const f = p0.y;
  return (u, v) => {
    const s = u / 6;
    const t = v / 6;
    const z = g * s + hh * t + 1;
    return { x: (a * s + b * t + c) / z, y: (d * s + e * t + f) / z };
  };
}

// Reads the 4x4 bits inside a quad, or null when it does not look like a marker.
// White and black references are medians, so a few bad samples do not matter.
function readQuad(gray, w, h, quad, minContrast) {
  const map = cellMap(quad);
  if (!map) return null;
  const cellValue = (r, c) => {
    let sum = 0;
    for (const [du, dv] of [[0.5, 0.5], [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]]) {
      const p = map(c + du, r + dv);
      sum += sample(gray, w, h, p.x, p.y);
    }
    return sum / 5;
  };
  const values = [];
  for (let r = 0; r < 6; r++) for (let c = 0; c < 6; c++) values.push(cellValue(r, c));
  // White reference: the quiet zone just outside the border.
  const whites = [];
  for (let k = 0; k < 6; k++) {
    for (const [u, v] of [[k + 0.5, -0.45], [k + 0.5, 6.45], [-0.45, k + 0.5], [6.45, k + 0.5]]) {
      const p = map(u, v);
      whites.push(sample(gray, w, h, p.x, p.y));
    }
  }
  const borders = [];
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 6; c++) {
      if (r === 0 || c === 0 || r === 5 || c === 5) borders.push(values[r * 6 + c]);
    }
  }
  const white = median(whites);
  const border = median(borders);
  if (white - border < minContrast) return null;
  const thr = (white + border) / 2;
  let wrongBorder = 0;
  for (const v of borders) if (v >= thr) wrongBorder++;
  if (wrongBorder > 1) return null;
  let code = 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (values[(r + 1) * 6 + (c + 1)] < thr) code |= 1 << (15 - (r * 4 + c));
    }
  }
  return code;
}

// Dark 4-connected components that look like a marker's outline:
// [{ quad: [TL, TR, BR, BL] clockwise, area }] in this picture's pixels.
function candidates(gray, w, h, { radius, offset, minArea, maxArea }, buf) {
  const dark = threshold(gray, w, h, radius, offset, buf);
  const label = buf.label;
  label.fill(0);
  const stack = buf.stack;
  const pixels = buf.pixels;
  const out = [];
  for (let start = 0; start < w * h; start++) {
    if (!dark[start] || label[start]) continue;
    let top = 0;
    let count = 0;
    stack[top++] = start;
    label[start] = 1;
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    while (top > 0) {
      const p = stack[--top];
      pixels[count] = p;
      count++;
      const x = p % w;
      const y = (p - x) / w;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && dark[p - 1] && !label[p - 1]) { label[p - 1] = 1; stack[top++] = p - 1; }
      if (x < w - 1 && dark[p + 1] && !label[p + 1]) { label[p + 1] = 1; stack[top++] = p + 1; }
      if (y > 0 && dark[p - w] && !label[p - w]) { label[p - w] = 1; stack[top++] = p - w; }
      if (y < h - 1 && dark[p + w] && !label[p + w]) { label[p + w] = 1; stack[top++] = p + w; }
    }
    if (count < minArea || count > maxArea) continue;
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    if (bw < 8 || bh < 8) continue;
    // Components that touch the picture edge may be cut off.
    if (minX === 0 || minY === 0 || maxX === w - 1 || maxY === h - 1) continue;
    // Outer pixel-edge points of each row give the hull of the component.
    const rowMin = new Int32Array(bh).fill(w);
    const rowMax = new Int32Array(bh).fill(-1);
    for (let i = 0; i < count; i++) {
      const p = pixels[i];
      const x = p % w;
      const r = (p - x) / w - minY;
      if (x < rowMin[r]) rowMin[r] = x;
      if (x > rowMax[r]) rowMax[r] = x;
    }
    const pts = [];
    for (let r = 0; r < bh; r++) {
      if (rowMax[r] < 0) continue;
      const y = r + minY;
      pts.push({ x: rowMin[r], y }, { x: rowMin[r], y: y + 1 }, { x: rowMax[r] + 1, y }, { x: rowMax[r] + 1, y: y + 1 });
    }
    const hull = convexHull(pts);
    let quad = bestQuad(hull);
    if (!quad) continue;
    // Clockwise on screen (y down) means a positive shoelace sum.
    if (polygonArea(quad) < 0) quad = [quad[0], quad[3], quad[2], quad[1]];
    const qArea = Math.abs(polygonArea(quad));
    const hArea = Math.abs(polygonArea(hull));
    if (qArea < 0.85 * hArea || count / qArea < 0.3 || count / qArea > 1.1) continue;
    let tooShort = false;
    for (let k = 0; k < 4; k++) {
      const a = quad[k];
      const b = quad[(k + 1) % 4];
      if (Math.hypot(b.x - a.x, b.y - a.y) < 8) tooShort = true;
    }
    if (!tooShort) out.push({ quad, area: qArea });
  }
  return out;
}

function meanSide(corners) {
  let s = 0;
  for (let k = 0; k < 4; k++) {
    const a = corners[k];
    const b = corners[(k + 1) % 4];
    s += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return s / 4;
}

/**
 * A detector that keeps its working arrays between frames: one set per
 * picture size, allocated the first time that size is seen.
 * Returns { detect(gray, width, height, allowedIds, options), stats } where
 * stats counts frames, coarse passes and buffer allocations.
 */
export function createDetector() {
  const sets = new Map();
  const stats = { frames: 0, coarseRuns: 0, allocations: 0 };
  const buffers = (w, h) => {
    const key = `${w}x${h}`;
    let buf = sets.get(key);
    if (!buf) {
      buf = {
        integral: new Float64Array((w + 1) * (h + 1)),
        dark: new Uint8Array(w * h),
        label: new Uint8Array(w * h),
        stack: new Int32Array(w * h),
        pixels: new Int32Array(w * h),
        small: null,
      };
      sets.set(key, buf);
      stats.allocations++;
    }
    return buf;
  };
  return {
    stats,
    detect(gray, width, height, allowedIds = null, options = {}) {
      stats.frames++;
      return detectWith(buffers, stats, gray, width, height, allowedIds, options);
    },
  };
}

const shared = createDetector();

/**
 * Finds markers in a grayscale picture (Uint8Array, row-major, width x height).
 * `allowedIds` (a Set, or null for any id) keeps only markers of a block.
 * Returns [{ id, rotation, corners: [TL, TR, BR, BL] }] in picture
 * coordinates, with corners in the marker's own order (its top-left first).
 * Uses a shared detector whose arrays are reused between calls.
 */
export function detectMarkers(gray, width, height, allowedIds = null, options = {}) {
  return shared.detect(gray, width, height, allowedIds, options);
}

function detectWith(buffers, stats, gray, width, height, allowedIds, options) {
  const o = { ...DETECTOR_DEFAULTS, ...options };
  const w = width;
  const h = height;
  const buf = buffers(w, h);
  const found = new Map();
  const consider = (quad, area, maxReach, strict) => {
    const refined = refineCorners(gray, w, h, quad, maxReach, o.minEdgeContrast);
    if (strict && !refined.ok) return;
    if (strict) {
      // Large markers: the coarse outline is only a first guess; refine once more from the refined corners.
      const again = refineCorners(gray, w, h, refined.corners, 3, o.minEdgeContrast);
      if (again.ok) refined.corners = again.corners;
    }
    const code = readQuad(gray, w, h, refined.corners, o.minContrast);
    if (code === null) return;
    const match = readMarkerCode(code);
    if (!match) return;
    if (allowedIds && !allowedIds.has(match.id)) return;
    const previous = found.get(match.id);
    if (strict && previous) return;
    if (previous && previous.area >= area) return;
    const r = match.rotation;
    const corners = [0, 1, 2, 3].map((k) => refined.corners[(k + r) % 4]);
    found.set(match.id, { id: match.id, rotation: r, corners, area });
  };

  // Fine pass: local threshold window of about min(w, h) / 10.
  const fine = candidates(gray, w, h, {
    radius: o.radius ?? Math.max(3, Math.round(Math.min(w, h) / 20)),
    offset: o.offset,
    minArea: o.minArea ?? 60,
    maxArea: w * h * 0.8,
  }, buf);
  for (const c of fine) consider(c.quad, c.area, 3, false);

  // Coarse pass for markers too large for the fine window. It is needed only
  // when the fine pass found nothing, or only very large markers (the phone
  // is close, so other large markers may have been missed).
  const f = o.coarseFactor;
  const large = o.largeFraction * Math.min(w, h);
  const needed = o.coarse === 'always'
    || (o.coarse !== 'never' && (found.size === 0 || [...found.values()].every((m) => meanSide(m.corners) >= large)));
  if (needed && f > 1 && Math.floor(w / f) >= 24 && Math.floor(h / f) >= 24) {
    stats.coarseRuns++;
    const sw = Math.floor(w / f);
    const sh = Math.floor(h / f);
    const sbuf = buffers(sw, sh);
    if (!buf.small) buf.small = new Uint8Array(sw * sh);
    const small = downsample(gray, w, h, f, buf.small);
    const coarse = candidates(small.gray, small.width, small.height, {
      radius: Math.max(3, Math.round(Math.min(small.width, small.height) / 4)),
      offset: o.offset,
      minArea: 150,
      maxArea: small.width * small.height * 0.8,
    }, sbuf);
    for (const c of coarse) {
      consider(c.quad.map((p) => ({ x: p.x * f, y: p.y * f })), c.area * f * f, 2 * f + 1, true);
    }
  }
  return [...found.values()].map(({ id, rotation, corners }) => ({ id, rotation, corners }));
}

/**
 * Reads a sampled 4x4 grid (rows of 0/1, or a 16-bit code). When the grid
 * equals a dictionary code rotated clockwise by `rotation` quarter turns, with
 * at most one bit wrong, returns { id, rotation }. Otherwise returns null.
 */
export function readMarkerCode(sampledGrid) {
  const bits = typeof sampledGrid === 'number' ? sampledGrid & 0xffff : gridToBits(sampledGrid);
  let best = null;
  let bestDistance = CORRECTABLE + 1;
  for (let i = 0; i < ROTATIONS.length; i++) {
    const d = hamming(bits, ROTATIONS[i]);
    if (d < bestDistance) {
      bestDistance = d;
      best = { id: i >> 2, rotation: i & 3 };
      if (d === 0) break;
    }
  }
  return best;
}
