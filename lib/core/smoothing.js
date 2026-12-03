// One-Euro filter (Casiez, Roussel and Vogel, CHI 2012): a low-pass filter
// whose cutoff frequency rises with speed. While the phone is still the
// cutoff is low and detection jitter is smoothed away; when the phone moves
// the cutoff rises and the filter follows with almost no lag.
//
// The lens filters the homography through the picture positions of the four
// scene corners, so the filter works in pixels of the detection picture
// (about 540 x 960), whatever the camera resolution.

import { mapPoint, solveHomography } from './geometry/homography.js';

/**
 * minCutoff: cutoff in Hz while still (lower = smoother).
 * beta: how fast the cutoff rises with speed, per pixel per second
 *       (higher = less lag; the lag on a steady motion is at most 1 / (2π beta) px).
 * dCutoff: cutoff in Hz for the speed estimate.
 * resetAfterMs: a gap longer than this restarts the filter at the new value.
 */
export const ONE_EURO_DEFAULTS = Object.freeze({ minCutoff: 1.5, beta: 0.1, dCutoff: 1, resetAfterMs: 500 });

function smoothing(cutoff, dtSeconds) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dtSeconds);
}

/** A One-Euro filter for one number. filter(value, tMs) returns the filtered value. */
export function createOneEuroFilter(options = {}) {
  const { minCutoff, beta, dCutoff, resetAfterMs } = { ...ONE_EURO_DEFAULTS, ...options };
  let x = null;
  let dx = 0;
  let last = null;
  return {
    filter(value, tMs) {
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
      const cutoff = minCutoff + beta * Math.abs(dx);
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
 * Filters a homography (scene -> detection picture) over time: each picture
 * coordinate of the four scene corners goes through its own One-Euro filter,
 * and the homography is solved again from the filtered corners.
 */
export function createHomographyFilter({ sceneW, sceneH, ...options }) {
  const corners = [
    { x: 0, y: 0 },
    { x: sceneW, y: 0 },
    { x: sceneW, y: sceneH },
    { x: 0, y: sceneH },
  ];
  const filters = Array.from({ length: 8 }, () => createOneEuroFilter(options));
  const reset = () => filters.forEach((f) => f.reset());
  return {
    filter(H, tMs) {
      const points = corners.map((c) => mapPoint(H, c));
      if (!points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) {
        reset();
        return H;
      }
      const smoothed = points.map((p, i) => ({ x: filters[2 * i].filter(p.x, tMs), y: filters[2 * i + 1].filter(p.y, tMs) }));
      const solved = solveHomography(corners.map((from, i) => ({ from, to: smoothed[i] })));
      if (!solved.ok) {
        reset();
        return H;
      }
      return solved.H;
    },
    reset,
  };
}
