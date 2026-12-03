// Pure logic of the `showcase` Feature, reached through
// loadFeatureLogic('showcase'): the hold arbitration of the screen, the
// Held_Object and Dropped_Object transforms, the pinch, twist and drag turns,
// and the checks of the messages on "loupe:showcase". No browser globals:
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
//   { distance, quaternion, scale }
// `distance` is the pick-up distance along the optical axis and `quaternion`
// the object's rotation in camera coordinates, so the object moves and turns
// with the phone.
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

import { quaternionFromMatrix } from '../layer3d/pose.js';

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

/**
 * heldTransform(pose, hold) -> transform of the Held_Object for the phone at
 * `pose`: on the camera's optical axis at the pick-up distance, turned with
 * the camera. Null for a bad pose or hold.
 */
export function heldTransform(pose, hold) {
  const P = checkPose(pose);
  if (!P || !hold || !finite(hold.distance) || !(hold.distance > 0)) return null;
  const qc = qNormalize(hold.quaternion);
  if (!qc) return null;
  const { M, t } = P;
  const d = [-t[0], -t[1], hold.distance - t[2]];
  // M^T (c - t), with c = (0, 0, distance).
  const w = [0, 1, 2].map((k) => M[k] * d[0] + M[3 + k] * d[1] + M[6 + k] * d[2]);
  return {
    position: { x: clean(w[0]), y: clean(w[1]), z: clean(-w[2]) },
    quaternion: qNormalize(flip(qMul(qConj(P.q), qc))),
    scale: clampScale(hold.scale),
  };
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
