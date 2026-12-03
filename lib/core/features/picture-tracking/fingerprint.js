// The Scene_Fingerprint (design §15, Adjustment 11): the Keypoints of the
// Screen_Page's own scene picture, with positions in Scene_Coordinates, and
// its packing into base64 text for the room. Pure: runs in Node.
//
// Packed layout (little-endian), base64-encoded:
//   header, 10 bytes: scene width, scene height, render width, render height,
//                     Keypoint count (Uint16 each)
//   per Keypoint, 37 bytes: x, y (Uint16, scaled by 65535 / max(scene width,
//                     scene height)), level byte (level in bits 0–2, the
//                     orientation step 0–29 in bits 3–7), 32 descriptor bytes
// The render size tells the lens the size of every pyramid level.

import {
  FAST_THRESHOLD, KEYPOINT_BORDER, createLevel, downsampleInto, boxBlur5, createCornerList, createFastWork, detectCorners, spreadCorners,
} from './fast.js';
import { orientationStep, describe, DESCRIPTOR_WORDS, ANGLE_STEPS } from './brief.js';

/** Longer side, in pixels, of the scene picture a Scene_Fingerprint is computed from. */
export const FINGERPRINT_LONG_SIDE = 1280;
export const FINGERPRINT_LEVELS = 5;
export const LEVEL_FACTOR = 0.7;
export const MAX_KEYPOINTS = 1100;
/** Fewer Keypoints than this and Picture_Tracking is unavailable. */
export const MIN_KEYPOINTS = 40;
/** Grid of a landscape level (columns × rows); a portrait level uses rows × columns. */
export const FINGERPRINT_GRID = Object.freeze([16, 9]);
export const KEYPOINT_BYTES = 37;
export const FINGERPRINT_HEADER_BYTES = 10;
/** Retained keys of the fingerprint parts: fp:0, fp:1, … */
export const FINGERPRINT_KEY_PREFIX = 'fp:';
/** Base64 characters per part (as the Sharp_Copy parts; one part holds 1100 Keypoints). */
export const FINGERPRINT_PART_CHARS = 60000;

const U16 = 65535;

/** Size of the scene picture to render for a scene of sceneW × sceneH: FINGERPRINT_LONG_SIDE on the longer side. */
export function fingerprintRenderSize(sceneW, sceneH) {
  const k = FINGERPRINT_LONG_SIDE / Math.max(sceneW, sceneH);
  return { width: Math.max(1, Math.round(sceneW * k)), height: Math.max(1, Math.round(sceneH * k)) };
}

/** Pixel sizes of the pyramid levels of a width × height picture: [[w, h], …]. */
export function levelSizes(width, height, levels = FINGERPRINT_LEVELS, factor = LEVEL_FACTOR) {
  const out = [];
  for (let l = 0; l < levels; l++) {
    const k = factor ** l;
    out.push([Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))]);
  }
  return out;
}

// Completes a fingerprint with the scene units per level pixel.
function withLevelUnits(fp) {
  const sizes = levelSizes(fp.renderWidth, fp.renderHeight);
  const units = new Float64Array(sizes.length);
  sizes.forEach(([w, h], l) => {
    units[l] = Math.sqrt((fp.sceneWidth / w) * (fp.sceneHeight / h));
  });
  fp.levelUnits = units;
  return fp;
}

/**
 * computeFingerprint(gray, width, height, scene) -> Scene_Fingerprint
 *
 * `gray` is the scene picture without the Marker_Frame (width × height gray
 * values, normally 1280 px on its longer side) and `scene` the scene size in
 * Scene_Coordinates ({ width, height }, default the picture size). Builds a
 * 5-level pyramid (factor 0.7), finds FAST-9 corners with 3×3 non-maximum
 * suppression on each level, spreads them over a 16×9 grid per level and
 * splits the budget of 1100 Keypoints by level area (a level with too few
 * corners passes its share on to the finer levels). Each Keypoint gets its
 * orientation and its steered BRIEF descriptor. Keypoints are ordered by
 * FAST score, best first.
 *
 * Returns { sceneWidth, sceneHeight, renderWidth, renderHeight, count,
 * x, y (Float32Array, Scene_Coordinates), level, step (Uint8Array),
 * desc (Uint16Array, 16 words each), levelUnits (scene units per pixel of
 * each level) }.
 */
