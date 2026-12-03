// Marker frame: where the screen page draws its markers, and which ids it uses.
//
// With the default marker size a frame has 24 markers along the whole border
// of the scene: 7 along the top, 5 down the right side, 7 along the bottom and
// 5 up the left side. Larger markers give fewer of them (see markerLayout).
// Ids are numbered clockwise from the top-left marker. Each screen uses one
// block of 24 consecutive dictionary ids, chosen by its screen number.

import { DICTIONARY } from './dictionary.js';

export const MARKERS_PER_FRAME = 24;

/** Number of whole marker blocks in the dictionary. */
export const BLOCK_COUNT = Math.floor(DICTIONARY.length / MARKERS_PER_FRAME);

/** Block index for a screen number given by the relay. */
export function blockIndexForScreen(screenNumber) {
  return ((screenNumber % BLOCK_COUNT) + BLOCK_COUNT) % BLOCK_COUNT;
}

/** Id range [start, end) of a block. */
export function blockRange(blockIndex) {
  const start = blockIndex * MARKERS_PER_FRAME;
  return { start, end: start + MARKERS_PER_FRAME };
}

/** The set of marker ids in a block. */
export function blockIds(blockIndex) {
  const { start, end } = blockRange(blockIndex);
  const ids = new Set();
  for (let id = start; id < end; id++) ids.add(id);
  return ids;
}

/**
 * Size of one marker (outer black border) in scene units: a tenth of the
 * shorter scene side. A marker is 6 cells wide: 1 border cell on each side of
 * the 4x4 bit grid. The white quiet zone is one more cell around it.
 */
export function markerSize(sceneW, sceneH) {
  return Math.round(Math.min(sceneW, sceneH) / 10);
}

/**
 * Markers of a frame for a given marker size, in scene coordinates:
 * [{ id, x, y, size, corners: [TL, TR, BR, BL] }], clockwise from the top-left
 * marker. Every marker and its quiet zone lies inside the scene rectangle, and
 * no two quiet zones overlap.
 *
 * Each quiet-zone box has side q = 4·size/3, so fit(E) = floor(E / q) boxes fit
 * along an edge of length E. Each shorter edge gets kS = fit(shorter side)
 * markers and each longer edge kL = min(fit(longer side), 14 − kS), corners
 * included and evenly spaced. The total 2·kS + 2·kL − 4 is at most 24 and never
 * grows as the size grows. An inset (default 0) keeps a band of that width
 * free along the scene edge: the frame is laid out in the scene shrunk by the
 * inset on every side (Faint_Markers draw a light band there). With the default
 * size and no inset this is the 24-marker frame (7 markers along every edge). Throws when not even the four corners fit.
 */
export function markerLayout(sceneW, sceneH, blockIndex, size, inset = 0) {
  if (!(Number.isFinite(size) && size > 0)) {
    throw new Error(`Marker size must be a positive number, got ${size}`);
  }
  if (!(Number.isFinite(inset) && inset >= 0)) {
    throw new Error(`Marker inset must be zero or a positive number, got ${inset}`);
  }
  const cell = size / 6;
  const q = size + 2 * cell;
  const fit = (edge) => Math.floor(edge / q);
  const shorter = Math.min(sceneW, sceneH) - 2 * inset;
  const longer = Math.max(sceneW, sceneH) - 2 * inset;
  if (fit(shorter) < 2) {
    throw new Error(
      `Marker size ${size} is too large for a ${sceneW}x${sceneH} scene: the four corner markers do not fit`,
    );
  }
  // Keep at least the two corners on each longer edge (only matters for sizes
  // far below the default, where fit(shorter side) would exceed 12).
  const kS = Math.min(fit(shorter), 12);
  const kL = Math.min(fit(longer), 14 - kS);
  const nx = sceneW >= sceneH ? kL : kS; // markers along the top and bottom
  const ny = sceneW >= sceneH ? kS : kL; // markers along the left and right
  const m = cell + inset; // the quiet zone runs to the scene edge, or to the inset band
  const xs = Array.from({ length: nx }, (_, i) => m + (i * (sceneW - 2 * m - size)) / (nx - 1));
  const ys = Array.from({ length: ny }, (_, j) => m + (j * (sceneH - 2 * m - size)) / (ny - 1));
  const spots = [];
  for (let i = 0; i < nx; i++) spots.push([xs[i], ys[0]]); // top, left to right
  for (let j = 1; j < ny - 1; j++) spots.push([xs[nx - 1], ys[j]]); // right, top to bottom
  for (let i = nx - 1; i >= 0; i--) spots.push([xs[i], ys[ny - 1]]); // bottom, right to left
  for (let j = ny - 2; j >= 1; j--) spots.push([xs[0], ys[j]]); // left, bottom to top
  const { start } = blockRange(blockIndex);
  return spots.map(([x, y], k) => ({
    id: start + k,
    x,
    y,
    size,
    corners: [
      { x, y },
      { x: x + size, y },
      { x: x + size, y: y + size },
      { x, y: y + size },
    ],
  }));
}

/**
 * The marker frame of a scene. Without a size it uses markerSize(sceneW,
 * sceneH) and gives the 24-marker frame; a larger size gives fewer markers
 * (see markerLayout).
 */
export function buildMarkerFrame(sceneW, sceneH, blockIndex, sizeScenePx = markerSize(sceneW, sceneH), inset = 0) {
  return markerLayout(sceneW, sceneH, blockIndex, sizeScenePx, inset);
}
