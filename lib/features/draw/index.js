// The `draw` Feature: a drawing board. A player turns the draw tool on and
// draws on the big screen with one finger; the line appears under the finger
// on the phone at once and on the screen in the phone's colour.
//
// Channel "loupe:draw". A phone sends { id, width, points: [[x, y], ...], end }
// to the screen at least every 50 ms, in scene units rounded to 0.1.
//
// Options (both pages): { width } the Stroke width in scene units
// (default: one 240th of the scene width, at least 2).
// Feature_Api on the screen: { listStrokes(), clear(), onStroke(fn) }, where
// fn({ phoneId, id, color, width, points }) is called for each finished Stroke.
// Feature_Api on the lens: { isDrawing(), setDrawing(on), myColor() }.

import { PHONE_COLORS } from '../../core/features/palette.js';
import {
  createStrokeBuffer, createBoard, parseStrokeMessage, touchToScene, canAddPoints, MIN_WIDTH, MAX_WIDTH,
} from '../../core/features/draw/index.js';
import { drawStroke } from './render.js';

const FALLBACK_COLOR = PHONE_COLORS[0];
/** A finished Stroke stays on the phone this long, until the screen shows it (ms). */
const LINGER_MS = 500;
/** Thinnest line drawn on the phone (CSS px). */
const MIN_CSS_WIDTH = 2;

function strokeWidth(ctx, options) {
  const width = options.width ?? Math.max(2, Math.round(ctx.scene.width / 240));
  if (!Number.isFinite(width) || width < MIN_WIDTH || width > MAX_WIDTH) {
    throw new RangeError(`draw: option width must be a number from ${MIN_WIDTH} to ${MAX_WIDTH} scene units, got ${options.width}`);
  }
  return width;
}

export function start(ctx, options = {}) {
  const width = strokeWidth(ctx, options);
  return ctx.page === 'screen' ? startScreen(ctx) : startLens(ctx, width);
}

// ---- screen ---------------------------------------------------------------

function startScreen(ctx) {
  const board = createBoard();
  const listeners = new Set();

  const offRoom = ctx.room.on(({ body, from }) => {
    if (!from) return;
    const message = parseStrokeMessage(body);
    if (!message) return;
    const finished = board.apply(from, message, ctx.phoneColor(from) ?? FALLBACK_COLOR);
    if (finished) for (const fn of [...listeners]) fn(finished);
  });

  const offDraw = ctx.onDrawOverScene((g) => {
    for (const s of board.strokes()) drawStroke(g, s.points, s.color, s.width);
  });

  const api = Object.freeze({
    listStrokes: () => board.list(),
    clear: () => board.clear(),
    onStroke(fn) {
      if (typeof fn !== 'function') throw new TypeError('draw.onStroke: expected a function');
      const guarded = ctx.guard(fn);
      listeners.add(guarded);
      return () => listeners.delete(guarded);
    },
  });

  return {
    api,
    stop() {
      offRoom();
      offDraw();
      listeners.clear();
      board.clear();
    },
  };
}

// ---- lens -----------------------------------------------------------------

function startLens(ctx, width) {
  const buffer = createStrokeBuffer({ width });
  const now = () => globalThis.performance.now();
  let drawing = false;
  let tracking = false;
  let timer = null;
  const lingering = []; // finished Strokes still shown: { points, until }

  const myColor = () => ctx.phoneColor() ?? FALLBACK_COLOR;
  const scenePoint = (css) => {
    const p = ctx.toScene(css);
    return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? p : null;
  };
  const mayAdd = () => canAddPoints({ tracking, view: ctx.view.get() });

  function send(message) {
    if (message) ctx.room.sendToHost(message);
  }

  // Sends the points once the oldest has waited 50 ms.
  function schedule() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const wait = buffer.msUntilDue(now());
    if (wait === null) return;
    timer = setTimeout(() => {
      timer = null;
      send(buffer.poll(now()));
      schedule();
    }, wait);
  }

  function finish() {
    const points = buffer.points();
    const message = buffer.end(now());
    if (points.length) lingering.push({ points, until: now() + LINGER_MS });
    send(message);
    schedule();
  }

  function touch(point) {
    const p = mayAdd() ? scenePoint(point.css) : null;
    if (!p) {
      finish(); // lost: end the line here; a new one starts when tracking is back
      return;
    }
    send(buffer.add(p, now()));
    schedule();
  }

  const tool = ctx.toolSlot({ label: 'Draw', icon: '✎', on: false, onPress: () => setDrawing(!drawing) });

  function setDrawing(on) {
    const next = Boolean(on);
    if (next === drawing) return;
    drawing = next;
    if (!drawing) finish();
    tool.update({ on: drawing });
  }

  const release = ctx.inputClaim.grab({
    predicate: (point) => drawing && point.pointers === 1 && scenePoint({ x: 0, y: 0 }) !== null,
    onDown: touch,
    onMove: touch,
    onUp: () => finish(),
  });

  const offTracking = ctx.onTracking((on) => {
    tracking = on;
    if (!mayAdd()) finish();
  });

  const offDraw = ctx.onDrawOverLayer((g) => {
    const t = now();
    while (lingering.length && lingering[0].until <= t) lingering.shift();
    const color = myColor();
    for (const s of [...lingering.map((l) => l.points), buffer.points()]) {
      const css = [];
      for (const p of s) {
        const c = ctx.toCss(p);
        if (c && Number.isFinite(c.x) && Number.isFinite(c.y)) css.push(c);
      }
      if (!css.length) continue;
      // The line is as thick as its scene width looks on this phone.
      const last = s.at(-1);
      const edge = ctx.toCss({ x: last.x + width, y: last.y });
      const a = ctx.toCss(last);
      const thick = edge && a ? Math.hypot(edge.x - a.x, edge.y - a.y) : 0;
      drawStroke(g, css, color, Math.max(MIN_CSS_WIDTH, thick));
    }
  });

  const api = Object.freeze({
    isDrawing: () => drawing,
    setDrawing,
    myColor,
  });

  return {
    api,
    stop() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      release();
      offTracking();
      offDraw();
      tool();
      buffer.reset();
      lingering.length = 0;
      drawing = false;
    },
  };
}
