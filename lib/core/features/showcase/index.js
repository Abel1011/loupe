// Pure logic of the `showcase` Feature, reached through
// loadFeatureLogic('showcase'): the hold arbitration of the screen, the
// Held_Object and Dropped_Object transforms, the pinch, twist and drag turns,
// the easing that lets a dragged object glide after the finger, and the checks
// of the options and of the messages on "loupe:showcase". No browser globals:
// everything here runs in Node.
//
// Scene_Space: x right and y down in scene units, z toward the player (the
// screen plane is z = 0). A transform is
//   { position: { x, y, z }, quaternion: [x, y, z, w], scale }
// where `quaternion` is the object's rotation in Scene_Space (the order of a
// three.js Quaternion) and `scale` a multiple of the object's original size.
//
// Phone_Pose (from the `layer3d` Feature): `matrix` is the row-major rotation
// from the pose frame (x right, y down, z into the screen) to the camera
// (x right, y down, z forward) and `t` the camera coordinates of the scene
// origin. A Scene_Space point (x, y, z) is the pose-frame point (x, y, -z).
//
// A Hold keeps a Held_Object in front of the camera:
//   { distance, offset?, quaternion, scale }
// `offset` is the object's position [x, y, z] in camera coordinates (on the
// optical axis at `distance` when absent) and `quaternion` its rotation in
// camera coordinates, so the object moves and turns with the phone. pickOut
// makes a Hold 600 units out along the tapped ray; flightTransform flies the
// object there from where it rested in 333 ms.
//
// Messages on "loupe:showcase":
//   phone -> screen:
//     { t: 'ask', id, seat }          asks to hold object `id`; `seat` is the
//                                     asking page's random token, so it can
//                                     tell its own holds in the state messages
//     { t: 'pose', id, p, q, s }      the holder's latest Held_Object transform
//     { t: 'drop', id, p, q, s }      the holder drops the object there
//     { t: 'return', id }             the holder puts the object back
//   screen -> all phones, retained under stateKey(id):
//     { t: 'state', id, st: 'held', seat, color }
//     { t: 'state', id, st: 'dropped', p, q, s }
//     { t: 'state', id, st: 'rest' }
// p = [x, y, z] rounded to 0.01, q = [x, y, z, w] rounded to 1e-5, s rounded to 1e-4.

import { quaternionFromMatrix, slerp } from '../layer3d/pose.js';

export const MIN_SCALE = 0.25;
export const MAX_SCALE = 4;
/** Turn of a one-finger drag, radians per CSS pixel. */
export const TURN_RAD_PER_PX = 0.01;
export const MAX_ID_LENGTH = 64;
export const MAX_SEAT_LENGTH = 64;
/** Most Showcase_Objects the screen keeps track of. */
export const MAX_OBJECTS = 500;
export const STATE_KEY_PREFIX = 'o:';
const COORDINATE_LIMIT = 1e7;

const finite = (...values) => values.every((v) => typeof v === 'number' && Number.isFinite(v));
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Divides by the inverse step, so 0.01 steps give -2.01 and not -2.0100000000000002.
const round = (v, step) => Math.round(v / step) / Math.round(1 / step);
const clean = (v) => (Object.is(v, -0) ? 0 : v);

/** True for a valid Showcase_Object id: a non-empty string of at most 64 characters or a safe integer. */
export function isObjectId(id) {
  if (typeof id === 'string') return id.length > 0 && id.length <= MAX_ID_LENGTH;
  return Number.isSafeInteger(id);
}

const isSeat = (seat) => typeof seat === 'string' && seat.length > 0 && seat.length <= MAX_SEAT_LENGTH;

/** The retained key of object `id`'s state. */
export function stateKey(id) {
  return `${STATE_KEY_PREFIX}${id}`;
}

/** `s` clamped to 0.25..4. */
export function clampScale(s) {
  if (!finite(s)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
}

// ---- quaternions [x, y, z, w] ------------------------------------------------

/** Hamilton product a * b: the rotation b, then a. */
export function qMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

export function qConj(q) {
  return [-q[0], -q[1], -q[2], q[3]];
}

/** The unit quaternion of q, or null when q is not four finite numbers with a length. */
export function qNormalize(q) {
  if (!Array.isArray(q) || q.length !== 4 || !finite(...q)) return null;
  const n = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!(n > 1e-9)) return null;
  return q.map((v) => v / n);
}

