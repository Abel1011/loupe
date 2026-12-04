// The `aim` Feature: a crosshair the App shoots or points with. The lens
// draws it and gives the Aim_Point, the scene point under it, or null while
// the screen is not seen. The screen part does nothing.
//
// Two Aim_Modes, switched with a tool in the Tool_Column (🎯 Aim / ✛ Arrows):
//   phone   the crosshair stays at the view centre and the phone's movement aims;
//   arrows  the player holds the phone still and steers the crosshair with the
//           Arrow_Pad. A held arrow keeps moving it and speeds up. The crosshair
//           is kept in Scene_Coordinates, so it stays on the same scene point when
//           the phone moves a little. Switching from phone to arrows starts it
//           where the phone was aiming.
//
// The Arrow_Pad is one element, a cross of ▲ ▼ ◀ ▶ buttons (144 px, 120 px on
// short screens; styled by .loupe-aim-pad in loupe.css), in the bottom corner
// opposite the shooting hand: the Holding_Side of `thumb` when an App lists
// `thumb` before `aim`, else a right hand (the pad at the bottom left). Each
// button holds while any finger is on it (pointer capture, several fingers);
// a held button fills with the Phone_Colour.
//
// Channel: none.
// Options (checked in lib/core/features/aim):
//   { mode: 'phone' | 'arrows' }      the start Aim_Mode (default the first of modes)
//   { modes: ['phone', 'arrows'] }    the Aim_Modes the tool offers; with one the tool is hidden
//   { speed }                         arrows speed in scene units per second (default 0.22 of the scene width)
//   { crosshair: true }               draw the crosshair; false lets the App draw its own
// Feature_Api on the lens:
//   aimPoint() -> { x, y } | null     the Aim_Point in Scene_Coordinates (it can lie off the scene in phone mode)
//   mode() -> 'phone' | 'arrows'      the Aim_Mode
//   setMode(mode)                     switches the Aim_Mode (any Aim_Mode, also one the tool does not offer)
//   onAim(fn) -> off                  fn(point | null, { mode }) when the Aim_Point changes, at most once a frame
//   shown() -> boolean                the crosshair was drawn in the last frame
//
// The crosshair is a ring, four ticks and a dot,
// with a dark outline under the colour of --loupe-accent (the controls' look).

import { ARROWS, padSide, parseAimOptions, isAimMode, nextMode, clampToScene, arrowStep, samePoint } from '../../core/features/aim/index.js';

/** The crosshair colour when the page sets no --loupe-accent (the default of loupe.css). */
export const DEFAULT_ACCENT = '#7cffb2';
/** How often the accent colour is read again, in ms. */
const ACCENT_EVERY_MS = 1000;
/** The CSS custom property that carries the Phone_Colour to the held arrows. */
const COLOR_PROPERTY = '--loupe-aim-color';
/** A short tick on an arrow press, like a Button_Slot press. */
const PRESS_VIBRATE_MS = 8;
const POINTER_EVENTS = Object.freeze(['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture']);

const TOOL = Object.freeze({
  phone: Object.freeze({ icon: '🎯', short: 'Aim' }),
  arrows: Object.freeze({ icon: '✛', short: 'Arrows' }),
});

/**
 * Draws the crosshair at (x, y) in CSS px on a 2D context: ring, ticks and
 * centre dot, a dark outline first and `color` over it.
 */
export function drawCrosshair(g, x, y, color = DEFAULT_ACCENT) {
  const trace = () => {
    g.beginPath();
    g.arc(x, y, 16, 0, Math.PI * 2);
    g.moveTo(x - 34, y);
    g.lineTo(x - 22, y);
    g.moveTo(x + 22, y);
    g.lineTo(x + 34, y);
    g.moveTo(x, y - 34);
    g.lineTo(x, y - 22);
    g.moveTo(x, y + 22);
    g.lineTo(x, y + 34);
    g.stroke();
  };
  g.save?.();
  g.strokeStyle = 'rgba(0, 0, 0, 0.55)';
  g.lineWidth = 4;
  trace();
  g.strokeStyle = color;
  g.lineWidth = 2;
  trace();
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, 2.5, 0, Math.PI * 2);
  g.fill();
  g.restore?.();
}

