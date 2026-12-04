// Feature_Logic_Module of `aim`: the options, the Aim_Modes and how the arrow
// buttons move the crosshair over the scene. Pure: runs in Node with no
// browser globals.

/** The Aim_Modes: `phone` aims with the view centre, `arrows` steers a crosshair kept in Scene_Coordinates. */
export const AIM_MODES = Object.freeze(['phone', 'arrows']);

/** The option names `aim` accepts. */
export const AIM_OPTIONS = Object.freeze(['mode', 'modes', 'speed', 'crosshair']);

/** Arrows speed, as a share of the scene width per second, when the App gives none. */
export const DEFAULT_SPEED_SHARE = 0.22;

/** A held arrow speeds up from `speed` to ARROW_BOOST times `speed` over ARROW_RAMP_MS. */
export const ARROW_BOOST = 2.6;
export const ARROW_RAMP_MS = 600;

/** Longest step of one frame, in seconds: a stalled frame does not throw the crosshair across the scene. */
export const MAX_STEP_S = 0.1;

/** The four buttons of the Arrow_Pad: the direction (also its place in the cross), its label and icon, and its step. */
export const ARROWS = Object.freeze([
  Object.freeze({ dir: 'up', label: 'Up', icon: '▲', dx: 0, dy: -1 }),
  Object.freeze({ dir: 'down', label: 'Down', icon: '▼', dx: 0, dy: 1 }),
  Object.freeze({ dir: 'left', label: 'Left', icon: '◀', dx: -1, dy: 0 }),
  Object.freeze({ dir: 'right', label: 'Right', icon: '▶', dx: 1, dy: 0 }),
]);

/** The side of the Arrow_Pad: the bottom corner opposite the Holding_Side (the shooting hand). */
export function padSide(holdingSide) {
  return holdingSide === 'left' ? 'right' : 'left';
}

/** True when `mode` is an Aim_Mode. */
export function isAimMode(mode) {
  return typeof mode === 'string' && AIM_MODES.includes(mode);
}

/**
 * Checks the options of `aim` by name and fills in the defaults.
 * parseAimOptions(options, scene) -> { mode, modes, speed, crosshair }
 *   mode       the start Aim_Mode (default: the first of `modes`)
 *   modes      the Aim_Modes the tool offers, no repeats (default both)
 *   speed      arrows speed in scene units per second (default 0.22 of the scene width)
 *   crosshair  draw the crosshair (default true)
 * Throws a TypeError that names the wrong option.
 */
export function parseAimOptions(options = {}, scene = { width: 1920, height: 1080 }) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('aim: options must be an object');
  for (const key of Object.keys(options)) {
    if (!AIM_OPTIONS.includes(key)) throw new TypeError(`aim: unknown option "${key}" (expected ${AIM_OPTIONS.join(', ')})`);
  }
  let modes = [...AIM_MODES];
  if (options.modes !== undefined) {
    const list = options.modes;
    if (!Array.isArray(list) || !list.length || !list.every(isAimMode) || new Set(list).size !== list.length) {
      throw new TypeError('aim: option modes must be a non-empty list of "phone" and "arrows" without repeats');
    }
    modes = [...list];
  }
  let mode = modes[0];
  if (options.mode !== undefined) {
    if (!isAimMode(options.mode)) throw new TypeError('aim: option mode must be "phone" or "arrows"');
    if (!modes.includes(options.mode)) throw new TypeError(`aim: option mode "${options.mode}" is not one of modes`);
    mode = options.mode;
  }
  let speed = DEFAULT_SPEED_SHARE * scene.width;
  if (options.speed !== undefined) {
    if (typeof options.speed !== 'number' || !Number.isFinite(options.speed) || options.speed <= 0) {
      throw new TypeError('aim: option speed must be a positive number of scene units per second');
    }
    speed = options.speed;
  }
  let crosshair = true;
  if (options.crosshair !== undefined) {
    if (typeof options.crosshair !== 'boolean') throw new TypeError('aim: option crosshair must be true or false');
    crosshair = options.crosshair;
  }
  return { mode, modes, speed, crosshair };
}

/** The Aim_Mode after `mode` in `modes` (the tool's next press). */
export function nextMode(modes, mode) {
  const i = modes.indexOf(mode);
  return modes[(i + 1) % modes.length];
}

/** `point` kept inside the scene. */
export function clampToScene(point, scene) {
  return {
    x: Math.min(scene.width, Math.max(0, point.x)),
    y: Math.min(scene.height, Math.max(0, point.y)),
  };
}

/**
 * One frame of the arrows: moves `point` by the held directions.
 * arrowStep({ point, held, dt, heldMs, speed, scene }) -> { x, y }
 *   held    the held directions ('up', 'down', 'left', 'right'), a Set or a list
 *   dt      seconds since the last frame (at most MAX_STEP_S counts)
 *   heldMs  how long an arrow has been held, for the speed-up
 * Two directions at once move along the diagonal at the same speed; the
 * result stays inside the scene.
 */
export function arrowStep({ point, held, dt, heldMs = 0, speed, scene }) {
  const dirs = new Set(held);
  let dx = 0;
  let dy = 0;
  for (const a of ARROWS) {
    if (dirs.has(a.dir)) {
      dx += a.dx;
      dy += a.dy;
    }
  }
  const step = Math.min(MAX_STEP_S, Math.max(0, Number(dt) || 0));
  if ((dx === 0 && dy === 0) || step === 0) return clampToScene(point, scene);
  const boost = 1 + Math.min(1, Math.max(0, heldMs) / ARROW_RAMP_MS) * (ARROW_BOOST - 1);
  const length = Math.hypot(dx, dy);
  const d = speed * boost * step;
  return clampToScene({ x: point.x + (dx / length) * d, y: point.y + (dy / length) * d }, scene);
}

/** The same Aim_Point (both null, or the same x and y). */
export function samePoint(a, b) {
  if (!a || !b) return !a && !b;
  return a.x === b.x && a.y === b.y;
}
