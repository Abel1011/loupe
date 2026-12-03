// Marker frame: where the screen page draws its markers, and which ids it uses.
//
// The markers sit in a strip along the four edges of the whole window (the screen
// canvas), not on the scene. The scene is fitted inside the strip's inner rectangle
// (see frameGeometry). Marker positions are scene coordinates that reach outside the
// scene rectangle: negative, or beyond the scene's width and height. The window
// rectangle in scene coordinates is win = [x, y, w, h]; the screen sends it to the
// phones with the marker side and whether the faint strip is on.
//
// A marker is 6 cells wide (1 border cell on each side of the 4x4 bit grid), so its
// side is 6 cells. Around it lies a quiet zone of one cell, q = side / 6. The strip is
// side + 2q deep, so the quiet zones touch the window edge and the scene's inner edge.
// Faint colours need more room: 0.75 · side more, so the markers stay centred in a
// deeper strip. The markers' centres lie on the strip's centre line, evenly spaced along
// each edge, corners included, 24 at most.
//
// Ids are numbered clockwise from the top-left marker. Each screen uses one block of
// 24 consecutive dictionary ids, chosen by its screen number.

import { DICTIONARY } from './dictionary.js';

export const MARKERS_PER_FRAME = 24;

/** Marker side as a share of the window's shorter side, at Marker_Scale 1 on a laptop screen. */
export const MARKER_BASE = 0.068;
/** The same share on a projector, where the camera is far away. */
export const MARKER_BASE_PROJECTOR = 0.1;
/** The smallest marker side, in device pixels. */
export const MARKER_MIN_SIDE = 36;
/** The largest marker side, as a share of the window's shorter side (before rounding down to a multiple of 6). */
export const MARKER_MAX_SHARE = 0.22;
/** Extra strip depth while faint colours are on, in marker sides. */
export const FAINT_EXTRA = 0.75;

/**
 * The marker side in device pixels for a window w x h: round(min(w, h) · base · scale / 6) · 6,
 * with base MARKER_BASE (MARKER_BASE_PROJECTOR for a projector), kept between
 * MARKER_MIN_SIDE and floor(min(w, h) · MARKER_MAX_SHARE / 6) · 6. A multiple of 6, so
 * a cell (and the quiet zone, one cell) is a whole number of pixels.
 */
export function markerSize(w, h, { scale = 1, projector = false } = {}) {
  if (!(Number.isFinite(scale) && scale > 0)) throw new Error(`Marker scale must be a positive number, got ${scale}`);
  const shorter = Math.min(w, h);
  const base = projector ? MARKER_BASE_PROJECTOR : MARKER_BASE;
  const raw = Math.round((shorter * base * scale) / 6) * 6;
  const largest = Math.max(6, Math.floor((shorter * MARKER_MAX_SHARE) / 6) * 6);
  return Math.min(largest, Math.max(MARKER_MIN_SIDE, raw));
}

/**
 * Depth of the strip along the window edges for markers of side `size`: the marker and its
 * two quiet zones, size + 2 · size / 6; with `faint` also FAINT_EXTRA · size.
 */
export const stripDepth = (size, { faint = false } = {}) => size + (2 * size) / 6 + (faint ? FAINT_EXTRA * size : 0);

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
 * Markers of a frame for a given marker side, laid out along the edges of a
 * rectangle w x h (the window) with its top-left corner at (0, 0):
 * [{ id, x, y, size, corners: [TL, TR, BR, BL] }], clockwise from the top-left
 * marker. `faint` makes the strip deeper (see stripDepth).
 *
 * The marker centres lie on the strip's centre line, strip / 2 in from each edge.
 * Along an edge the centres run from one corner centre to the next, so the span is
 * the edge minus the strip. Two markers are at least 4/3 · size apart (their quiet
 * zones do not overlap), so an edge of span L holds at most fit = floor(L / (4/3 · size)) + 1
 * markers. The frame has at most MARKERS_PER_FRAME markers, that is 12 gaps in all
 * (nx - 1 along the top, ny - 1 down the side, counted once each way). When fits allow
 * more, the 12 gaps are shared in proportion to the two spans, so the gaps along
 * the long and the short edge come out close to each other; otherwise every edge gets
 * its fit. Throws when not even the four corners fit.
 */
