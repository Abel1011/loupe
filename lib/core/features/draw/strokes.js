// Drawing board logic that needs no browser: turning a touch into a scene
// point, deciding when points may be added, and buffering the points of one
// Stroke so they go to the Host at least every 50 ms, rounded to 0.1 scene
// units. Pure: runs in Node with no browser globals.

import { unmapPoint } from '../../geometry/homography.js';

/** A Stroke's new points go to the Host at least this often (ms). */
export const FLUSH_MS = 50;

/** Stroke points are rounded to this many scene units. */
export const ROUND_UNITS = 0.1;

/** Rounds a scene coordinate to 0.1 units (never -0). */
export function roundUnits(value) {
  const r = Math.round(value / ROUND_UNITS) * ROUND_UNITS;
  return Math.round(r * 10) / 10 + 0;
}

/**
 * The scene point under a touch: the touch point in CSS pixels mapped back
 * through the inverse of `Hcss`, the Homography in use for the shown frame
 * (scene -> CSS pixels, zoom and frozen frame included).
 * Returns { x, y }, or null when there is no Homography or it cannot be inverted.
 */
export function touchToScene(Hcss, css) {
  if (!Array.isArray(Hcss) || Hcss.length !== 9 || !css || !Number.isFinite(css.x) || !Number.isFinite(css.y)) return null;
  const p = unmapPoint(Hcss, css);
  return Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
}

/**
 * True when Stroke points may be added: the live camera tracks the screen, or
 * the Frozen_View shows a frame that did. While Tracking_Lost holds and the
 * Frozen_View is off, no point is added.
 * view: { frozen, frozenTracked } as returned by the lens view hook.
 */
export function canAddPoints({ tracking, view } = {}) {
  if (view?.frozen) return Boolean(view.frozenTracked);
  return Boolean(tracking);
}

/**
 * createStrokeBuffer({ width, flushMs }) -> buffer
 *
 * Collects the points of one Stroke at a time and hands back messages
 * { id, width, points: [[x, y], ...], end } for the Host. `t` is a time in ms
 * on any steady clock, the same one for every call.
 *
 *   add({ x, y }, t)  adds a point (opening a Stroke if none is open);
 *                     returns a message when the oldest waiting point is
 *                     flushMs old, else null
 *   poll(t)           returns a message when the oldest waiting point is
 *                     flushMs old, else null
 *   msUntilDue(t)     ms until poll(t) will return a message, or null when
 *                     no point is waiting. Calling poll() that late keeps the
 *                     50 ms promise.
 *   end(t)            finishes the open Stroke: returns its last message
 *                     (end: true) or null when none is open
 *   points()          every point of the open Stroke so far, [{ x, y }]
 *   isOpen            whether a Stroke is open
 *   reset()           forgets the open Stroke without a message
 */
export function createStrokeBuffer({ width = 8, flushMs = FLUSH_MS } = {}) {
  let seq = 0;
  let open = false;
  let id = 0;
  let pending = [];
  let pendingSince = 0;
  let all = [];

  // Within a microsecond of the deadline counts as due, so float rounding cannot make a wake-up loop.
  const dueIn = (t) => {
    const left = pendingSince + flushMs - t;
    return left > 1e-6 ? left : 0;
  };

  function flush(end) {
    const message = { id, width, points: pending, end };
    pending = [];
    return message;
  }

  return {
    add(point, t) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new TypeError('add: expected a point { x, y }');
      if (!open) {
        open = true;
        id = ++seq;
        all = [];
        pending = [];
      }
      const x = roundUnits(point.x);
      const y = roundUnits(point.y);
      const last = all.at(-1);
      if (last && last.x === x && last.y === y) return pending.length && dueIn(t) === 0 ? flush(false) : null;
      all.push({ x, y });
      if (!pending.length) pendingSince = t;
      pending.push([x, y]);
      return dueIn(t) === 0 ? flush(false) : null;
    },
    poll(t) {
      return pending.length && dueIn(t) === 0 ? flush(false) : null;
    },
    msUntilDue(t) {
      return pending.length ? dueIn(t) : null;
    },
    end() {
      if (!open) return null;
      const message = flush(true);
      open = false;
      all = [];
      return message;
    },
    points: () => all.map((p) => ({ ...p })),
    get isOpen() {
      return open;
    },
    reset() {
      open = false;
      pending = [];
      all = [];
    },
  };
}
