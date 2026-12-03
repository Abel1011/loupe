// Keypoint orientation by intensity centroid and the 256-bit steered BRIEF
// descriptor of Picture_Tracking (design §15). Pure: runs in Node.
//
// Both read the level smoothed with the 5×5 box filter. The sampling pattern
// is 256 point pairs inside the 31×31 patch, drawn once from a seeded Gaussian
// (σ = 31/5) and kept inside a radius of 14.5, so that every rotation of it
// stays within KEYPOINT_BORDER of the keypoint. It is rotated in 30 steps of
// 12°; a descriptor uses the step nearest to its keypoint's orientation, so a
// turned picture gives the same bits.
//
// A descriptor is 16 words of 16 bits (DESCRIPTOR_WORDS) in a Uint16Array.

export const DESCRIPTOR_BITS = 256;
export const DESCRIPTOR_WORDS = 16;
export const ANGLE_STEPS = 30;
export const PATCH_SIZE = 31;
const PATCH_RADIUS = 15;
const PATTERN_SIGMA = PATCH_SIZE / 5;
const PATTERN_SEED = 0x5eed_b41e;
const STEP = (2 * Math.PI) / ANGLE_STEPS;

// mulberry32: the seeded generator of the pattern.
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The constant sampling pattern: x1, y1, x2, y2 for each of the 256 pairs (patch offsets). */
export const BRIEF_PATTERN = (() => {
  const rng = seeded(PATTERN_SEED);
  const gauss = () => {
    const u = Math.max(rng(), 1e-12);
    const v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) * PATTERN_SIGMA;
  };
  const point = () => {
    for (;;) {
      const x = Math.round(gauss());
      const y = Math.round(gauss());
      if (x * x + y * y <= 14.5 * 14.5) return [x, y];
    }
  };
  const out = new Int8Array(DESCRIPTOR_BITS * 4);
  for (let k = 0; k < DESCRIPTOR_BITS; k++) {
    let a;
    let b;
    do {
      a = point();
      b = point();
    } while (a[0] === b[0] && a[1] === b[1]);
    out.set([a[0], a[1], b[0], b[1]], k * 4);
  }
  return out;
})();

// The pattern turned by each of the 30 steps: dx, dy of 512 points per step.
const ROT_X = new Int8Array(ANGLE_STEPS * DESCRIPTOR_BITS * 2);
const ROT_Y = new Int8Array(ANGLE_STEPS * DESCRIPTOR_BITS * 2);
for (let s = 0; s < ANGLE_STEPS; s++) {
  const c = Math.cos(s * STEP);
  const n = Math.sin(s * STEP);
  for (let p = 0; p < DESCRIPTOR_BITS * 2; p++) {
    const x = BRIEF_PATTERN[p * 2];
    const y = BRIEF_PATTERN[p * 2 + 1];
    ROT_X[s * DESCRIPTOR_BITS * 2 + p] = Math.round(c * x - n * y);
    ROT_Y[s * DESCRIPTOR_BITS * 2 + p] = Math.round(n * x + c * y);
  }
}

const offsetCache = new Map();
// Pixel offsets of the turned pattern for one row stride.
function patternOffsets(stride) {
  let o = offsetCache.get(stride);
  if (!o) {
    o = new Int32Array(ROT_X.length);
    for (let i = 0; i < o.length; i++) o[i] = ROT_Y[i] * stride + ROT_X[i];
    offsetCache.set(stride, o);
  }
  return o;
}

// Half-widths of the radius-15 disc, row by row from dy = −15.
const DISC = new Int32Array(2 * PATCH_RADIUS + 1);
for (let dy = -PATCH_RADIUS; dy <= PATCH_RADIUS; dy++) {
  DISC[dy + PATCH_RADIUS] = Math.floor(Math.sqrt(PATCH_RADIUS * PATCH_RADIUS - dy * dy));
}

/** The orientation of the keypoint at pixel offset `c`, as the nearest of the 30 steps (0–29). */
export function orientationStep(img, w, c) {
  let m10 = 0;
  let m01 = 0;
  for (let dy = -PATCH_RADIUS; dy <= PATCH_RADIUS; dy++) {
    const hw = DISC[dy + PATCH_RADIUS];
    const row = c + dy * w;
    let sum = 0;
    let wsum = 0;
    for (let dx = -hw; dx <= hw; dx++) {
      const v = img[row + dx];
      sum += v;
      wsum += dx * v;
    }
    m10 += wsum;
    m01 += dy * sum;
  }
  let k = Math.round(Math.atan2(m01, m10) / STEP) % ANGLE_STEPS;
  if (k < 0) k += ANGLE_STEPS;
  return k;
}

/**
 * Writes the 256-bit steered BRIEF descriptor of the keypoint at pixel
 * offset `c` of `img` (row stride `w`), turned by orientation step `step`,
 * into `out` as 16 words from word `outIndex * 16`. Bit k is set when the
 * first point of pair k is darker than the second.
 */
export function describe(img, w, c, step, out, outIndex) {
  const o = patternOffsets(w);
  let p = step * DESCRIPTOR_BITS * 2;
  let at = outIndex * DESCRIPTOR_WORDS;
  for (let word = 0; word < DESCRIPTOR_WORDS; word++) {
    let bits = 0;
    for (let b = 0; b < 16; b++, p += 2) {
      if (img[c + o[p]] < img[c + o[p + 1]]) bits |= 1 << b;
    }
    out[at++] = bits;
  }
}
