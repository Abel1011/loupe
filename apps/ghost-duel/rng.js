// Ghost Duel: a seeded PRNG (mulberry32). Pure: the seed goes in and comes back out,
// so the same seed always gives the same ghosts (Requirement 4.4). No Math.random.

/** Deterministic PRNG state: an unsigned 32-bit integer. */
export function createSeed(seed) {
  return (Number.isFinite(seed) ? Math.trunc(seed) : 0) >>> 0;
}

/** Advances the seed; returns [nextSeed, float in [0, 1)]. */
export function nextFloat(seed) {
  const next = (seed + 0x6d2b79f5) >>> 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [next, ((t ^ (t >>> 14)) >>> 0) / 4294967296];
}

/** [nextSeed, value] with value uniform in [min, max]. */
export function nextRange(seed, min, max) {
  const [s, u] = nextFloat(seed);
  return [s, min + u * (max - min)];
}
