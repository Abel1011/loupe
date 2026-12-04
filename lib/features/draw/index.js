// The `draw` Feature: a drawing board. A player turns the draw tool on and
// draws on the big screen with one finger; the line appears under the finger
// on the phone at once and on the screen in the phone's colour.
//
// The Erase tool (⌫) next to Draw removes that phone's own Strokes from the
// screen, so they are gone for everyone. The Size tool (●) steps the phone's
// line through thin, medium and thick, and the Color tool (◐) steps through a
// palette that starts with the phone's own colour; both apply from the next
// Stroke. The **C** key on the screen removes
// every Stroke. A Stroke disappears by itself 3 minutes after it was drawn.
//
// Channel "loupe:draw". A phone sends { id, width, color?, points: [[x, y], ...], end }
// to the screen at least every 50 ms, in scene units rounded to 0.1, and
// { erase: true } for its Erase tool. The screen tells every phone
// { erased: phoneId } when a phone's Strokes go and { cleared: true } when all go.
//
// Options (both pages): { width } the medium Stroke width in scene units
// (default: one 240th of the scene width, at least 2); { sizes } the widths the
// Size tool steps through, as multiples of `width` (default [0.5, 1, 2]; [] hides
// the tool); { colors } the palette of the Color tool after the phone's own
// colour, as '#rrggbb' (default black, red, blue, green, yellow and white; []
// hides the tool); { expireMs } how long a Stroke stays after its last point
// (default 180000, 0 keeps Strokes until erased).
// Feature_Api on the screen: { listStrokes(), clear(), erase(phoneId), onStroke(fn) },
// where fn({ phoneId, id, color, width, points }) is called for each finished Stroke.
// Feature_Api on the lens: { isDrawing(), setDrawing(on), myColor(), erase(),
//   width(), setWidth(w), color(), setColor(c) }; setWidth takes scene units
//   within the width limits, setColor '#rrggbb' or null for the phone's own colour.

import { PHONE_COLORS } from '../../core/features/palette.js';
import {
  createStrokeBuffer, createBoard, parseStrokeMessage, touchToScene, canAddPoints, MIN_WIDTH, MAX_WIDTH, isStrokeColor,
} from '../../core/features/draw/index.js';
import { drawStroke } from './render.js';

const FALLBACK_COLOR = PHONE_COLORS[0];
/** A finished Stroke stays on the phone this long, until the screen shows it (ms). */
const LINGER_MS = 500;
/** Thinnest line drawn on the phone (CSS px). */
const MIN_CSS_WIDTH = 2;
/** The Size tool's widths, as multiples of the medium width, and the word shown under it for each. */
const SIZE_STEPS = [0.5, 1, 2];
const SIZE_WORDS = ['THIN', 'MID', 'THICK'];
/** The Color tool's palette after the phone's own colour. */
const DRAW_COLORS = ['#111111', '#e53935', '#1e88e5', '#43a047', '#fdd835', '#ffffff'];
/** A Stroke stays this long after its last point unless the App says otherwise (ms). */
export const EXPIRE_MS = 180000;

function strokeWidth(ctx, options) {
  const width = options.width ?? Math.max(2, Math.round(ctx.scene.width / 240));
  if (!Number.isFinite(width) || width < MIN_WIDTH || width > MAX_WIDTH) {
    throw new RangeError(`draw: option width must be a number from ${MIN_WIDTH} to ${MAX_WIDTH} scene units, got ${options.width}`);
  }
  return width;
}

/** A width kept within the Stroke width limits. */
const clampWidth = (w) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, w));

function sizeSteps(options) {
  const sizes = options.sizes ?? SIZE_STEPS;
  if (!Array.isArray(sizes) || sizes.some((k) => !Number.isFinite(k) || k <= 0)) {
    throw new RangeError(`draw: option sizes must be a list of positive numbers (multiples of width), got ${JSON.stringify(options.sizes)}`);
  }
  return [...sizes];
}

function colorSteps(options) {
  const colors = options.colors ?? DRAW_COLORS;
  if (!Array.isArray(colors) || colors.some((c) => !isStrokeColor(c))) {
    throw new RangeError(`draw: option colors must be a list of '#rrggbb' colours, got ${JSON.stringify(options.colors)}`);
  }
  return colors.map((c) => c.toLowerCase());
}

function expireAfter(options) {
  const ms = options.expireMs ?? EXPIRE_MS;
  if (!Number.isFinite(ms) || ms < 0) throw new RangeError(`draw: option expireMs must be 0 or a positive number of ms, got ${options.expireMs}`);
  return ms;
}

/** True when a key press is meant for a text field, not for the page. */
const isTyping = (event) => {
  const el = event.target;
  return Boolean(el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)));
};

export function start(ctx, options = {}) {
  const width = strokeWidth(ctx, options);
  const expireMs = expireAfter(options);
  const sizes = sizeSteps(options); // checked on both pages, so a bad option fails the same way everywhere
  const colors = colorSteps(options);
  return ctx.page === 'screen' ? startScreen(ctx, expireMs) : startLens(ctx, width, sizes, colors);
}

// ---- screen ---------------------------------------------------------------

