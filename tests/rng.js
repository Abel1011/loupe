// Seeded random generators and a tiny property-test helper for node:test.
//
// No test library is used. A property runs many times with values drawn from a
// seeded generator; on failure the error names the seed, the iteration and the
// value, so the case can be replayed with the same seed.

/** mulberry32: a small, fast, well-mixed 32-bit PRNG. Returns floats in [0, 1). */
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

/** Integer in [min, max], inclusive. */
export function int(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

/** Float in [min, max). */
export function float(rng, min, max) {
  return min + rng() * (max - min);
}

export function bool(rng, pTrue = 0.5) {
  return rng() < pTrue;
}

export function pick(rng, items) {
  return items[Math.floor(rng() * items.length)];
}

/** Fisher-Yates shuffle into a new array. Deterministic for a given rng state. */
export function shuffle(rng, items) {
  const out = Array.from(items);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = out[i];
    out[i] = out[j];
    out[j] = tmp;
  }
  return out;
}

const ALNUM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** ASCII letters and digits, length in [minLen, maxLen]. */
export function string(rng, minLen = 1, maxLen = 12) {
  const n = int(rng, minLen, maxLen);
  let s = '';
  for (let i = 0; i < n; i++) s += ALNUM[Math.floor(rng() * ALNUM.length)];
  return s;
}

const UNICODE_SAMPLES = ['a', 'Z', '0', ' ', 'é', 'ß', 'ñ', '€', '中', '文', '😀', '🎈', '\n', '"', '\\', '\u0000'];

/** A string mixing ASCII and multi-byte characters, `length` code points long. */
export function utf8String(rng, length) {
  let s = '';
  for (let i = 0; i < length; i++) {
    s += rng() < 0.7 ? ALNUM[Math.floor(rng() * ALNUM.length)] : pick(rng, UNICODE_SAMPLES);
  }
  return s;
}

export function point(rng, minX, maxX, minY, maxY) {
  return { x: float(rng, minX, maxX), y: float(rng, minY, maxY) };
}

/**
 * A plausible camera view of a scene: the scene rectangle (sceneW x sceneH) is
 * mapped to a perspective quad inside a picture (width x height).
 * Returns { H, corners } where H maps scene coordinates to picture coordinates.
 * `solve` is the 4-point homography solver (passed in to keep this file
 * independent of the library). Options control how much of the picture the
 * screen fills and how strong the perspective is.
 */
export function homography(rng, { sceneW, sceneH, width, height, solve, fill = [0.6, 0.9], tilt = 0.08, roll = 0.35 }) {
  const aspect = sceneW / sceneH;
  const f = float(rng, fill[0], fill[1]);
  let w = width * f;
  let h = w / aspect;
  if (h > height * f) {
    h = height * f;
    w = h * aspect;
  }
  const cx = width / 2 + float(rng, -0.08, 0.08) * width;
  const cy = height / 2 + float(rng, -0.08, 0.08) * height;
  const angle = float(rng, -roll, roll);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const base = [
    { x: -w / 2, y: -h / 2 },
    { x: w / 2, y: -h / 2 },
    { x: w / 2, y: h / 2 },
    { x: -w / 2, y: h / 2 },
  ];
  const jitter = tilt * Math.min(w, h);
  const corners = base.map((p) => {
    const x = p.x + float(rng, -jitter, jitter);
    const y = p.y + float(rng, -jitter, jitter);
    return { x: cx + x * cos - y * sin, y: cy + x * sin + y * cos };
  });
  const scene = [
    { x: 0, y: 0 },
    { x: sceneW, y: 0 },
    { x: sceneW, y: sceneH },
    { x: 0, y: sceneH },
  ];
  const result = solve(scene.map((from, i) => ({ from, to: corners[i] })));
  if (!result.ok) throw new Error('rng.homography: generated a degenerate quad');
  return { H: result.H, corners };
}

/** A valid app object for the app contract, with random optional parts. */
export function appObject(rng) {
  const fn = () => {};
  const app = {
    id: string(rng, 1, 10).toLowerCase(),
    screen: { setup: fn, draw: fn },
    lens: { setup: fn, draw: fn },
  };
  // Ids starting with "loupe" are reserved for the library.
  if (app.id.startsWith('loupe')) app.id = `app-${app.id}`;
  for (const name of ['onMessage', 'onJoin', 'onLeave']) if (bool(rng)) app.screen[name] = fn;
  for (const name of ['onTap', 'onDrag', 'onPinch', 'onTwist', 'onMessage']) if (bool(rng)) app.lens[name] = fn;
  if (bool(rng)) app.scene = { width: int(rng, 100, 4000), height: int(rng, 100, 4000) };
  if (bool(rng)) app.meta = { title: string(rng) };
  return app;
}

/** A sequence of retained sends: [{ key, value }]. Keys come from a small pool so they repeat. */
export function retainSequence(rng, minLen = 1, maxLen = 20) {
  const keys = Array.from({ length: int(rng, 1, 5) }, () => string(rng, 1, 6));
  const n = int(rng, minLen, maxLen);
  return Array.from({ length: n }, (_, i) => ({ key: pick(rng, keys), value: { n: i, s: string(rng, 0, 8) } }));
}

/**
 * A schedule of host events for screen-number tests:
 * [{ op: 'host' | 'drop' | 'rehost' | 'expire', slot }]. `slot` names a host
 * (0..slots-1); the consumer ignores ops that do not apply to the slot's state.
 */
export function hostSchedule(rng, slots = 7, length = 30) {
  const ops = ['host', 'host', 'drop', 'rehost', 'expire'];
  return Array.from({ length }, () => ({ op: pick(rng, ops), slot: int(rng, 0, slots - 1) }));
}

/**
 * Runs `prop(value, rng)` for `n` values from `gen(rng)`. Prints nothing on
 * success. On failure throws an error naming the seed, the iteration and the
 * value. Works with sync and async properties.
 */
export async function forAll(seed, gen, n, prop) {
  if (n < 100) throw new Error(`forAll: at least 100 iterations are required, got ${n}`);
  const rng = createRng(seed);
  for (let i = 0; i < n; i++) {
    const value = gen(rng);
    try {
      await prop(value, rng);
    } catch (error) {
      let shown;
      try {
        shown = JSON.stringify(value, (k, v) => (typeof v === 'function' ? '[function]' : v));
      } catch {
        shown = String(value);
      }
      if (shown && shown.length > 2000) shown = shown.slice(0, 2000) + '...';
      const wrapped = new Error(`Property failed (seed ${seed}, iteration ${i}) for value ${shown}: ${error.message}`);
      wrapped.cause = error;
      throw wrapped;
    }
  }
}