/** Rotation by `angle` radians about the unit `axis` [x, y, z]. */
export function qAxisAngle(axis, angle) {
  const s = Math.sin(angle / 2);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)];
}

/** Angle in radians of the rotation between quaternions a and b (0..pi). */
export function qAngle(a, b) {
  const d = qMul(a, qConj(b));
  return 2 * Math.atan2(Math.hypot(d[0], d[1], d[2]), Math.abs(d[3]));
}

/** Rotate the vector v [x, y, z] by the unit quaternion q. */
export function qRotate(q, v) {
  const p = qMul(qMul(q, [v[0], v[1], v[2], 0]), qConj(q));
  return [p[0], p[1], p[2]];
}

// Scene_Space and the pose frame differ by the mirror F = diag(1, 1, -1); a
// rotation X of one frame is F X F in the other: (x, y, z, w) -> (-x, -y, z, w).
const flip = (q) => [-q[0], -q[1], q[2], q[3]];

// ---- transforms --------------------------------------------------------------

function checkPose(pose) {
  const M = pose?.matrix;
  const t = pose?.t;
  if (!Array.isArray(M) || M.length !== 9 || !finite(...M) || !t || !finite(t.x, t.y, t.z)) return null;
  return { M, t: [t.x, t.y, t.z], q: quaternionFromMatrix(M) };
}

/** A checked copy of a transform, or null. */
export function checkTransform(transform) {
  const p = transform?.position;
  if (!p || !finite(p.x, p.y, p.z)) return null;
  if (Math.max(Math.abs(p.x), Math.abs(p.y), Math.abs(p.z)) > COORDINATE_LIMIT) return null;
  const q = qNormalize(transform.quaternion);
  const s = transform.scale;
  if (!q || !finite(s) || s < MIN_SCALE || s > MAX_SCALE) return null;
  return { position: { x: p.x, y: p.y, z: p.z }, quaternion: q, scale: s };
}

/**
 * pickUp(pose, transform) -> Hold, or null for a bad pose or transform.
 * The object is picked up at its distance from the camera and keeps the
 * rotation it shows to the camera.
 */
export function pickUp(pose, transform) {
  const P = checkPose(pose);
  const T = checkTransform(transform);
  if (!P || !T) return null;
  const { M, t } = P;
  const w = [T.position.x, T.position.y, -T.position.z];
  const c = [0, 1, 2].map((r) => M[r * 3] * w[0] + M[r * 3 + 1] * w[1] + M[r * 3 + 2] * w[2] + t[r]);
  const distance = Math.max(1e-6, Math.hypot(c[0], c[1], c[2]));
  return { distance, quaternion: qNormalize(qMul(P.q, flip(T.quaternion))), scale: T.scale };
}

/** The camera-frame position [x, y, z] of a Hold: its `offset`, or on the optical axis at `distance`. */
function holdOffset(hold) {
  if (Array.isArray(hold.offset)) return hold.offset.length === 3 && finite(...hold.offset) && hold.offset[2] > 0 ? hold.offset : null;
  return finite(hold.distance) && hold.distance > 0 ? [0, 0, hold.distance] : null;
}

/** The Scene_Space point of the camera-frame point `c`, for a checked pose. */
function sceneOf(P, c) {
  const { M, t } = P;
  const d = [c[0] - t[0], c[1] - t[1], c[2] - t[2]];
  // M^T (c - t)
  const w = [0, 1, 2].map((k) => M[k] * d[0] + M[3 + k] * d[1] + M[6 + k] * d[2]);
  return { x: clean(w[0]), y: clean(w[1]), z: clean(-w[2]) };
}

/**
 * heldTransform(pose, hold) -> transform of the Held_Object for the phone at
 * `pose`: at the Hold's place in the camera frame (on the optical axis at the
 * pick-up distance unless the Hold has an `offset`), turned with the camera.
 * Null for a bad pose or hold.
 */
export function heldTransform(pose, hold) {
  const P = checkPose(pose);
  if (!P || !hold) return null;
  const c = holdOffset(hold);
  const qc = qNormalize(hold.quaternion);
  if (!c || !qc) return null;
  return {
    position: sceneOf(P, c),
    quaternion: qNormalize(flip(qMul(qConj(P.q), qc))),
    scale: clampScale(hold.scale),
  };
}

