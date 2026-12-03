// Marker frame: where the screen page draws its markers, and which ids it uses.
//
// With the default marker size a frame has 24 markers along the whole border
// of the window: 7 along the top, 5 down the right side, 7 along the bottom and
// 5 up the left side. Larger markers give fewer of them (see markerLayout).
// Ids are numbered clockwise from the top-left marker. Each screen uses one
// block of 24 consecutive dictionary ids, chosen by its screen number.
//
// The markers sit in a light strip along the four edges of the whole window
// (the screen canvas), not on the scene. The scene is fitted inside the strip's
// inner rectangle (see frameGeometry). Marker positions are scene coordinates
// that reach outside the scene rectangle: negative, or beyond the scene's width
// and height. The window rectangle in scene coordinates is win = [x, y, w, h];
// the screen sends it to the phones with the marker size.

import { DICTIONARY } from './dictionary.js';

export const MARKERS_PER_FRAME = 24;

/**
 * Light margin between the window's edge and the quiet zones of the markers, in marker
 * sides. The strip is therefore (4/3 + STRIP_MARGIN) marker sides deep. Without it a
 * quiet zone would touch the dark room around the screen, which pulls the Detector's
 * local mean down and loses faint markers: at 0.5 some views of the simulator lose
 * them, from 0.75 every view keeps them (tests/features/faint-markers-*.test.js).
 */
export const STRIP_MARGIN = 0.75;

/** Depth of the strip along the window edges for markers of side `size`. */
export const stripDepth = (size) => size * (4 / 3 + STRIP_MARGIN);

/** The scene keeps at least this share of the window's shorter side, so the scale stops growing there. */
export const MIN_SCENE_SHARE = 0.1;

/**
 * The largest Marker_Scale the frame allows: the strip, 2 · stripDepth on the shorter
 * side, leaves the scene MIN_SCENE_SHARE of that side. About 2.16 with the default margin.
 */
export const maxMarkerScale = () => (1 - MIN_SCENE_SHARE) / (0.2 * (4 / 3 + STRIP_MARGIN));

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
 * Size of one marker (outer dark border) in the units of a rectangle w x h (the
 * window): a tenth of its shorter side. A marker is 6 cells wide: 1 border cell
 * on each side of the 4x4 bit grid. The light quiet zone is one more cell
 * around it.
 */
export function markerSize(w, h) {
  return Math.round(Math.min(w, h) / 10);
}

/**
 * Markers of a frame for a given marker size, laid out along the edges of a
 * rectangle w x h (the window) with its top-left corner at (0, 0):
 * [{ id, x, y, size, corners: [TL, TR, BR, BL] }], clockwise from the top-left
 * marker. Every marker and its quiet zone lies inside the rectangle, and no two
 * quiet zones overlap. The markers sit in a strip along the four edges, STRIP_MARGIN
 * marker sides inside the rectangle's edge (see stripDepth).
 *
 * Each quiet-zone box has side q = 4·size/3, and the boxes lie in the rectangle
 * shrunk by pad = STRIP_MARGIN·size on every side, so fit(E) = floor((E − 2·pad) / q)
 * boxes fit along an edge of length E. Each shorter edge gets kS = fit(shorter side)
 * markers and each longer edge kL = min(fit(longer side), 14 − kS), corners
 * included and evenly spaced. The total 2·kS + 2·kL − 4 is at most 24 and never
 * grows as the size grows. With the default size (a tenth of the shorter side) a
 * 16:9 window gets the full 24 markers: 6 down each side and 8 along the top and
 * bottom. Throws when not even the four corners fit.
 */
