// Marker detector: finds coded markers in a grayscale picture and reads their
// ids and corners.

import { DICTIONARY } from './dictionary.js';
import { rotate4x4, hamming, gridToBits, MIN_DISTANCE } from './bits.js';

// Bits that can be corrected while still matching one code unambiguously.
const CORRECTABLE = Math.floor((MIN_DISTANCE - 1) / 2);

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

// Dark pixels by local mean: dark when the pixel is clearly below the mean of
// the square window around it.
function threshold(gray, w, h, radius, offset) {
  const W1 = w + 1;
  const integral = new Float64Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      integral[(y + 1) * W1 + x + 1] = integral[y * W1 + x + 1] + row;
    }
  }
  const dark = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h, y + radius + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w, x + radius + 1);
      const sum = integral[y1 * W1 + x1] - integral[y0 * W1 + x1] - integral[y1 * W1 + x0] + integral[y0 * W1 + x0];
      const mean = sum / ((x1 - x0) * (y1 - y0));
      if (gray[y * w + x] < mean - offset) dark[y * w + x] = 1;
    }
  }
  return dark;
}

function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

// Convex hull (monotone chain), counter-clockwise in math terms.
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
  let q = [i0, farthest(i0, k0), k0, farthest(k0, i0)];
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
// accuracy, then intersects neighbouring sides for the corners.
function refineCorners(gray, w, h, quad) {
  const lines = [];
  for (let k = 0; k < 4; k++) {
    const a = quad[k];
    const b = quad[(k + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const dx = (b.x - a.x) / len;
    const dy = (b.y - a.y) / len;
    const nx = dy; // outward normal for a clockwise quad (y down)
    const ny = -dx;
    const reach = Math.min(3, Math.max(1, 0.4 * (len / 6)));
    const count = Math.max(6, Math.min(60, Math.round(len / 1.5)));
    const edge = [];
    for (let s = 0; s < count; s++) {
      const t = 0.12 + (0.76 * s) / (count - 1);
      const px = a.x + dx * len * t;
      const py = a.y + dy * len * t;
      const inside = sample(gray, w, h, px - nx * reach, py - ny * reach);
      const outside = sample(gray, w, h, px + nx * reach, py + ny * reach);
      if (outside - inside < 25) continue;
      const thr = (inside + outside) / 2;
      let prev = inside;
      for (let o = -reach + 0.25; o <= reach + 1e-9; o += 0.25) {
        const g = sample(gray, w, h, px + nx * o, py + ny * o);
        if (g >= thr) {
          const f = g === prev ? 0 : (thr - prev) / (g - prev);
          const off = o - 0.25 + 0.25 * f;
          edge.push({ x: px + nx * off, y: py + ny * off });
          break;
        }
        prev = g;
      }
    }
    lines.push(edge.length >= 4 ? fitLine(edge) : { px: a.x, py: a.y, dx, dy });
  }
  const out = [];
  for (let k = 0; k < 4; k++) {
    const p = intersect(lines[(k + 3) % 4], lines[k]);
    if (!p || Math.hypot(p.x - quad[k].x, p.y - quad[k].y) > 3) return quad;
    out.push(p);
  }
  return out;
}

// Perspective map from marker cell space (0..6 x 0..6) to the picture quad.
function cellMap(q) {
  // Exact 4-point projective map from the unit square, then scaled by 1/6.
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

function readQuad(gray, w, h, quad) {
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
  let white = 0;
  let wn = 0;
  for (let k = 0; k < 6; k++) {
    for (const [u, v] of [[k + 0.5, -0.45], [k + 0.5, 6.45], [-0.45, k + 0.5], [6.45, k + 0.5]]) {
      const p = map(u, v);
      white += sample(gray, w, h, p.x, p.y);
      wn++;
    }
  }
  white /= wn;
  let border = 0;
  let bn = 0;
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 6; c++) {
      if (r === 0 || c === 0 || r === 5 || c === 5) {
        border += values[r * 6 + c];
        bn++;
      }
    }
  }
  border /= bn;
  if (white - border < 40) return null;
  const thr = (white + border) / 2;
  let wrongBorder = 0;
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 6; c++) {
      if ((r === 0 || c === 0 || r === 5 || c === 5) && values[r * 6 + c] >= thr) wrongBorder++;
    }
  }
  if (wrongBorder > 1) return null;
  let code = 0;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (values[(r + 1) * 6 + (c + 1)] < thr) code |= 1 << (15 - (r * 4 + c));
    }
  }
  return code;
}

/**
 * Finds markers in a grayscale picture (Uint8Array, row-major, width x height).
 * `allowedIds` (a Set, or null for any id) keeps only markers of a block.
 * Returns [{ id, rotation, corners: [TL, TR, BR, BL] }] in picture
 * coordinates, with corners in the marker's own order (its top-left first).
 */
export function detectMarkers(gray, width, height, allowedIds = null, options = {}) {
  const w = width;
  const h = height;
  const radius = options.radius ?? Math.max(5, Math.round(Math.min(w, h) / 25));
  const dark = threshold(gray, w, h, radius, options.offset ?? 10);
  const minArea = options.minArea ?? 60;
  const maxArea = (w * h) / 4;
  const label = new Uint8Array(w * h); // visited marks
  const stack = new Int32Array(w * h);
  const found = new Map();
  for (let start = 0; start < w * h; start++) {
    if (!dark[start] || label[start]) continue;
    // Flood fill one 4-connected dark component.
    let top = 0;
    let count = 0;
    stack[top++] = start;
    label[start] = 1;
    let minX = w;
    let maxX = -1;
    let minY = h;
    let maxY = -1;
    const pixels = [];
    while (top > 0) {
      const p = stack[--top];
      pixels.push(p);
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
    for (const p of pixels) {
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
    if (tooShort) continue;
    const refined = refineCorners(gray, w, h, quad);
    const code = readQuad(gray, w, h, refined);
    if (code === null) continue;
    const match = readMarkerCode(code);
    if (!match) continue;
    if (allowedIds && !allowedIds.has(match.id)) continue;
    const r = match.rotation;
    const corners = [0, 1, 2, 3].map((k) => refined[(k + r) % 4]);
    const previous = found.get(match.id);
    if (!previous || previous.area < qArea) found.set(match.id, { id: match.id, rotation: r, corners, area: qArea });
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