export function computeFingerprint(gray, width, height, scene = { width, height }, { maxKeypoints = MAX_KEYPOINTS, threshold = FAST_THRESHOLD } = {}) {
  if (!(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0)) {
    throw new TypeError('computeFingerprint: width and height must be positive integers');
  }
  if (!gray || gray.length < width * height) throw new TypeError(`computeFingerprint: gray must hold ${width * height} values`);
  const sceneW = scene?.width;
  const sceneH = scene?.height;
  if (!(sceneW > 0 && sceneH > 0)) throw new TypeError('computeFingerprint: scene needs a positive width and height');
  if (Math.max(sceneW, sceneH) > U16 || Math.max(width, height) > U16) throw new RangeError('computeFingerprint: sizes must fit 16 bits');

  const sizes = levelSizes(width, height);
  const areas = sizes.map(([w, h]) => w * h);
  const total = areas.reduce((a, b) => a + b, 0);
  const budgets = areas.map((a) => Math.floor((maxKeypoints * a) / total));
  budgets[0] += maxKeypoints - budgets.reduce((a, b) => a + b, 0);

  const xs = new Float32Array(maxKeypoints);
  const ys = new Float32Array(maxKeypoints);
  const levels = new Uint8Array(maxKeypoints);
  const steps = new Uint8Array(maxKeypoints);
  const scores = new Float64Array(maxKeypoints);
  const desc = new Uint16Array(maxKeypoints * DESCRIPTOR_WORDS);
  let count = 0;

  const work = createFastWork(width * height);
  const list = createCornerList(Math.max(4096, (width * height) >> 3));
  const order = new Int32Array(list.capacity);
  const taken = new Uint8Array(list.capacity);
  const chosen = new Int32Array(maxKeypoints);
  const cells = new Int32Array(FINGERPRINT_GRID[0] * FINGERPRINT_GRID[1]);

  // Coarsest level first, so a share it cannot fill goes to the finer levels.
  let carry = 0;
  for (let l = sizes.length - 1; l >= 0; l--) {
    const [lw, lh] = sizes[l];
    const budget = budgets[l] + carry;
    carry = budget;
    if (lw <= 2 * KEYPOINT_BORDER || lh <= 2 * KEYPOINT_BORDER) continue;
    const level = createLevel();
    let img;
    if (l === 0) {
      level.width = lw;
      level.height = lh;
      level.smooth = new Uint8Array(lw * lh);
      level.tmp = new Uint16Array(lw * lh);
      img = gray;
    } else {
      img = downsampleInto(gray, width, height, level, lw, lh).gray;
    }
    boxBlur5(img, lw, lh, level.smooth, level.tmp);
    list.count = 0;
    detectCorners(img, lw, lh, { threshold, work, list, level: l });
    const [cols, rows] = lw >= lh ? FINGERPRINT_GRID : [FINGERPRINT_GRID[1], FINGERPRINT_GRID[0]];
    const n = spreadCorners(list, 0, list.count, lw, lh, { cols, rows, budget, order, cells, taken, out: chosen });
    carry = budget - n;
    const ux = sceneW / lw;
    const uy = sceneH / lh;
    for (let k = 0; k < n; k++) {
      const i = chosen[k];
      const c = list.offset[i];
      const step = orientationStep(level.smooth, lw, c);
      describe(level.smooth, lw, c, step, desc, count);
      xs[count] = (list.x[i] + 0.5) * ux;
      ys[count] = (list.y[i] + 0.5) * uy;
      levels[count] = l;
      steps[count] = step;
      scores[count] = list.score[i];
      count++;
    }
  }

  // Best score first.
  const idx = Array.from({ length: count }, (_, i) => i).sort((a, b) => scores[b] - scores[a] || a - b);
  const fp = {
    sceneWidth: sceneW, sceneHeight: sceneH, renderWidth: width, renderHeight: height, count,
    x: new Float32Array(count), y: new Float32Array(count), level: new Uint8Array(count), step: new Uint8Array(count),
    desc: new Uint16Array(count * DESCRIPTOR_WORDS),
  };
  idx.forEach((from, to) => {
    fp.x[to] = xs[from];
    fp.y[to] = ys[from];
    fp.level[to] = levels[from];
    fp.step[to] = steps[from];
    fp.desc.set(desc.subarray(from * DESCRIPTOR_WORDS, (from + 1) * DESCRIPTOR_WORDS), to * DESCRIPTOR_WORDS);
  });
  return withLevelUnits(fp);
}

// ---- packing -----------------------------------------------------------------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_CODES = Uint8Array.from(B64, (ch) => ch.charCodeAt(0));
const B64_VALUES = (() => {
  const v = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) v[B64.charCodeAt(i)] = i;
  return v;
})();

/** Standard base64 (with padding) of a byte array. */
export function bytesToBase64(bytes) {
  const n = bytes.length;
  const out = new Uint8Array(4 * Math.ceil(n / 3));
  let o = 0;
  for (let i = 0; i < n; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < n ? bytes[i + 1] : 0;
    const b2 = i + 2 < n ? bytes[i + 2] : 0;
    out[o++] = B64_CODES[b0 >> 2];
    out[o++] = B64_CODES[((b0 & 3) << 4) | (b1 >> 4)];
    out[o++] = i + 1 < n ? B64_CODES[((b1 & 15) << 2) | (b2 >> 6)] : 61;
    out[o++] = i + 2 < n ? B64_CODES[b2 & 63] : 61;
  }
  let text = '';
  for (let i = 0; i < out.length; i += 8192) text += String.fromCharCode.apply(null, out.subarray(i, i + 8192));
  return text;
}