export function markerLayout(w, h, blockIndex, size, { faint = false } = {}) {
  if (!(Number.isFinite(size) && size > 0)) {
    throw new Error(`Marker size must be a positive number, got ${size}`);
  }
  const strip = stripDepth(size, { faint });
  const spanX = w - strip;
  const spanY = h - strip;
  const pitch = (4 / 3) * size;
  const fit = (span) => Math.floor(span / pitch + 1e-9) + 1;
  if (!(fit(spanX) >= 2 && fit(spanY) >= 2)) {
    throw new Error(`Marker size ${size} is too large for a ${w}x${h} screen: the four corner markers do not fit`);
  }
  const maxGapsX = fit(spanX) - 1;
  const maxGapsY = fit(spanY) - 1;
  const gapTotal = MARKERS_PER_FRAME / 2;
  let gapsX = maxGapsX;
  let gapsY = maxGapsY;
  if (gapsX + gapsY > gapTotal) {
    gapsX = Math.min(Math.max(Math.round((gapTotal * spanX) / (spanX + spanY)), 1), maxGapsX, gapTotal - 1);
    gapsY = gapTotal - gapsX;
    if (gapsY > maxGapsY) {
      gapsY = maxGapsY;
      gapsX = Math.min(Math.max(gapTotal - gapsY, 1), maxGapsX);
    }
  }
  const nx = gapsX + 1; // markers along the top and bottom
  const ny = gapsY + 1; // markers along the left and right
  const m = (strip - size) / 2; // the marker's top-left corner on the centre line of the strip
  const xs = Array.from({ length: nx }, (_, i) => m + (i * spanX) / gapsX);
  const ys = Array.from({ length: ny }, (_, j) => m + (j * spanY) / gapsY);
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
 * markerSize(w, h).
 */
export function buildMarkerFrame(w, h, blockIndex, size = markerSize(w, h), options) {
  return markerLayout(w, h, blockIndex, size, options);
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
export function buildWindowFrame(win, blockIndex, size, options) {
  if (!isWindowRect(win)) throw new Error(`Marker area must be [x, y, w, h] with a positive w and h, got ${JSON.stringify(win)}`);
  const [ox, oy, w, h] = win;
  return markerLayout(w, h, blockIndex, size, options).map((m) => ({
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
 *   side   = markerSize(winW, winH, { scale, projector })
 *   q      = side / 6, the quiet zone
 *   strip  = stripDepth(side, { faint })
 *   inner  = { x: strip, y: strip, w: winW - 2 strip, h: winH - 2 strip }
 *   s      = min(inner.w / sceneW, inner.h / sceneH), the scene centred in inner
 *
 * Returns
 *   sizePx   marker side in window pixels
 *   quietPx  quiet zone in window pixels (sizePx / 6)
 *   stripPx  strip depth in window pixels
 *   inner    { x, y, w, h } in window pixels
 *   fit      { scale, offsetX, offsetY }: scene unit -> window pixel, x = offsetX + scale · u
 *   faint    whether the strip is the deeper one for faint colours
 *   size     marker side in scene units (what the marker-frame message carries)
 *   win      [x, y, w, h]: the window rectangle in scene units, rounded to a
 *            millionth so the screen and the phones build the same frame
 * Throws when the two corner markers of an edge do not fit (the layout rule).
 */
export function frameGeometry({ sceneW, sceneH, winW, winH, scale = 1, projector = false, faint = false }) {
  if (!(sceneW > 0 && sceneH > 0 && winW > 0 && winH > 0)) throw new Error('frameGeometry: scene and screen sizes must be positive');
  if (!(Number.isFinite(scale) && scale > 0)) throw new Error(`frameGeometry: scale must be a positive number, got ${scale}`);
  faint = Boolean(faint);
  const sizePx = markerSize(winW, winH, { scale, projector });
  const stripPx = stripDepth(sizePx, { faint });
  const inner = { x: stripPx, y: stripPx, w: winW - 2 * stripPx, h: winH - 2 * stripPx };
  if (!(inner.w > 0 && inner.h > 0)) {
    throw new Error(`Marker scale ${scale} is too large for a ${winW}x${winH} screen: no room is left for the scene`);
  }
  const s = Math.min(inner.w / sceneW, inner.h / sceneH);
  const offsetX = inner.x + (inner.w - sceneW * s) / 2;
  const offsetY = inner.y + (inner.h - sceneH * s) / 2;
  const win = [sent(-offsetX / s), sent(-offsetY / s), sent(winW / s), sent(winH / s)];
  const size = sent(sizePx / s);
  markerLayout(win[2], win[3], 0, size, { faint }); // throws when the corner markers do not fit
  return { sizePx, quietPx: sizePx / 6, stripPx, inner, fit: { scale: s, offsetX, offsetY }, faint, size, win };
}