function startScreen(ctx, expireMs) {
  const board = createBoard();
  const listeners = new Set();
  const win = ctx.window ?? globalThis;

  function erase(phoneId) {
    board.erase(phoneId);
    ctx.room.sendToAll({ erased: phoneId });
  }

  function clear() {
    board.clear();
    ctx.room.sendToAll({ cleared: true });
  }

  const offRoom = ctx.room.on(({ body, from }) => {
    if (!from) return;
    if (body?.erase === true) {
      erase(from);
      return;
    }
    const message = parseStrokeMessage(body);
    if (!message) return;
    // A colour the phone chose wins; otherwise the Stroke is in the phone's own colour.
    const finished = board.apply(from, message, message.color ?? ctx.phoneColor(from) ?? FALLBACK_COLOR);
    if (finished) for (const fn of [...listeners]) fn(finished);
  });

  // Ages are counted on the frame clock: a page that draws nothing shows no
  // Stroke, so none of them ages while it is hidden.
  const offDraw = ctx.onDrawOverScene((g, time) => {
    if (expireMs > 0 && Number.isFinite(time)) board.expire(time, expireMs);
    for (const s of board.strokes()) drawStroke(g, s.points, s.color, s.width);
  });

  const onKey = ctx.guard((event) => {
    if (isTyping(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'c' || event.key === 'C') clear();
  });
  win.addEventListener?.('keydown', onKey);

  const api = Object.freeze({
    listStrokes: () => board.list(),
    clear,
    erase(phoneId) {
      if (typeof phoneId !== 'string' || !phoneId) throw new TypeError('draw.erase: expected a phone id');
      erase(phoneId);
    },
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
      win.removeEventListener?.('keydown', onKey);
      offRoom();
      offDraw();
      listeners.clear();
      board.clear();
    },
  };
}

// ---- lens -----------------------------------------------------------------

function startLens(ctx, baseWidth, sizes, colors) {
  const buffer = createStrokeBuffer({ width: baseWidth });
  // Start on the medium step when there is one, else the first.
  let sizeIndex = Math.max(0, sizes.indexOf(1));
  if (sizes.length) buffer.setWidth(clampWidth(baseWidth * sizes[sizeIndex]));
  const now = () => globalThis.performance.now();
  let drawing = false;
  let tracking = false;
  let timer = null;
  const lingering = []; // finished Strokes still shown: { points, width, color, until }
  let colorIndex = 0; // 0: the phone's own colour, then the palette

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
    const width = buffer.width;
    const color = buffer.color;
    const message = buffer.end(now());
    if (points.length) lingering.push({ points, width, color, until: now() + LINGER_MS });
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

  // Ends the open line first, so the screen has all of it before it erases.
  function erase() {
    finish();
    lingering.length = 0;
    ctx.room.sendToHost({ erase: true });
  }

  const tool = ctx.toolSlot({ label: 'Draw', icon: '✎', on: false, onPress: () => setDrawing(!drawing) });
  // Made right after Draw, so it sits next to it in the Tool_Column.
  const eraseTool = ctx.toolSlot({ label: 'Erase', icon: '⌫', on: false, onPress: erase });
  const sizeWord = () => SIZE_WORDS[SIZE_STEPS.indexOf(sizes[sizeIndex])] ?? `x${sizes[sizeIndex]}`;
  // Steps to the next width; the open line keeps its width and the next one uses the new one.
  const sizeTool = sizes.length
    ? ctx.toolSlot({ label: 'Size', icon: '●', short: sizeWord(), on: false, onPress: () => stepSize() })
    : null;

  function stepSize() {
    sizeIndex = (sizeIndex + 1) % sizes.length;
    buffer.setWidth(clampWidth(baseWidth * sizes[sizeIndex]));
    sizeTool?.update({ short: sizeWord() });
  }

  const currentColor = () => buffer.color ?? myColor();
  const colorTool = colors.length
    ? ctx.toolSlot({ label: 'Color', icon: '◐', short: 'COLOR', swatch: myColor(), on: false, onPress: () => stepColor() })
    : null;

  function stepColor() {
    colorIndex = (colorIndex + 1) % (colors.length + 1);
    buffer.setColor(colorIndex === 0 ? null : colors[colorIndex - 1]);
    colorTool?.update({ swatch: currentColor() });
  }

  function setColor(c) {
    if (c !== null && !isStrokeColor(c)) throw new RangeError(`draw: setColor needs '#rrggbb' or null, got ${c}`);
    buffer.setColor(c);
    colorTool?.update({ swatch: currentColor() });
  }

  function setWidth(w) {
    if (!Number.isFinite(w) || w < MIN_WIDTH || w > MAX_WIDTH) {
      throw new RangeError(`draw: setWidth needs a number from ${MIN_WIDTH} to ${MAX_WIDTH} scene units, got ${w}`);
    }
    buffer.setWidth(w);
  }

  function setDrawing(on) {
    const next = Boolean(on);
    if (next === drawing) return;
    drawing = next;
    if (!drawing) finish();
    tool.update({ on: drawing });
  }

  const offRoom = ctx.room.on(({ body }) => {
    if (body?.cleared === true) lingering.length = 0;
  });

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

  let shownAccent = null;
  const offDraw = ctx.onDrawOverLayer((g) => {
    // The phone's own colour arrives from the screen after start: the Color tool follows it.
    const accent = currentColor();
    if (colorTool && accent !== shownAccent) {
      shownAccent = accent;
      colorTool.update({ swatch: accent });
    }
    const t = now();
    while (lingering.length && lingering[0].until <= t) lingering.shift();
    const lines = [...lingering, { points: buffer.points(), width: buffer.width, color: buffer.color }];
    for (const { points: s, width, color: chosen } of lines) {
      const color = chosen ?? myColor();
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
    erase,
    width: () => buffer.width,
    setWidth,
    color: () => buffer.color,
    setColor,
  });

  return {
    api,
    stop() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      release();
      offTracking();
      offDraw();
      offRoom();
      tool();
      eraseTool();
      sizeTool?.();
      colorTool?.();
      buffer.reset();
      lingering.length = 0;
      drawing = false;
    },
  };
}
