// Ghost Duel: ghost creation and floating motion. Pure functions of the ghost's data and a
// Clock_Time, so the screen and every phone compute the same position (Requirement 2.3).
//
// A ghost: { id, kind: 'normal' | 'golden', spawnAt, lifetimeMs, size, cx, cy, ax, ay, wx, wy, px, py }.
// It sways around (cx, cy) with sine waves: no straight lines, no bounces.

import {
  HALL, GOLDEN_SHARE, AX_MIN, AX_MAX, AY_MIN, AY_MAX, WOBBLE_AMPLITUDE, WOBBLE_RATE, NORMAL_WX, NORMAL_WY, GOLDEN_WX, GOLDEN_WY,
  NORMAL_SIZE, GOLDEN_SIZE, BASE_RADIUS, FADE_SECONDS, NORMAL_LIFETIME_MIN_MS, NORMAL_LIFETIME_MAX_MS, GOLDEN_LIFETIME_MIN_MS,
  GOLDEN_LIFETIME_MAX_MS, NORMAL_POINTS, GOLDEN_POINTS,
} from './constants.js';
import { nextFloat, nextRange } from './rng.js';

const TWO_PI = Math.PI * 2;

/**
 * createGhost(id, spawnAt, seed) -> { ghost, seed }. Draw order from the seed: kind, ax, ay,
 * wx, wy, px, py, size, lifetime, then the centre, chosen so every sway position (wobble
 * included) lies inside the Hall.
 */
export function createGhost(id, spawnAt, seed) {
  let s = seed;
  let u;
  [s, u] = nextFloat(s);
  const kind = u < GOLDEN_SHARE ? 'golden' : 'normal';
  const golden = kind === 'golden';
  let ax, ay, wx, wy, px, py, size, lifetimeMs, cx, cy;
  [s, ax] = nextRange(s, AX_MIN, AX_MAX);
  [s, ay] = nextRange(s, AY_MIN, AY_MAX);
  [s, wx] = nextRange(s, ...(golden ? GOLDEN_WX : NORMAL_WX));
  [s, wy] = nextRange(s, ...(golden ? GOLDEN_WY : NORMAL_WY));
  [s, px] = nextRange(s, 0, TWO_PI);
  [s, py] = nextRange(s, 0, TWO_PI);
  [s, size] = nextRange(s, ...NORMAL_SIZE);
  if (golden) size = GOLDEN_SIZE;
  [s, lifetimeMs] = golden ? nextRange(s, GOLDEN_LIFETIME_MIN_MS, GOLDEN_LIFETIME_MAX_MS) : nextRange(s, NORMAL_LIFETIME_MIN_MS, NORMAL_LIFETIME_MAX_MS);
  lifetimeMs = Math.round(lifetimeMs);
  [s, cx] = nextRange(s, HALL.x0 + ax, HALL.x1 - ax);
  [s, cy] = nextRange(s, HALL.y0 + ay + WOBBLE_AMPLITUDE, HALL.y1 - ay - WOBBLE_AMPLITUDE);
  return { ghost: { id, kind, spawnAt, lifetimeMs, size, cx, cy, ax, ay, wx, wy, px, py }, seed: s };
}

/** Age in seconds at Clock_Time t. */
const ageOf = (ghost, t) => (t - ghost.spawnAt) / 1000;

/** The Sway_Position at Clock_Time t: x = cx + ax sin(a wx + px), y = cy + ay sin(a wy + py) + 7 sin(3.1 a + px). */
export function ghostPosition(ghost, t) {
  const a = ageOf(ghost, t);
  return {
    x: ghost.cx + ghost.ax * Math.sin(a * ghost.wx + ghost.px),
    y: ghost.cy + ghost.ay * Math.sin(a * ghost.wy + ghost.py) + WOBBLE_AMPLITUDE * Math.sin(WOBBLE_RATE * a + ghost.px),
  };
}

/** Horizontal velocity ax wx cos(a wx + px), scene units per second. */
export function ghostVelocityX(ghost, t) {
  return ghost.ax * ghost.wx * Math.cos(ageOf(ghost, t) * ghost.wx + ghost.px);
}

/** 'right' when the horizontal velocity is 0 or more, 'left' when it is negative. */
export function facing(ghost, t) {
  return ghostVelocityX(ghost, t) < 0 ? 'left' : 'right';
}

/** Opacity in [0, 1]: rises over the first 0.6 s, falls over the last 0.6 s. */
export function fadeAlpha(ghost, t) {
  const a = ageOf(ghost, t);
  const life = ghost.lifetimeMs / 1000;
  const v = Math.min(a / FADE_SECONDS, (life - a) / FADE_SECONDS, 1);
  return Math.max(0, Math.min(1, v));
}

/** The hit radius: 64 scene units times the size factor. */
export function hitRadius(ghost) {
  return BASE_RADIUS * ghost.size;
}

/** True when spawnAt <= t < spawnAt + lifetimeMs and the ghost is not in `awarded`. */
export function isAlive(ghost, t, awarded) {
  if (awarded?.has?.(ghost.id)) return false;
  return t >= ghost.spawnAt && t < ghost.spawnAt + ghost.lifetimeMs;
}

/** True once the ghost's lifetime is over. */
export function isExpired(ghost, t) {
  return t >= ghost.spawnAt + ghost.lifetimeMs;
}

/** 3 points for a golden ghost, 1 for a normal one. */
export function ghostPoints(ghost) {
  return ghost.kind === 'golden' ? GOLDEN_POINTS : NORMAL_POINTS;
}
