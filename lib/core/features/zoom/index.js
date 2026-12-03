// Zoom logic: the pure part of the `zoom` Feature. Runs in Node, no browser globals.

/** Smallest and largest Zoom_Factor. */
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 6;

/** Clamps a Zoom_Factor to 1..6; anything that is not a finite number gives 1. */
export function clampZoom(n) {
  const z = Number(n);
  if (!Number.isFinite(z)) return ZOOM_MIN;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
}

/**
 * The Zoom_Factor after a two-finger pinch: the factor at the start scaled by
 * how much the distance between the fingers changed, clamped to 1..6.
 * A start distance that is not positive leaves the start factor unchanged.
 */
export function pinchZoom(startZoom, startDistance, distance) {
  if (!(startDistance > 0) || !Number.isFinite(distance) || distance < 0) return clampZoom(startZoom);
  return clampZoom(startZoom * (distance / startDistance));
}