export function markerLayout(sceneW, sceneH, blockIndex, size) {
  if (!(Number.isFinite(size) && size > 0)) {
    throw new Error(`Marker size must be a positive number, got ${size}`);
  }
  const cell = size / 6;
  const pad = size * STRIP_MARGIN;
  const q = size + 2 * cell;
  const fit = (edge) => Math.floor(edge / q);
  const shorter = Math.min(sceneW, sceneH) - 2 * pad;
  const longer = Math.max(sceneW, sceneH) - 2 * pad;
  if (fit(shorter) < 2) {
    throw new Error(
      `Marker size ${size} is too large for a ${sceneW}x${sceneH} screen: the four corner markers do not fit`,
    );
  }
  // Keep at least the two corners on each longer edge (only matters for sizes
  // far below the default, where fit(shorter side) would exceed 12).
  const kS = Math.min(fit(shorter), 12);
  const kL = Math.min(fit(longer), 14 - kS);
  const nx = sceneW >= sceneH ? kL : kS; // markers along the top and bottom
  const ny = sceneW >= sceneH ? kS : kL; // markers along the left and right
  const m = cell + pad; // the quiet zone starts one margin inside the edge of the rectangle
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
 * The marker frame of a rectangle w x h at the origin. Without a size it uses
 * markerSize(w, h) and gives the 24-marker frame; a larger size gives fewer
 * markers (see markerLayout).
 */
export function buildMarkerFrame(w, h, blockIndex, size = markerSize(w, h)) {
  return markerLayout(w, h, blockIndex, size);
}

/** True when `win` is [x, y, w, h] of finite numbers with a positive width and height. */
export function isWindowRect(win) {
  return Array.isArray(win) && win.length === 4 && win.every(Number.isFinite) && win[2] > 0 && win[3] > 0;
}

/**
 * The marker frame of a window given in scene coordinates: `win = [x, y, w, h]`,
 * the window rectangle (the strip's outer edge) in scene units, usually with
 * negative x and y. Same layout as buildMarkerFrame(w, h, ...) moved by (x, y),
 * so the markers lie in the strip around the scene. The screen and the phones
 * both build the frame this way from the retained marker-frame message.
 */
export function buildWindowFrame(win, blockIndex, size) {
  if (!isWindowRect(win)) throw new Error(`Marker area must be [x, y, w, h] with a positive w and h, got ${JSON.stringify(win)}`);
  const [ox, oy, w, h] = win;
  return markerLayout(w, h, blockIndex, size).map((m) => ({
    id: m.id,
    x: m.x + ox,
    y: m.y + oy,
    size: m.size,
    corners: m.corners.map((c) => ({ x: c.x + ox, y: c.y + oy })),
  }));
}

/** Decimals kept in the numbers sent to the phones (about a millionth of a scene unit). */
const SENT_DECIMALS = 1e6;
const sent = (v) => Math.round(v * SENT_DECIMALS) / SENT_DECIMALS;

/**
 * Where everything goes in a window of winW x winH pixels (the screen canvas, or
 * the part of it kept for the frame) for a scene of sceneW x sceneH units.
 *
 * Rule: the marker side is `scale` × a tenth of the window's shorter side, in
 * pixels. The strip along the four window edges is stripDepth(marker side) deep:
 * the quiet-zone box (4/3 of the marker side) plus the light margin. The scene keeps its aspect ratio and is centred in
 * the rectangle inside the strip, at the largest scale that fits; the room left
 * over (letterbox) lies between the strip and the scene.
 *
 * Returns
 *   sizePx   marker side in window pixels
 *   stripPx  strip depth in window pixels
 *   fit      { scale, offsetX, offsetY }: scene unit -> window pixel, x = offsetX + scale · u
 *   size     marker side in scene units (what the marker-frame message carries)
 *   win      [x, y, w, h]: the window rectangle in scene units, rounded to a
 *            millionth so the screen and the phones build the same frame
 * Throws when the two corner markers of an edge do not fit (the layout rule).
 */
export function frameGeometry({ sceneW, sceneH, winW, winH, scale = 1 }) {
  if (!(sceneW > 0 && sceneH > 0 && winW > 0 && winH > 0)) throw new Error('frameGeometry: scene and screen sizes must be positive');
  if (!(Number.isFinite(scale) && scale > 0)) throw new Error(`frameGeometry: scale must be a positive number, got ${scale}`);
  const sizePx = (scale * Math.min(winW, winH)) / 10;
  const stripPx = stripDepth(sizePx);
  const innerW = winW - 2 * stripPx;
  const innerH = winH - 2 * stripPx;
  if (!(innerW > 0 && innerH > 0)) {
    throw new Error(`Marker scale ${scale} is too large for a ${winW}x${winH} screen: no room is left for the scene`);
  }
  const s = Math.min(innerW / sceneW, innerH / sceneH);
  const offsetX = stripPx + (innerW - sceneW * s) / 2;
  const offsetY = stripPx + (innerH - sceneH * s) / 2;
  const win = [sent(-offsetX / s), sent(-offsetY / s), sent(winW / s), sent(winH / s)];
  const size = sent(sizePx / s);
  markerLayout(win[2], win[3], 0, size); // throws when the corner markers do not fit
  return { sizePx, stripPx, fit: { scale: s, offsetX, offsetY }, size, win };
}