/** Bytes of standard base64 text; throws on characters outside the alphabet or a bad length. */
export function base64ToBytes(text) {
  if (typeof text !== 'string' || text.length % 4 !== 0) throw new TypeError('base64ToBytes: expected base64 text');
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const n = (text.length / 4) * 3 - pad;
  const out = new Uint8Array(n);
  let o = 0;
  for (let i = 0; i < text.length; i += 4) {
    const v = [0, 1, 2, 3].map((k) => {
      const ch = text.charCodeAt(i + k);
      if (ch === 61 && i + k >= text.length - pad) return 0;
      const value = ch < 128 ? B64_VALUES[ch] : -1;
      if (value < 0) throw new TypeError('base64ToBytes: expected base64 text');
      return value;
    });
    const triple = (v[0] << 18) | (v[1] << 12) | (v[2] << 6) | v[3];
    if (o < n) out[o++] = triple >> 16;
    if (o < n) out[o++] = (triple >> 8) & 255;
    if (o < n) out[o++] = triple & 255;
  }
  return out;
}

/** Packs a Scene_Fingerprint into base64 text: a 10-byte header and 37 bytes per Keypoint. */
export function packFingerprint(fp) {
  const { sceneWidth, sceneHeight, renderWidth, renderHeight, count } = fp;
  for (const v of [sceneWidth, sceneHeight, renderWidth, renderHeight]) {
    if (!(v > 0 && v <= U16)) throw new RangeError('packFingerprint: sizes must be in 1–65535');
  }
  if (!(Number.isInteger(count) && count >= 0 && count <= U16)) throw new RangeError('packFingerprint: bad Keypoint count');
  const bytes = new Uint8Array(FINGERPRINT_HEADER_BYTES + count * KEYPOINT_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, Math.round(sceneWidth), true);
  view.setUint16(2, Math.round(sceneHeight), true);
  view.setUint16(4, Math.round(renderWidth), true);
  view.setUint16(6, Math.round(renderHeight), true);
  view.setUint16(8, count, true);
  const q = U16 / Math.max(sceneWidth, sceneHeight);
  const clamp = (v) => (v < 0 ? 0 : v > U16 ? U16 : v);
  let o = FINGERPRINT_HEADER_BYTES;
  for (let i = 0; i < count; i++) {
    view.setUint16(o, clamp(Math.round(fp.x[i] * q)), true);
    view.setUint16(o + 2, clamp(Math.round(fp.y[i] * q)), true);
    const level = fp.level[i];
    const step = fp.step ? fp.step[i] : 0;
    if (level > 7 || step >= ANGLE_STEPS) throw new RangeError('packFingerprint: bad level or orientation');
    bytes[o + 4] = level | (step << 3);
    o += 5;
    for (let k = 0; k < DESCRIPTOR_WORDS; k++) {
      const word = fp.desc[i * DESCRIPTOR_WORDS + k];
      bytes[o++] = word & 255;
      bytes[o++] = word >> 8;
    }
  }
  return bytesToBase64(bytes);
}

/** Unpacks base64 text from packFingerprint into a Scene_Fingerprint; throws on malformed text. */
export function unpackFingerprint(text) {
  const bytes = base64ToBytes(text);
  if (bytes.length < FINGERPRINT_HEADER_BYTES) throw new TypeError('unpackFingerprint: too short');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sceneWidth = view.getUint16(0, true);
  const sceneHeight = view.getUint16(2, true);
  const renderWidth = view.getUint16(4, true);
  const renderHeight = view.getUint16(6, true);
  const count = view.getUint16(8, true);
  if (!sceneWidth || !sceneHeight || !renderWidth || !renderHeight) throw new TypeError('unpackFingerprint: bad sizes');
  if (bytes.length !== FINGERPRINT_HEADER_BYTES + count * KEYPOINT_BYTES) throw new TypeError('unpackFingerprint: length does not match the Keypoint count');
  const q = Math.max(sceneWidth, sceneHeight) / U16;
  const fp = {
    sceneWidth, sceneHeight, renderWidth, renderHeight, count,
    x: new Float32Array(count), y: new Float32Array(count), level: new Uint8Array(count), step: new Uint8Array(count),
    desc: new Uint16Array(count * DESCRIPTOR_WORDS),
  };
  let o = FINGERPRINT_HEADER_BYTES;
  for (let i = 0; i < count; i++) {
    fp.x[i] = view.getUint16(o, true) * q;
    fp.y[i] = view.getUint16(o + 2, true) * q;
    const b = bytes[o + 4];
    fp.level[i] = b & 7;
    fp.step[i] = Math.min(ANGLE_STEPS - 1, b >> 3);
    if (fp.level[i] >= FINGERPRINT_LEVELS) throw new TypeError('unpackFingerprint: bad level');
    o += 5;
    for (let k = 0; k < DESCRIPTOR_WORDS; k++, o += 2) fp.desc[i * DESCRIPTOR_WORDS + k] = bytes[o] | (bytes[o + 1] << 8);
  }
  return withLevelUnits(fp);
}