// ---- pulling an object out of the screen ---------------------------------------

/** Distance in front of the phone, in scene units, where a picked-up object is held. */
export const HOLD_DISTANCE = 600;
/** Time an object takes to fly from where it rests to the hand (ms). */
export const FLIGHT_MS = 333;

/**
 * The camera-frame position [x, y, z] at `distance` along the ray from the
 * camera through the CSS point `pixel`, found with `project(sceneVector)` (the
 * layer3d Feature's projection, to CSS px or null), so the point shows under
 * the pixel. Null when the ray cannot be found.
 */
export function offsetAtPixel(pose, pixel, project, distance = HOLD_DISTANCE) {
  const P = checkPose(pose);
  if (!P || !pixel || !finite(pixel.x, pixel.y) || typeof project !== 'function' || !(distance > 0)) return null;
  const offsetOf = (a, b) => {
    const n = Math.hypot(a, b, 1);
    return [(a / n) * distance, (b / n) * distance, distance / n];
  };
  const pixelOf = (a, b) => {
    const p = project(sceneOf(P, offsetOf(a, b)));
    return p && finite(p.x, p.y) ? p : null;
  };
  // Newton's method on the tangents (a, b) of the ray; the map is nearly affine.
  let a = 0;
  let b = 0;
  const h = 1e-3;
  for (let i = 0; i < 12; i++) {
    const p0 = pixelOf(a, b);
    const pa = pixelOf(a + h, b);
    const pb = pixelOf(a, b + h);
    if (!p0 || !pa || !pb) return null;
    const rx = pixel.x - p0.x;
    const ry = pixel.y - p0.y;
    if (Math.hypot(rx, ry) < 1e-4) break;
    const j = [(pa.x - p0.x) / h, (pb.x - p0.x) / h, (pa.y - p0.y) / h, (pb.y - p0.y) / h];
    const det = j[0] * j[3] - j[1] * j[2];
    if (!(Math.abs(det) > 1e-9)) return null;
    const da = (j[3] * rx - j[1] * ry) / det;
    const db = (-j[2] * rx + j[0] * ry) / det;
    const step = Math.hypot(da, db);
    const k = step > 2 ? 2 / step : 1;
    a += da * k;
    b += db * k;
  }
  const end = pixelOf(a, b);
  if (!end || Math.hypot(pixel.x - end.x, pixel.y - end.y) > 0.5) return null;
  return offsetOf(a, b);
}

/**
 * pickOut(pose, transform, pixel, project, distance = 600) -> Hold, or null for
 * a bad pose or transform. Like pickUp, but the object is held `distance`
 * scene units in front of the phone along the ray through the tapped CSS
 * point `pixel` (on the optical axis when that ray cannot be found). The Hold
 * stays fixed in the camera frame.
 */
export function pickOut(pose, transform, pixel, project, distance = HOLD_DISTANCE) {
  const hold = pickUp(pose, transform);
  if (!hold || !(distance > 0)) return null;
  const offset = offsetAtPixel(pose, pixel, project, distance) ?? [0, 0, distance];
  return { ...hold, distance, offset };
}

/**
 * The eased share (0..1) of the flight done after `elapsedMs`: ease-out
 * (cubic) over FLIGHT_MS, 0 before the start and 1 from FLIGHT_MS on.
 */
export function flightProgress(elapsedMs) {
  if (!finite(elapsedMs)) return elapsedMs === Infinity ? 1 : 0;
  const p = Math.min(1, Math.max(0, elapsedMs / FLIGHT_MS));
  return 1 - (1 - p) ** 3;
}

/**
 * flightTransform(pose, hold, from, elapsedMs) -> the transform of an object
 * `elapsedMs` into its flight from the world transform `from` (where it
 * rested) to the Hold in the camera frame of the phone at `pose` now. Null
 * for a bad pose or hold. The start stays where it was in the world; only the
 * end follows the phone.
 */
export function flightTransform(pose, hold, from, elapsedMs) {
  const end = heldTransform(pose, hold);
  const k = flightProgress(elapsedMs);
  if (!end || k >= 1) return end;
  return blendTransform(from, end, k);
}

/** How long a returned object takes to fly back to its resting place, in ms. */
export const RETURN_MS = 500;

