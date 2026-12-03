// Marker frame: where the screen page draws its markers, and which ids it uses.
//
// A frame has 24 markers along the whole border of the scene: 7 along the top,
// 5 down the right side, 7 along the bottom and 5 up the left side. Ids are
// numbered clockwise from the top-left marker. Each screen uses one block of
// 24 consecutive dictionary ids, chosen by its screen number.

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
 * Markers of a frame in scene coordinates:
 * [{ id, x, y, size, corners: [TL, TR, BR, BL] }], clockwise from the top-left
 * marker. Every marker and its quiet zone lies inside the scene rectangle.
 */
export function buildMarkerFrame(sceneW, sceneH, blockIndex) {
  const size = markerSize(sceneW, sceneH);
  const cell = size / 6;
  const m = cell; // the quiet zone runs to the scene edge
  const xs = Array.from({ length: 7 }, (_, i) => m + (i * (sceneW - 2 * m - size)) / 6);
  const ys = Array.from({ length: 7 }, (_, j) => m + (j * (sceneH - 2 * m - size)) / 6);
  const spots = [];
  for (let i = 0; i < 7; i++) spots.push([xs[i], ys[0]]); // top, left to right
  for (let j = 1; j < 6; j++) spots.push([xs[6], ys[j]]); // right, top to bottom
  for (let i = 6; i >= 0; i--) spots.push([xs[i], ys[6]]); // bottom, right to left
  for (let j = 5; j >= 1; j--) spots.push([xs[0], ys[j]]); // left, bottom to top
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