export function start(ctx, options = {}) {
  const opts = parseAimOptions(options ?? {}, ctx.scene);
  if (ctx.page !== 'lens') return { api: Object.freeze({}), stop() {} };
  return startLens(ctx, opts);
}

// ---- lens -------------------------------------------------------------------

function startLens(ctx, opts) {
  const scene = ctx.scene;
  let stopped = false;
  let mode = opts.mode;
  let point = { x: scene.width / 2, y: scene.height / 2 }; // the arrows crosshair, in Scene_Coordinates
  let aim = null; // the Aim_Point of the last frame
  let drawn = false;
  let lastTime = null;
  let heldSince = null;
  const held = new Set();
  const listeners = new Set();
  let accent = DEFAULT_ACCENT;
  let accentAt = -Infinity;

  const viewCentre = () => ({
    x: (ctx.root?.clientWidth || ctx.window?.innerWidth || 0) / 2,
    y: (ctx.root?.clientHeight || ctx.window?.innerHeight || 0) / 2,
  });
  const finitePoint = (p) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null);

  // The look of the controls: --loupe-accent on the Tool_Column (App look) or the page root (thumb look).
  function readAccent() {
    try {
      const el = ctx.root?.querySelector?.('.loupe-slots') ?? ctx.root;
      const value = el ? ctx.window?.getComputedStyle?.(el)?.getPropertyValue?.('--loupe-accent') : '';
      return typeof value === 'string' && value.trim() ? value.trim() : DEFAULT_ACCENT;
    } catch {
      return DEFAULT_ACCENT;
    }
  }

  // ---- the Arrow_Pad --------------------------------------------------------------
  function press(dir) {
    if (stopped || mode !== 'arrows') return;
    if (!held.size) heldSince = null; // the next frame starts the speed-up
    held.add(dir);
  }
  const release = (dir) => held.delete(dir);

  const doc = ctx.document ?? ctx.root?.ownerDocument ?? globalThis.document;
  const pad = doc.createElement('div');
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', 'Aim arrows');
  const noMenu = (e) => e?.preventDefault?.(); // a long press holds an arrow, it does not open a menu
  pad.addEventListener('contextmenu', noMenu);
  let padClass = '';
  let padColor = null;

  // The side follows `thumb` when it runs before `aim`; without it, a right hand.
  function holdingSide() {
    try {
      return ctx.features?.thumb?.holdingSide?.() === 'left' ? 'left' : 'right';
    } catch {
      return 'right';
    }
  }

  // Places the pad opposite the shooting hand and gives its held fill the Phone_Colour.
  function placePad() {
    const next = `loupe-aim-pad ${padSide(holdingSide())}`;
    if (next !== padClass) {
      padClass = next;
      pad.className = next;
    }
    const color = ctx.phoneColor?.() ?? null;
    if (color !== padColor) {
      padColor = color;
      if (typeof pad.style.setProperty === 'function') {
        if (color) pad.style.setProperty(COLOR_PROPERTY, color);
        else pad.style.removeProperty?.(COLOR_PROPERTY);
      } else pad.style[COLOR_PROPERTY] = color ?? '';
    }
  }

  // Each arrow holds while any finger is on it; it keeps the finger with pointer capture.
  const arrows = ARROWS.map((a) => {
    const b = doc.createElement('button');
    b.setAttribute('type', 'button');
    b.setAttribute('aria-label', a.label);
    b.textContent = a.icon;
    b.className = `loupe-aim-arrow ${a.dir}`;
    const down = new Set();
    const show = () => {
      b.className = `loupe-aim-arrow ${a.dir}${down.size ? ' pressed' : ''}`;
    };
    const handlers = POINTER_EVENTS.map((type) => {
      const fn = (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.(); // the touch is the pad's, not a gesture on the scene
        const id = e?.pointerId ?? 0;
        if (type === 'pointerdown') {
          if (stopped || mode !== 'arrows' || down.has(id)) return;
          try {
            b.setPointerCapture?.(id);
          } catch {
            // synthetic events have no capture
          }
          down.add(id);
          if (down.size === 1) {
            press(a.dir);
            try {
              ctx.window?.navigator?.vibrate?.(PRESS_VIBRATE_MS);
            } catch {
              // no vibration motor, or the browser refuses it
            }
          }
          show();
        } else if (type !== 'pointermove' && down.delete(id)) {
          if (!down.size) release(a.dir);
          show();
        }
      };
      b.addEventListener(type, fn);
      return [type, fn];
    });
    pad.appendChild(b);
    return {
      letGo() {
        down.clear();
        show();
      },
      detach() {
        for (const [type, fn] of handlers) b.removeEventListener(type, fn);
      },
    };
  });

  function showArrows(on) {
    pad.hidden = !on;
    pad.style.display = on ? '' : 'none';
    if (on) placePad();
    else {
      for (const arrow of arrows) arrow.letGo();
      held.clear();
      heldSince = null;
    }
  }
  showArrows(mode === 'arrows');
  const removePad = ctx.addElement(pad);

  // ---- the tool -----------------------------------------------------------------
  const toolLabel = () => `Aim mode (now ${mode})`;
  let tool = null;
  try {
    if (opts.modes.length > 1) tool = ctx.toolSlot({ label: toolLabel(), ...TOOL[mode], onPress: () => setMode(nextMode(opts.modes, mode)) });
  } catch (error) {
    for (const arrow of arrows) arrow.detach();
    removePad();
    throw error;
  }

  function setMode(next) {
    if (!isAimMode(next)) throw new TypeError('aim: mode must be "phone" or "arrows"');
    if (stopped || next === mode) return;
    if (next === 'arrows') {
      // Start the arrows where the phone was aiming.
      const here = mode === 'phone' ? aim : null;
      if (here) point = clampToScene(here, scene);
    }
    mode = next;
    tool?.update({ label: toolLabel(), ...TOOL[mode] });
    showArrows(mode === 'arrows');
  }

  // ---- every frame: move, find the Aim_Point, tell the App, draw --------------
  const offDraw = ctx.onDrawOverLayer((g, time) => {
    const dt = lastTime === null || !Number.isFinite(time) ? 0 : (time - lastTime) / 1000;
    if (Number.isFinite(time)) lastTime = time;
    if (mode === 'arrows') placePad();
    const centre = viewCentre();
    const centreAim = finitePoint(ctx.toScene(centre));
    let at = null; // where the crosshair is drawn, in CSS px
    let next = null;
    if (mode === 'phone') {
      next = centreAim;
      at = centreAim ? centre : null;
    } else if (centreAim) {
      if (held.size && heldSince === null) heldSince = lastTime;
      if (held.size) point = arrowStep({ point, held, dt, heldMs: heldSince === null ? 0 : lastTime - heldSince, speed: opts.speed, scene });
      at = finitePoint(ctx.toCss(point));
      next = at ? { x: point.x, y: point.y } : null;
    }
    if (!samePoint(next, aim)) {
      aim = next;
      for (const fn of [...listeners]) fn(aim ? { ...aim } : null, { mode });
    }
    drawn = Boolean(opts.crosshair && at);
    if (!drawn) return;
    if (!(lastTime - accentAt < ACCENT_EVERY_MS)) {
      accent = readAccent();
      accentAt = lastTime ?? 0;
    }
    drawCrosshair(g, at.x, at.y, accent);
  });

  function onAim(fn) {
    if (typeof fn !== 'function') throw new TypeError('aim: onAim needs a function');
    const entry = ctx.guard(fn);
    listeners.add(entry);
    return () => {
      listeners.delete(entry);
    };
  }

  const api = Object.freeze({
    aimPoint: () => (aim ? { ...aim } : null),
    mode: () => mode,
    setMode,
    onAim,
    shown: () => drawn,
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      offDraw();
      showArrows(false);
      for (const arrow of arrows) arrow.detach();
      pad.removeEventListener('contextmenu', noMenu);
      removePad();
      tool?.();
      listeners.clear();
      aim = null;
      drawn = false;
    },
  };
}