/**
 * blendTransform(from, to, k) -> the transform k of the way from `from` to `to`
 * (k in 0..1): positions and scales blended, rotations slerped. `to` when
 * `from` is not a valid transform.
 */
export function blendTransform(from, to, k) {
  const start = checkTransform(from);
  const end = checkTransform(to);
  if (!end) return null;
  if (!start || k >= 1) return end;
  const t = Math.max(0, k);
  const lerp = (x, y) => x + (y - x) * t;
  return {
    position: { x: lerp(start.position.x, end.position.x), y: lerp(start.position.y, end.position.y), z: lerp(start.position.z, end.position.z) },
    quaternion: qNormalize(slerp(start.quaternion, end.quaternion, t)),
    scale: clampScale(lerp(start.scale, end.scale)),
  };
}

/**
 * dragHold(pose, hold, delta, project) -> the Hold moved sideways in the
 * camera frame so the object follows a finger that moved by `delta` CSS px
 * (the object keeps its distance). The Hold unchanged when it cannot be moved.
 */
export function dragHold(pose, hold, delta, project) {
  const now = heldTransform(pose, hold);
  if (!now || !delta || !finite(delta.x, delta.y) || typeof project !== 'function') return hold;
  const p = project(now.position);
  if (!p || !finite(p.x, p.y)) return hold;
  const c = holdOffset(hold);
  const offset = offsetAtPixel(pose, { x: p.x + delta.x, y: p.y + delta.y }, project, Math.hypot(c[0], c[1], c[2]));
  return offset ? { ...hold, offset } : hold;
}

/** The Hold scaled by a pinch: `startScale` times the finger distance ratio, clamped to 0.25..4. */
export function pinchScale(startScale, startDistance, distance) {
  if (!finite(startScale, startDistance, distance) || !(startDistance > 0) || !(distance > 0)) return clampScale(startScale);
  return clampScale(startScale * (distance / startDistance));
}

/** The Hold with its scale set (clamped to 0.25..4). */
export function scaleHold(hold, scale) {
  return { ...hold, scale: clampScale(scale) };
}

/**
 * The Hold turned by a two-finger twist of `angle` radians about the view
 * axis (positive: clockwise on the phone's screen, as CSS angles with y down).
 */
export function twistHold(hold, angle) {
  if (!finite(angle)) return hold;
  return { ...hold, quaternion: qNormalize(qMul(qAxisAngle([0, 0, 1], angle), hold.quaternion)) };
}

/**
 * The Hold turned by a one-finger drag of `dx` CSS px about the vertical axis
 * of the view: dragging right turns the side facing the player to the right.
 */
export function turnHold(hold, dx) {
  if (!finite(dx)) return hold;
  return { ...hold, quaternion: qNormalize(qMul(qAxisAngle([0, 1, 0], -dx * TURN_RAD_PER_PX), hold.quaternion)) };
}

/**
 * orientHold(pose, hold, quaternion) -> the Hold turned so that, for the phone
 * at `pose`, the object shows the Scene_Space rotation `quaternion`. With it a
 * Held_Object keeps its orientation in the room while it follows the phone.
 * The Hold unchanged for a bad pose or quaternion.
 */
export function orientHold(pose, hold, quaternion) {
  const P = checkPose(pose);
  const q = qNormalize(quaternion);
  if (!P || !q) return hold;
  return { ...hold, quaternion: qNormalize(qMul(P.q, flip(q))) };
}

/** How fast a Held_Object catches up with the finger: the share left after t seconds is exp(-14 t). */
export const FOLLOW_RATE = 14;

/**
 * followOffset(from, to, dtMs) -> the camera-frame position [x, y, z] that
 * eases from `from` toward `to` over `dtMs` milliseconds at FOLLOW_RATE, so a
 * dragged object glides after the finger instead of jumping with each touch
 * event. Its distance from the camera eases on its own, so an object dragged
 * sideways stays at its distance all the way. `to` once less than 0.001
 * scene units are left, or when `from` is missing; null when `to` is not
 * three finite numbers.
 */
