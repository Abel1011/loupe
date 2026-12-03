// Logic of the `draw` Feature that runs in Node: the Stroke buffer of the
// lens (strokes.js) and the Board of the screen, which checks Stroke messages
// from phones and keeps the Strokes. Pure: no browser globals.

export * from './strokes.js';

/** Most points one message may carry. A phone sends a few every 50 ms. */
export const MAX_POINTS_PER_MESSAGE = 200;
/** Most points one Stroke keeps; later points are ignored. */
export const MAX_POINTS_PER_STROKE = 20000;
/** Most Strokes the Board keeps; the oldest go first. */
export const MAX_STROKES = 2000;
/** Stroke width limits, in scene units. */
export const MIN_WIDTH = 0.5;
export const MAX_WIDTH = 500;

const COORDINATE_LIMIT = 1e6;

/**
 * Checks a Stroke message from a phone: { id, width, points: [[x, y], ...], end }.
 * Returns { id, width, points: [{ x, y }], end }, or null when the message is
 * not a valid Stroke message. Width is limited to MIN_WIDTH..MAX_WIDTH.
 */
export function parseStrokeMessage(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { id, width, points, end } = body;
  if (!Number.isSafeInteger(id) || id < 0) return null;
  if (!Number.isFinite(width)) return null;
  if (!Array.isArray(points) || points.length > MAX_POINTS_PER_MESSAGE) return null;
  const out = [];
  for (const p of points) {
    if (!Array.isArray(p) || p.length !== 2) return null;
    const [x, y] = p;
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > COORDINATE_LIMIT || Math.abs(y) > COORDINATE_LIMIT) return null;
    out.push({ x, y });
  }
  return { id, width: Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width)), points: out, end: end === true };
}

const copyStroke = (s) => ({ id: s.id, phoneId: s.phoneId, color: s.color, width: s.width, done: s.done, points: s.points.map((p) => ({ ...p })) });

/**
 * createBoard({ maxStrokes }) -> board
 *   apply(phoneId, message, color)  adds a parsed Stroke message to the Stroke
 *                                   of that phone and id (created on the first
 *                                   message with `color` and the message's
 *                                   width). Returns the Stroke when this
 *                                   message finished it, else null.
 *   strokes()                       the live Strokes, oldest first, for drawing
 *                                   (do not change them)
 *   list()                          copies of the Strokes
 *   clear()                         removes every Stroke
 */
export function createBoard({ maxStrokes = MAX_STROKES } = {}) {
  let strokes = [];
  const byKey = new Map();

  return {
    apply(phoneId, message, color) {
      const key = `${phoneId}\u0000${message.id}`;
      let stroke = byKey.get(key);
      if (!stroke) {
        stroke = { id: message.id, phoneId, color, width: message.width, done: false, points: [] };
        byKey.set(key, stroke);
        strokes.push(stroke);
        while (strokes.length > maxStrokes) {
          const old = strokes.shift();
          byKey.delete(`${old.phoneId}\u0000${old.id}`);
        }
      }
      if (stroke.done) return null;
      for (const p of message.points) {
        if (stroke.points.length >= MAX_POINTS_PER_STROKE) break;
        stroke.points.push(p);
      }
      if (!message.end) return null;
      stroke.done = true;
      return copyStroke(stroke);
    },
    strokes: () => strokes,
    list: () => strokes.map(copyStroke),
    clear() {
      strokes = [];
      byKey.clear();
    },
  };
}
