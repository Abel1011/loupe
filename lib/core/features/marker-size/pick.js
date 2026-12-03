// Pairing detected Markers with the right layout while the Marker_Size
// changes. Pure: runs in Node.
//
// For a short time after a change a phone may see the old Marker_Frame or the
// new one, and the same id sits at a different scene place in each. The
// detected Markers are solved against both layouts and the better fit wins.

import { solveMarkerHomography } from '../../tracking.js';

/** Frames in a row that must favour the new layout before the change ends. */
export const CHANGE_FRAMES = 3;
/** A change ends after this long even when no layout has won clearly. */
export const CHANGE_MAX_MS = 2000;
/** Error counted for each detected corner whose id the layout does not hold, in px. */
export const MISSING_PX = 50;

/** RMS reprojection error of every detected corner through H; ids the layout lacks count MISSING_PX each. */
function layoutError(H, detected, layout) {
  const byId = new Map(layout.map((m) => [m.id, m]));
  let sum = 0;
  let n = 0;
  for (const d of detected) {
    const m = byId.get(d.id);
    for (let k = 0; k < 4; k++) {
      n++;
      if (!m) {
        sum += MISSING_PX * MISSING_PX;
        continue;
      }
      const from = m.corners[k];
      const to = d.corners[k];
      const w = H[6] * from.x + H[7] * from.y + H[8];
      const x = (H[0] * from.x + H[1] * from.y + H[2]) / w;
      const y = (H[3] * from.x + H[4] * from.y + H[5]) / w;
      sum += (x - to.x) ** 2 + (y - to.y) ** 2;
    }
  }
  return n ? Math.sqrt(sum / n) : Infinity;
}

/**
 * pickLayout(detected, layouts) -> { index, H, ref, error, errors } | null
 * Solves the detected Markers ([{ id, corners }]) against each layout (using
 * only the ids the layout holds) and keeps the solve with the lowest RMS
 * reprojection error over all detected corners. On a tie the earlier layout
 * wins. Returns null when no layout gives a Homography.
 */
export function pickLayout(detected, layouts) {
  let best = null;
  const errors = [];
  layouts.forEach((layout, index) => {
    const solved = detected.length ? solveMarkerHomography(detected, layout) : { ok: false };
    const error = solved.ok ? layoutError(solved.H, detected, layout) : Infinity;
    errors.push(error);
    if (solved.ok && (!best || error < best.error)) best = { index, H: solved.H, ref: solved.ref, error };
  });
  return best ? { ...best, errors } : null;
}

/**
 * One Marker_Size change. step(detected, nowMs) is called for each camera
 * frame: it returns { pick, done }. The change is done when the new layout
 * (the second one) won on CHANGE_FRAMES frames in a row, or CHANGE_MAX_MS
 * after it started. Frames with no solvable Markers neither count nor reset.
 */
export function createLayoutChange(oldLayout, newLayout, startMs = null) {
  const layouts = [oldLayout, newLayout];
  let start = startMs; // null: the time of the first step
  let streak = 0;
  let done = false;
  return {
    layouts,
    get done() {
      return done;
    },
    step(detected, nowMs) {
      if (done) return { pick: null, done: true };
      start ??= nowMs;
      const pick = pickLayout(detected, layouts);
      if (pick) streak = pick.index === 1 ? streak + 1 : 0;
      if (streak >= CHANGE_FRAMES || nowMs - start >= CHANGE_MAX_MS) done = true;
      return { pick, done };
    },
  };
}