export function followOffset(from, to, dtMs) {
  if (!Array.isArray(to) || to.length !== 3 || !finite(...to)) return null;
  if (!Array.isArray(from) || from.length !== 3 || !finite(...from) || !finite(dtMs)) return [...to];
  const k = 1 - Math.exp((-Math.max(0, dtMs) / 1000) * FOLLOW_RATE);
  const next = from.map((v, i) => v + (to[i] - v) * k);
  const length = Math.hypot(...next);
  const a = Math.hypot(...from);
  const reach = a + (Math.hypot(...to) - a) * k;
  // The straight blend cuts the corner toward the camera; it is pushed back out to the eased distance.
  const out = length > 1e-9 ? next.map((v) => (v / length) * reach) : next;
  return Math.hypot(out[0] - to[0], out[1] - to[1], out[2] - to[2]) < 1e-3 ? [...to] : out;
}

// ---- options -------------------------------------------------------------------

/**
 * The options of the Feature and their defaults: every touch control is on, and
 * so are the Drop and Return buttons (`dropButton: false` and
 * `returnButton: false` leave them out, for an App with its own back control).
 */
export const DEFAULT_OPTIONS = Object.freeze({ drag: true, turn: true, pinch: true, tilt: true, dropButton: true, returnButton: true });

/**
 * checkOptions(options) -> { drag, turn, pinch, tilt, dropButton, returnButton },
 * the defaults filled in. Throws, naming the option, for an unknown name or a value that is not
 * true or false.
 */
export function checkOptions(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('showcase: options must be an object');
  const names = Object.keys(DEFAULT_OPTIONS);
  const unknown = Object.keys(options).filter((k) => !names.includes(k));
  if (unknown.length) throw new TypeError(`showcase: unknown option ${unknown.map((k) => `"${k}"`).join(', ')} (known: ${names.join(', ')})`);
  for (const [name, value] of Object.entries(options)) {
    if (typeof value !== 'boolean') throw new TypeError(`showcase: the option "${name}" must be true or false`);
  }
  return { ...DEFAULT_OPTIONS, ...options };
}

// ---- messages ------------------------------------------------------------------

/** The message fields { p, q, s } of a transform, rounded. */
export function transformFields(transform) {
  const { position: p, quaternion: q, scale: s } = transform;
  return {
    p: [p.x, p.y, p.z].map((v) => clean(round(v, 0.01))),
    q: q.map((v) => clean(round(v, 1e-5))),
    s: clean(round(clampScale(s), 1e-4)),
  };
}

/** The transform of the message fields { p, q, s }, or null. */
export function parseTransform(fields) {
  if (!isPlainObject(fields) || !Array.isArray(fields.p) || fields.p.length !== 3) return null;
  return checkTransform({ position: { x: fields.p[0], y: fields.p[1], z: fields.p[2] }, quaternion: fields.q, scale: fields.s });
}

/** The transform as every page sees it after it went through a message. */
export function roundTransform(transform) {
  return parseTransform(transformFields(transform));
}

export const askMessage = (id, seat) => ({ t: 'ask', id, seat });
export const poseMessage = (id, transform) => ({ t: 'pose', id, ...transformFields(transform) });
export const dropMessage = (id, transform) => ({ t: 'drop', id, ...transformFields(transform) });
export const returnMessage = (id) => ({ t: 'return', id });

/**
 * Checks a phone message. Returns { kind: 'ask', id, seat },
 * { kind: 'pose' | 'drop', id, transform }, { kind: 'return', id } or null.
 */
export function parsePhoneMessage(body) {
  if (!isPlainObject(body) || !isObjectId(body.id)) return null;
  switch (body.t) {
    case 'ask':
      return isSeat(body.seat) ? { kind: 'ask', id: body.id, seat: body.seat } : null;
    case 'pose':
    case 'drop': {
      const transform = parseTransform(body);
      return transform ? { kind: body.t, id: body.id, transform } : null;
    }
    case 'return':
      return { kind: 'return', id: body.id };
    default:
      return null;
  }
}

/** The retained state message of a book entry ({ id, state, seat, color, transform }). */
export function stateMessage(entry) {
  if (entry.state === 'held') return { t: 'state', id: entry.id, st: 'held', seat: entry.seat, color: entry.color ?? null };
  if (entry.state === 'dropped') return { t: 'state', id: entry.id, st: 'dropped', ...transformFields(entry.transform) };
  return { t: 'state', id: entry.id, st: 'rest' };
}

/**
 * Checks a state message from the screen. Returns { id, state: 'held', seat, color },
 * { id, state: 'dropped', transform }, { id, state: 'rest' } or null.
 */
