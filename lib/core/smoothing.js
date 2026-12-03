// One-Euro filter (Casiez, Roussel and Vogel, CHI 2012): a low-pass filter
// whose cutoff frequency rises with speed. While the phone is still the
// cutoff is low and detection jitter is smoothed away; when the phone moves
// the cutoff rises and the filter follows with almost no lag.
//
// The lens filters the homography through 4 fixed points of the camera image
// (at 25% and 75% of its width and height): it smooths where on the screen
// those points look, then solves the homography again from them. This keeps
// the smoothing tied to what is in view, also when the phone is so close that
// the screen's corners are far outside the picture.

import { mapPoint, invert3, solveHomography, homogeneousW } from './geometry/homography.js';

/**
 * minCutoff: cutoff in Hz while still (lower = smoother).
 * beta: how fast the cutoff rises with speed, per picture pixel per second
 *       (higher = less lag; the lag on a steady motion is at most 1 / (2π beta) px).
 * dCutoff: cutoff in Hz for the speed estimate.
 * resetAfterMs: a gap longer than this restarts the filter at the new value.
 */
export const ONE_EURO_DEFAULTS = Object.freeze({ minCutoff: 1.5, beta: 0.1, dCutoff: 1, resetAfterMs: 500 });

function smoothing(cutoff, dtSeconds) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dtSeconds);
}

/**
 * A One-Euro filter for one number. filter(value, tMs, unitPx) returns the
 * filtered value; unitPx (default 1) is how many picture pixels one unit of
 * `value` spans, so beta is always tuned in pixels per second.
 */
export function createOneEuroFilter(options = {}) {
  const { minCutoff, beta, dCutoff, resetAfterMs } = { ...ONE_EURO_DEFAULTS, ...options };
  let x = null;
  let dx = 0;
  let last = null;
  return {
    filter(value, tMs, unitPx = 1) {
      if (x === null || tMs - last > resetAfterMs) {
        x = value;
        dx = 0;
        last = tMs;
        return x;
      }
      if (tMs <= last) return x;
      const dt = (tMs - last) / 1000;
      const rawSpeed = (value - x) / dt;
      dx += smoothing(dCutoff, dt) * (rawSpeed - dx);
      const cutoff = minCutoff + beta * Math.abs(dx) * unitPx;
      x += smoothing(cutoff, dt) * (value - x);
      last = tMs;
      return x;
    },
    reset() {
      x = null;
      dx = 0;
      last = null;
    },
  };
}

/**
 * A One-Euro filter for a 2D point. Both coordinates share one cutoff, set by
 * the point's speed, so a diagonal motion lags no more than a straight one.
 * filter(p, tMs, unitPx) with unitPx as in createOneEuroFilter.
 */
export function createPointFilter(options = {}) {
  const { minCutoff, beta, dCutoff, resetAfterMs } = { ...ONE_EURO_DEFAULTS, ...options };
  let x = null;
  let y = null;
  let dx = 0;
  let dy = 0;
  let last = null;
  return {
    filter(p, tMs, unitPx = 1) {
      if (x === null || tMs - last > resetAfterMs) {
        x = p.x;
        y = p.y;
        dx = 0;
        dy = 0;
        last = tMs;
        return { x, y };
      }
      if (tMs <= last) return { x, y };
      const dt = (tMs - last) / 1000;
      const ad = smoothing(dCutoff, dt);
      dx += ad * ((p.x - x) / dt - dx);
      dy += ad * ((p.y - y) / dt - dy);
      const a = smoothing(minCutoff + beta * Math.hypot(dx, dy) * unitPx, dt);
      x += a * (p.x - x);
      y += a * (p.y - y);
      last = tMs;
      return { x, y };
    },
    reset() {
      x = null;
      y = null;
      dx = 0;
      dy = 0;
      last = null;
    },
  };
}

/** The 4 fixed image points the homography filter works on. */
export function filterPoints(width, height) {
  return [[0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75]].map(([u, v]) => ({ x: u * width, y: v * height }));
}

// Picture pixels per scene unit around scene point s.
function localScale(H, s) {
  const eps = 0.01;
  const a = mapPoint(H, s);
  const bx = mapPoint(H, { x: s.x + eps, y: s.y });
  const by = mapPoint(H, { x: s.x, y: s.y + eps });
  const det = (bx.x - a.x) * (by.y - a.y) - (bx.y - a.y) * (by.x - a.x);
  return Math.sqrt(Math.abs(det)) / eps;
}

/**
 * Filters a homography (scene -> picture) over time.
 * filter(H, tMs, { width, height, ref }) where width x height is the picture
 * size and ref an optional scene point known to be in front of the camera.
 * When a fixed point does not look at the screen plane in front of the
 * camera, the filter restarts and returns H unchanged.
 */
export function createHomographyFilter(options = {}) {
  const filters = Array.from({ length: 4 }, () => createPointFilter(options));
  let size = null;
  const reset = () => filters.forEach((f) => f.reset());
  return {
    filter(H, tMs, { width, height, ref = null }) {
      const key = `${width}x${height}`;
      if (key !== size) {
        reset();
        size = key;
      }
      const inv = invert3(H);
      if (!inv) {
        reset();
        return H;
      }
      const image = filterPoints(width, height);
      const sign = ref ? Math.sign(homogeneousW(H, ref)) : 0;
      const scene = [];
      for (const p of image) {
        const s = mapPoint(inv, p);
        if (!Number.isFinite(s.x) || !Number.isFinite(s.y)) {
          reset();
          return H;
        }
        const ws = Math.sign(homogeneousW(H, s));
        if ((sign && ws !== sign) || (scene.length && ws !== scene[0].sign)) {
          reset();
          return H;
        }
        scene.push({ s, sign: ws, unitPx: localScale(H, s) });
      }
      const smoothed = scene.map(({ s, unitPx }, i) => filters[i].filter(s, tMs, unitPx));
      const solved = solveHomography(smoothed.map((from, i) => ({ from, to: image[i] })));
      if (!solved.ok) {
        reset();
        return H;
      }
      return solved.H;
    },
    reset,
  };
}
