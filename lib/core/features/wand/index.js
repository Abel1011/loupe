// Pure logic of the `wand` Feature, reached through loadFeatureLogic('wand'):
// the Flick, Wand_Twist and Shake classifiers over timed samples, the roll of
// the phone read from a Homography, the Touchpad movement, the Trail of a
// Wand_Pointer, the edge arrow of a pointer outside the scene and the
// Gyro_Bridge that carries the pointer while the camera does not see the
// screen (./bridge.js). No browser globals: everything here runs in Node.
//
// Every detector is fed one sample at a time with `push(sample)` and returns
// the gesture the sample completes, or null. Times are in milliseconds.

export { createPointerBridge, cssCamera, GYRO_MAX_MS, SLIDE_MS, READING_FRESH_MS, FAR_SCENES } from './bridge.js';

/** Flick: the Aim_Point moves faster than this many scene widths per second (Req 10.4)... */
export const FLICK_SPEED = 1.5;
/** ...for less than this long, and then slows. */
export const FLICK_MAX_MS = 250;
/** Two aim samples further apart than this break a movement (a lost frame, a return). */
export const FLICK_GAP_MS = 200;
/** Wand_Twist: the phone turns more than this many degrees about the view axis (Req 10.5)... */
export const TWIST_DEGREES = 45;
/** ...within this time. */
export const TWIST_MS = 400;
/** Shake: the acceleration reverses this many times (Req 10.6)... */
export const SHAKE_REVERSALS = 3;
/** ...within this time... */
export const SHAKE_MS = 1000;
/** ...each time stronger than this, in m/s². */
export const SHAKE_STRENGTH = 12;
/** Touchpad gain (A11): one third of the scene width per this many CSS px of finger travel. */
export const TOUCHPAD_PX_PER_THIRD = 200;
/** A Trail holds the Wand_Pointer positions of the last this many ms (Req 10.2). */
export const TRAIL_MS = 500;
/** The wand on with no Wand_Pointer this long since the camera last saw the screen turns the Touchpad on (Req 10.8)... */
export const PAD_AFTER_LOST_MS = 1200;
/** ...and so does this long with only the gyroscope carrying the pointer. */
export const PAD_AFTER_GYRO_MS = 3000;
/** Where a Wand_Pointer comes from: the camera, the gyroscope or the Touchpad. */
export const POINTER_MODES = Object.freeze(['camera', 'gyro', 'pad']);

const finite = (...values) => values.every((v) => typeof v === 'number' && Number.isFinite(v));

function checkSceneWidth(sceneWidth, name) {
  if (!finite(sceneWidth) || sceneWidth <= 0) throw new TypeError(`${name}: sceneWidth must be a positive number`);
}

/** The main direction of a movement: 'left', 'right', 'up' or 'down' (scene y grows downwards). */
export function directionOf(dx, dy) {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left';
  return dy >= 0 ? 'down' : 'up';
}

/**
 * createFlickDetector({ sceneWidth }) -> { push({ t, x, y }), reset() }
 * Aim_Point samples in scene units. A run of samples moving faster than
 * FLICK_SPEED scene widths per second that lasts less than FLICK_MAX_MS and is
 * followed by a slower sample is a Flick:
 *   { kind: 'flick', direction, dx, dy, speed (scene widths per second), t }
 * A run that lasts FLICK_MAX_MS or more is a sustained move, not a Flick.
 */
export function createFlickDetector({ sceneWidth } = {}) {
  checkSceneWidth(sceneWidth, 'createFlickDetector');
  const fastPerMs = (FLICK_SPEED * sceneWidth) / 1000;
  let prev = null;
  let run = null; // { from, to } samples of the fast run

  return {
    push(sample) {
      if (!sample || !finite(sample.t, sample.x, sample.y)) return null;
      const s = { t: sample.t, x: sample.x, y: sample.y };
      if (!prev || s.t - prev.t > FLICK_GAP_MS) {
        prev = s;
        run = null;
        return null;
      }
      const dt = s.t - prev.t;
      if (dt <= 0) return null;
      const fast = Math.hypot(s.x - prev.x, s.y - prev.y) / dt > fastPerMs;
      const from = prev;
      prev = s;
      if (fast) {
        if (run) run.to = s;
        else run = { from, to: s };
        return null;
      }
      if (!run) return null;
      const { from: a, to: b } = run;
      run = null;
      const duration = b.t - a.t;
      if (duration >= FLICK_MAX_MS) return null;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      return { kind: 'flick', direction: directionOf(dx, dy), dx, dy, speed: (Math.hypot(dx, dy) / duration) * 1000 / sceneWidth, t: s.t };
    },
    reset() {
      prev = null;
      run = null;
    },
  };
}