export function parseStateMessage(body) {
  if (!isPlainObject(body) || body.t !== 'state' || !isObjectId(body.id)) return null;
  if (body.st === 'held') {
    if (!isSeat(body.seat)) return null;
    return { id: body.id, state: 'held', seat: body.seat, color: typeof body.color === 'string' ? body.color : null };
  }
  if (body.st === 'dropped') {
    const transform = parseTransform(body);
    return transform ? { id: body.id, state: 'dropped', transform } : null;
  }
  if (body.st === 'rest') return { id: body.id, state: 'rest' };
  return null;
}

// ---- hold arbitration (the screen) --------------------------------------------

/**
 * createShowcaseBook() -> book, the Host's record of the Showcase_Objects.
 * An object no Phone holds is at rest or dropped; a Phone holds at most one.
 *   ask(phoneId, id, seat, extra) -> entry | null   grants a hold to the first
 *       Phone that asks for an object no Phone holds; null when refused
 *       (held by any Phone, the asker already holds another, a bad id or seat)
 *   report(phoneId, id, transform) -> boolean   the holder's latest transform
 *   drop(phoneId, id, transform) -> entry | null    the holder drops it there
 *   giveBack(phoneId, id) -> entry | null           the holder puts it back at rest
 *   leave(phoneId) -> [entry]   the Phone's Held_Object becomes a Dropped_Object
 *       at its last reported transform (at rest when it never reported one)
 *   get(id) -> entry            { id, state: 'rest' } for an object nobody touched
 *   list() -> [entry]           the held and dropped objects
 *   holding(phoneId) -> id | null
 * entry: { id, state: 'held' | 'dropped' | 'rest', phoneId, seat, transform, ...extra }
 * (copies; `transform` is null until the holder reports one).
 */
export function createShowcaseBook({ maxObjects = MAX_OBJECTS } = {}) {
  const entries = new Map(); // id -> entry (held or dropped)
  const copy = (e) => ({ ...e, transform: e.transform ? { ...e.transform, position: { ...e.transform.position }, quaternion: [...e.transform.quaternion] } : null });
  const rest = (id) => ({ id, state: 'rest', phoneId: null, seat: null, transform: null });
  const isPhone = (phoneId) => typeof phoneId === 'string' && phoneId.length > 0;
  const holdingId = (phoneId) => {
    for (const e of entries.values()) if (e.state === 'held' && e.phoneId === phoneId) return e.id;
    return null;
  };
  const heldBy = (phoneId, id) => {
    const e = entries.get(id);
    return e && e.state === 'held' && e.phoneId === phoneId ? e : null;
  };
  const toRest = (id) => {
    entries.delete(id);
    return rest(id);
  };

  return {
    ask(phoneId, id, seat, extra = {}) {
      if (!isPhone(phoneId) || !isObjectId(id) || !isSeat(seat)) return null;
      const e = entries.get(id);
      if (e?.state === 'held') return null;
      if (holdingId(phoneId) !== null) return null;
      if (!e && entries.size >= maxObjects) return null;
      const next = { ...extra, id, state: 'held', phoneId, seat, transform: e?.transform ?? null };
      entries.delete(id);
      entries.set(id, next);
      return copy(next);
    },
    report(phoneId, id, transform) {
      const e = heldBy(phoneId, id);
      const t = checkTransform(transform);
      if (!e || !t) return false;
      e.transform = t;
      return true;
    },
    drop(phoneId, id, transform) {
      const e = heldBy(phoneId, id);
      const t = checkTransform(transform);
      if (!e || !t) return null;
      const next = { id, state: 'dropped', phoneId: null, seat: null, transform: t };
      entries.set(id, next);
      return copy(next);
    },
    giveBack(phoneId, id) {
      return heldBy(phoneId, id) ? toRest(id) : null;
    },
    leave(phoneId) {
      const out = [];
      for (const e of [...entries.values()]) {
        if (e.state !== 'held' || e.phoneId !== phoneId) continue;
        if (!e.transform) out.push(toRest(e.id));
        else {
          const next = { id: e.id, state: 'dropped', phoneId: null, seat: null, transform: e.transform };
          entries.set(e.id, next);
          out.push(copy(next));
        }
      }
      return out;
    },
    get: (id) => (entries.has(id) ? copy(entries.get(id)) : rest(id)),
    list: () => [...entries.values()].map(copy),
    holding: (phoneId) => holdingId(phoneId),
  };
}
