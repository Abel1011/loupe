// Realistic_Camera effects: blur, noise and vignette on gray frames.
//
// Every function is pure and runs in Node. Gray frames are Uint8Array with one
// byte per pixel, row by row. No function changes its input: each returns a
// new Uint8Array of the same length. The same inputs always give the same
// output; noise comes from a seeded generator (createRng), never Math.random.

/** The effect values of Requirement 21.9: blur sigma 1.0 px, noise sigma 6 levels, 30% corner darkening. */
export const DEFAULT_EFFECTS = Object.freeze({ blur: 1.0, noise: 6, vignette: 0.3, seed: 1 });

/** mulberry32: a small, well-mixed 32-bit generator. Returns floats in [0, 1). */
export function createRng(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function check(gray, width, height) {
  if (!(gray instanceof Uint8Array) || gray.length !== width * height) {
    throw new TypeError(`expected a Uint8Array of ${width} x ${height} = ${width * height} gray values`);
  }
}

const clamp255 = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

/** The normalised Gaussian kernel for `sigma` (radius 3 sigma, at least 1 tap each side). */
export function gaussianKernel(sigma) {
  const radius = Math.max(1, Math.ceil(3 * sigma));
  const kernel = new Float64Array(2 * radius + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;
  return kernel;
}

/** Gaussian blur of standard deviation `sigma` pixels (separable, edge pixels repeat). sigma <= 0 copies. */
export function gaussianBlur(gray, width, height, sigma) {
  check(gray, width, height);
  if (!(sigma > 0)) return gray.slice();
  const kernel = gaussianKernel(sigma);
  const radius = (kernel.length - 1) / 2;
  const tmp = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const xx = x + k < 0 ? 0 : x + k >= width ? width - 1 : x + k;
        acc += kernel[k + radius] * gray[row + xx];
      }
      tmp[row + x] = acc;
    }
  }
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) {
        const yy = y + k < 0 ? 0 : y + k >= height ? height - 1 : y + k;
        acc += kernel[k + radius] * tmp[yy * width + x];
      }
      out[y * width + x] = clamp255(acc);
    }
  }
  return out;
}

/**
 * Gaussian noise of standard deviation `sigma` gray levels added to every
 * pixel, drawn from `rng` (a function returning floats in [0, 1), such as
 * createRng(seed)). The same rng state gives the same noise.
 */
export function addGaussianNoise(gray, width, height, sigma, rng) {
  check(gray, width, height);
  if (typeof rng !== 'function') throw new TypeError('addGaussianNoise: rng must be a function, for example createRng(seed)');
  const out = new Uint8Array(gray.length);
  if (!(sigma > 0)) {
    out.set(gray);
    return out;
  }
  for (let i = 0; i < gray.length; i += 2) {
    // Box-Muller: two normal values from two uniform values.
    const u = 1 - rng();
    const r = Math.sqrt(-2 * Math.log(u)) * sigma;
    const a = 2 * Math.PI * rng();
    out[i] = clamp255(gray[i] + r * Math.cos(a));
    if (i + 1 < gray.length) out[i + 1] = clamp255(gray[i + 1] + r * Math.sin(a));
  }
  return out;
}

/**
 * Vignette: darkens towards the corners. A pixel at distance d from the
 * centre (dmax: the distance to a corner) is scaled by 1 - strength * (d / dmax)^2,
 * so the centre is unchanged and the corners lose `strength` (0.3 is 30%).
 */
export function vignette(gray, width, height, strength) {
  check(gray, width, height);
  const out = new Uint8Array(gray.length);
  const s = Math.min(1, Math.max(0, Number(strength) || 0));
  if (s === 0) {
    out.set(gray);
    return out;
  }
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const d2max = cx * cx + cy * cy || 1;
  for (let y = 0; y < height; y++) {
    const dy2 = (y - cy) * (y - cy);
    for (let x = 0; x < width; x++) {
      const f = 1 - (s * ((x - cx) * (x - cx) + dy2)) / d2max;
      out[y * width + x] = clamp255(gray[y * width + x] * f);
    }
  }
  return out;
}

/** A 32-bit hash of the numbers in a view (such as the Simulator's view), the same for equal views. */
export function hashView(view) {
  let h = 0x811c9dc5;
  if (view && typeof view === 'object') {
    for (const key of Object.keys(view).sort()) {
      const v = view[key];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      const q = Math.round(v * 1e6) | 0;
      for (const byte of [q & 255, (q >>> 8) & 255, (q >>> 16) & 255, (q >>> 24) & 255]) {
        h = Math.imul(h ^ byte, 0x01000193) >>> 0;
      }
    }
  }
  return h >>> 0;
}

/**
 * The whole camera: blur, then vignette, then noise (the sensor adds noise
 * last). Options: { blur, noise, vignette, seed, view }. Missing values take
 * DEFAULT_EFFECTS. The noise generator starts from `seed` mixed with the hash
 * of `view`, so the same seed, view and frame give the same output, and a
 * different seed or view gives different noise.
 */
export function applyRealisticEffects(gray, width, height, options = {}) {
  const o = { ...DEFAULT_EFFECTS, ...options };
  check(gray, width, height);
  let out = gaussianBlur(gray, width, height, o.blur);
  out = vignette(out, width, height, o.vignette);
  const rng = createRng((o.seed ^ hashView(o.view)) >>> 0);
  return addGaussianNoise(out, width, height, o.noise, rng);
}