/** a - b in degrees, wrapped to (-180, 180]. */
function angleDelta(a, b) {
  let d = (a - b) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/**
 * createTwistDetector() -> { push({ t, angle }), reset() }
 * The phone's roll about the camera's view axis in degrees, counter-clockwise
 * as the player sees the phone's display. Angles may wrap at ±180. A turn of
 * more than TWIST_DEGREES within TWIST_MS is a Wand_Twist:
 *   { kind: 'twist', direction: 'ccw' | 'cw', angle (signed degrees), t }
 * After a Wand_Twist the detector starts again from the latest sample.
 */
export function createTwistDetector() {
  let recent = []; // { t, angle } with unwrapped angles, oldest first
  let last = null; // the last raw angle

  return {
    push(sample) {
      if (!sample || !finite(sample.t, sample.angle)) return null;
      const prev = recent.at(-1);
      if (prev && sample.t < prev.t) return null;
      const angle = prev ? prev.angle + angleDelta(sample.angle, last) : sample.angle;
      last = sample.angle;
      const s = { t: sample.t, angle };
      recent.push(s);
      while (recent.length && s.t - recent[0].t > TWIST_MS) recent.shift();
      for (const old of recent) {
        const d = s.angle - old.angle;
        if (Math.abs(d) > TWIST_DEGREES) {
          recent = [s];
          return { kind: 'twist', direction: d > 0 ? 'ccw' : 'cw', angle: d, t: s.t };
        }
      }
      return null;
    },
    reset() {
      recent = [];
      last = null;
    },
  };
}

/**
 * createShakeDetector() -> { push({ t, x, y, z }), reset() }
 * Acceleration without gravity in m/s², in the phone's axes. On any one axis,
 * readings stronger than SHAKE_STRENGTH whose sign flips SHAKE_REVERSALS times
 * within SHAKE_MS make a Shake:
 *   { kind: 'shake', axis: 'x' | 'y' | 'z', strength (largest m/s² seen), t }
 * After a Shake the detector starts again.
 */
export function createShakeDetector() {
  const AXES = ['x', 'y', 'z'];
  let state = null;
  const fresh = () => Object.fromEntries(AXES.map((a) => [a, { sign: 0, reversals: [], strength: 0 }]));
  state = fresh();

  return {
    push(sample) {
      if (!sample || !finite(sample.t)) return null;
      for (const axis of AXES) {
        const v = sample[axis];
        if (!finite(v)) continue;
        const s = state[axis];
        while (s.reversals.length && sample.t - s.reversals[0] > SHAKE_MS) s.reversals.shift();
        if (Math.abs(v) <= SHAKE_STRENGTH) continue;
        const sign = Math.sign(v);
        s.strength = Math.max(s.strength, Math.abs(v));
        if (s.sign !== 0 && sign !== s.sign) s.reversals.push(sample.t);
        s.sign = sign;
        if (s.reversals.length >= SHAKE_REVERSALS) {
          const strength = s.strength;
          state = fresh();
          return { kind: 'shake', axis, strength, t: sample.t };
        }
      }
      return null;
    },
    reset() {
      state = fresh();
    },
  };
}

/**
 * The phone's roll in degrees (counter-clockwise as the player sees the
 * display) from a Homography H (3×3, row-major) that maps scene points to the
 * phone's view: when the phone turns one way, the scene turns the other way in
 * the view. Returns null when H does not map the scene centre.
 * Used for Wand_Twist when motion readings are unavailable (Req 10.13).
 */
export function rollFromHomography(H, scene) {
  if (!Array.isArray(H) || H.length !== 9 || !H.every((v) => finite(v))) return null;
  const cx = scene.width / 2;
  const cy = scene.height / 2;
  const step = scene.width / 10;
  const map = (x, y) => {
    const w = H[6] * x + H[7] * y + H[8];
    if (!finite(w) || Math.abs(w) < 1e-12) return null;
    return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
  };
  const a = map(cx, cy);
  const b = map(cx + step, cy);
  if (!a || !b || (a.x === b.x && a.y === b.y)) return null;
  // The view's y axis points down, so a scene that turns clockwise on the
  // display has a growing atan2 angle: the phone turned counter-clockwise.
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

/** Scene units the Touchpad moves per CSS px of finger travel (A11), on both axes. */
export function touchpadGain(sceneWidth) {
  checkSceneWidth(sceneWidth, 'touchpadGain');
  return sceneWidth / 3 / TOUCHPAD_PX_PER_THIRD;
}

/**
 * touchpadMove(pointer, { dx, dy }, scene) -> { x, y }
 * Moves the Wand_Pointer by a relative finger movement in CSS px with the A11
 * gain and keeps it inside the scene rectangle (Req 10.11).
 */
export function touchpadMove(pointer, delta, scene) {
  if (!scene || !finite(scene.width, scene.height) || scene.width <= 0 || scene.height <= 0) {
    throw new TypeError('touchpadMove: scene must have a positive width and height');
  }
  if (!pointer || !finite(pointer.x, pointer.y)) throw new TypeError('touchpadMove: pointer must be { x, y }');
  if (!delta || !finite(delta.dx, delta.dy)) throw new TypeError('touchpadMove: delta must be { dx, dy } in CSS px');
  const k = touchpadGain(scene.width);
  return {
    x: Math.min(scene.width, Math.max(0, pointer.x + delta.dx * k)),
    y: Math.min(scene.height, Math.max(0, pointer.y + delta.dy * k)),
  };
}

/** Keeps a point inside the scene rectangle. */
export function clampToScene(p, scene) {
  return { x: Math.min(scene.width, Math.max(0, p.x)), y: Math.min(scene.height, Math.max(0, p.y)) };
}

/**
 * createTrail({ ms, max }) -> { push(t, x, y), prune(now), points(now), clear() }
 * The positions of the last `ms` (default TRAIL_MS), oldest first, at most
 * `max` of them. points(now) drops the older ones first.
 */
export function createTrail({ ms = TRAIL_MS, max = 120 } = {}) {
  let list = [];
  const prune = (now) => {
    if (!finite(now)) return;
    let i = 0;
    while (i < list.length && now - list[i].t > ms) i++;
    if (i) list = list.slice(i);
  };
  return {
    push(t, x, y) {
      if (!finite(t, x, y)) return;
      list.push({ t, x, y });
      if (list.length > max) list = list.slice(list.length - max);
    },
    prune,
    points(now) {
      prune(now);
      return list.map((p) => ({ ...p }));
    },
    clear() {
      list = [];
    },
  };
}

/**
 * edgeArrow(point, scene, size) -> { x, y, angle, points } or null
 * A Wand_Pointer outside the scene is drawn as an arrow at the scene's edge,
 * pointing to where the phone aims: (x, y) is the arrow's centre, kept
 * 2.5 `size` inside the edge, `angle` its direction in radians (scene y grows
 * downwards) and `points` the triangle's tip and two back corners. Returns
 * null for a point inside the scene.
 */
export function edgeArrow(point, scene, size) {
  if (!point || !finite(point.x, point.y)) return null;
  if (!scene || !finite(scene.width, scene.height, size) || size <= 0) throw new TypeError('edgeArrow: scene and size must be positive numbers');
  if (point.x >= 0 && point.y >= 0 && point.x <= scene.width && point.y <= scene.height) return null;
  const mx = Math.min(2.5 * size, scene.width / 2);
  const my = Math.min(2.5 * size, scene.height / 2);
  const x = Math.min(scene.width - mx, Math.max(mx, point.x));
  const y = Math.min(scene.height - my, Math.max(my, point.y));
  const angle = Math.atan2(point.y - y, point.x - x);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const back = { x: x - c * 1.1 * size, y: y - s * 1.1 * size };
  return {
    x, y, angle,
    points: [
      { x: x + c * 2 * size, y: y + s * 2 * size },
      { x: back.x - s * 1.3 * size, y: back.y + c * 1.3 * size },
      { x: back.x + s * 1.3 * size, y: back.y - c * 1.3 * size },
    ],
  };
}

/**
 * Checks a message on `loupe:wand` from a phone:
 * { p: [x, y] | null, g: [gesture], m: mode, r: roll }.
 * Returns { pointer: { x, y } | null | undefined, gestures: [...] } or null,
 * plus `mode` ('camera' | 'gyro' | 'pad') and `roll` (degrees, clockwise as
 * the player sees the phone) when the message has them. `pointer` is
 * undefined when the message does not mention it.
 */
export function parseWandMessage(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  let pointer;
  if (body.p === null) pointer = null;
  else if (body.p !== undefined) {
    if (!Array.isArray(body.p) || body.p.length !== 2 || !finite(body.p[0], body.p[1]) || Math.abs(body.p[0]) > 1e6 || Math.abs(body.p[1]) > 1e6) return null;
    pointer = { x: body.p[0], y: body.p[1] };
  }
  if (body.m !== undefined && !POINTER_MODES.includes(body.m)) return null;
  if (body.r !== undefined && (!finite(body.r) || Math.abs(body.r) > 360)) return null;
  const gestures = [];
  if (body.g !== undefined) {
    if (!Array.isArray(body.g) || body.g.length > 16) return null;
    for (const g of body.g) {
      if (!g || typeof g !== 'object') return null;
      if (g.kind === 'flick' && ['left', 'right', 'up', 'down'].includes(g.direction)) gestures.push({ kind: 'flick', direction: g.direction });
      else if (g.kind === 'twist' && (g.direction === 'cw' || g.direction === 'ccw')) gestures.push({ kind: 'twist', direction: g.direction });
      else if (g.kind === 'shake') gestures.push({ kind: 'shake' });
      else return null;
    }
  }
  const message = { pointer, gestures };
  if (body.m !== undefined) message.mode = body.m;
  if (body.r !== undefined) message.roll = body.r;
  return message;
}
