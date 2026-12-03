// The `showcase` Feature: objects of the screen's 3D scene that a player pulls
// out of the screen with a tap, scales and turns in the hand, and drops in the
// room. It needs `layer3d` (the objects are three.js objects in Scene_Space,
// z toward the player, the screen plane at z = 0).
//
// Channel "loupe:showcase" (messages checked in lib/core/features/showcase):
//   phone -> screen: ask { t: 'ask', id, seat }, pose / drop { t, id, p, q, s },
//     return { t: 'return', id }
//   screen -> all phones, retained under "o:<id>": the state of each object,
//     { t: 'state', id, st: 'held' | 'dropped' | 'rest', ... }
// The screen grants a hold to the first phone that asks; a phone holds at most
// one object. A tap, or a drag that starts on an object, pulls it out of the
// screen: in about a third of a second it flies to a point 600 scene units in
// front of the phone along the tapped ray, and stays there in the phone's
// camera frame as the phone moves. A drag then moves it sideways, a pinch
// scales it and a twist turns it. The holder reports its transform
// (at most 10 times a second). When the holder drops it, or leaves the room,
// the object stays where it was as a Dropped_Object, the same place on every
// phone. Putting it back returns it to its resting place inside the screen.
//
// Options: none.
// Feature_Api on the lens:
//   add(id, object3d, restingPosition) -> object3d   adds a Showcase_Object: `id` a
//       string (1..64 characters) or an integer, `object3d` a three.js object that is
//       also added to the layer3d scene, `restingPosition` { x, y, z } with z <= 0
//   remove(id)           takes the object out (a held one is put back first)
//   ids()                the ids added
//   stateOf(id)          'rest' | 'held' (by this phone) | 'taken' (held by another
//                        phone, the object is hidden) | 'dropped' | null (unknown id)
//   holding()            the id this phone holds, or null
//   ask(id)              the same as tapping the object; false when it cannot be asked now
//   drop(), giveBack()   the same as the drop and return buttons; false when nothing is held
// Feature_Api on the screen:
//   objects()            [{ id, state, phoneId, color, transform }] of the held and dropped objects
//   stateOf(id)          the same record for one id ({ id, state: 'rest', ... } when untouched)
//   onChange(fn) -> off  fn(record) after each change: an object held, dropped or put back

import {
  MAX_ID_LENGTH, isObjectId, stateKey, createShowcaseBook, askMessage, poseMessage, dropMessage, returnMessage,
  parsePhoneMessage, parseStateMessage, stateMessage, roundTransform, pickOut, flightTransform, dragHold, pinchScale,
  scaleHold, twistHold,
} from '../../core/features/showcase/index.js';
import { PHONE_COLORS } from '../../core/features/palette.js';

const FALLBACK_COLOR = PHONE_COLORS[0];
/** Least time between two reports of a Held_Object (ms). */
export const REPORT_EVERY_MS = 100;
/** A tap lands on an object within this many CSS px of its centre, at least. */
export const MIN_HIT_PX = 36;
/** A finger that moves farther than this (CSS px) is a drag, not a tap. */
const TAP_SLOP_PX = 12;
export const DROP_LABEL = 'Drop';
export const RETURN_LABEL = 'Return';

export function start(ctx, options = {}) {
  if (options && Object.keys(options).length) throw new TypeError('showcase: this Feature has no options');
  return ctx.page === 'screen' ? startScreen(ctx) : startLens(ctx);
}

// ---- screen -----------------------------------------------------------------

function startScreen(ctx) {
  const book = createShowcaseBook();
  const listeners = new Set();

  const record = (e) => ({
    id: e.id, state: e.state, phoneId: e.phoneId ?? null, color: e.color ?? null,
    transform: e.transform ? { ...e.transform, position: { ...e.transform.position }, quaternion: [...e.transform.quaternion] } : null,
  });

  function publish(entry) {
    ctx.room.sendRetained(stateKey(entry.id), stateMessage(entry));
    const r = record(entry);
    for (const fn of [...listeners]) fn(r);
  }

  const offRoom = ctx.room.on(({ body, from }) => {
    if (!from) return;
    const m = parsePhoneMessage(body);
    if (!m) return;
    let entry = null;
    switch (m.kind) {
      case 'ask':
        entry = book.ask(from, m.id, m.seat, { color: ctx.phoneColor(from) ?? FALLBACK_COLOR });
        break;
      case 'pose':
        book.report(from, m.id, m.transform);
        break;
      case 'drop':
        entry = book.drop(from, m.id, m.transform);
        break;
      default:
        entry = book.giveBack(from, m.id);
    }
    if (entry) publish(entry);
  });

  const offLeave = ctx.onPhoneLeave((phoneId) => {
    for (const entry of book.leave(phoneId)) publish(entry);
  });

  const api = Object.freeze({
    objects: () => book.list().map(record),
    stateOf: (id) => record(book.get(id)),
    onChange(fn) {
      if (typeof fn !== 'function') throw new TypeError('showcase.onChange: expected a function');
      const guarded = ctx.guard(fn);
      listeners.add(guarded);
      return () => listeners.delete(guarded);
    },
  });

  return {
    api,
    stop() {
      offRoom();
      offLeave();
      listeners.clear();
    },
  };
}

// ---- lens -------------------------------------------------------------------

const newSeat = () => globalThis.crypto?.randomUUID?.() ?? `${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function startLens(ctx) {
  const layer = ctx.features?.layer3d;
  if (!layer || !layer.THREE) throw new Error('showcase needs the layer3d Feature, which is not available');
  const seat = newSeat();
  let stopped = false;

  const objects = new Map(); // id -> { id, obj, rest, baseQuaternion, baseScale, status, radius }
  const states = new Map(); // id -> latest parsed state message, also for objects not added yet
  const pending = new Map(); // id -> Hold computed when this phone asked
  let held = null; // { id, hold, shown, reportedAt, reported }
  let removeButtons = [];

  // ---- applying transforms to three.js objects ---------------------------------

  function place(entry, transform) {
    const { obj, baseScale } = entry;
    obj.position.set(transform.position.x, transform.position.y, transform.position.z);
    obj.quaternion.set(...transform.quaternion);
    obj.scale.set(baseScale.x * transform.scale, baseScale.y * transform.scale, baseScale.z * transform.scale);
    obj.updateMatrix?.();
    obj.visible = true;
  }

  function toRest(entry) {
    const { obj, rest, baseQuaternion, baseScale } = entry;
    obj.position.set(rest.x, rest.y, rest.z);
    obj.quaternion.copy(baseQuaternion);
    obj.scale.copy(baseScale);
    obj.visible = true;
    entry.status = 'rest';
  }

  const transformOf = (entry) => ({
    position: { x: entry.obj.position.x, y: entry.obj.position.y, z: entry.obj.position.z },
    quaternion: entry.obj.quaternion.toArray(),
    scale: entry.obj.scale.x / entry.baseScale.x,
  });

  // ---- following the phone -------------------------------------------------------

  const currentPose = () => (layer.visible ? layer.pose() : null);

  /** Puts the Held_Object where the current pose, hold and flight say. */
  function follow() {
    if (!held) return;
    const pose = currentPose();
    const shown = pose ? flightTransform(pose, held.hold, held.from, held.elapsed) : null;
    if (!shown) return;
    held.shown = shown;
    place(objects.get(held.id), shown);
  }

  function report(time) {
    if (!held?.shown) return;
    if (held.reportedAt !== null && time - held.reportedAt < REPORT_EVERY_MS) return;
    const message = poseMessage(held.id, held.shown);
    const key = JSON.stringify(message);
    if (key === held.reported) return;
    held.reported = key;
    held.reportedAt = time;
    ctx.room.sendToHost(message);
  }

  const offDraw = ctx.onDrawOverLayer((g, time) => {
    if (!held) return;
    // The flight starts at the first frame after the hold was granted.
    held.startedAt ??= time;
    held.elapsed = time - held.startedAt;
    follow();
    report(time);
  });
  // The lens computes the Homography after the drawing hooks of a frame, and
  // layer3d updates its pose first: following again keeps the object on the
  // pose that is drawn.
  const offHomography = ctx.onHomography(() => follow());

  // ---- holding -------------------------------------------------------------------

  function startHold(id, hold) {
    // A finger that is still dragging the object it asked for goes on dragging it.
    const dragging = [...taps].find(([, tap]) => tap.moved && tap.id === id);
    const entry = objects.get(id);
    held = { id, hold, from: transformOf(entry), startedAt: null, elapsed: 0, shown: null, reportedAt: null, reported: null };
    entry.status = 'held';
    removeButtons = [
      ctx.buttonSlot({ label: DROP_LABEL, onPress: ctx.guard(drop) }),
      ctx.buttonSlot({ label: RETURN_LABEL, onPress: ctx.guard(giveBack) }),
    ];
    if (dragging) {
      const [pointerId, tap] = dragging;
      const last = tap.last ?? { x: tap.x, y: tap.y };
      pointers.set(pointerId, last);
      baseline();
      // The finger moved while the screen was deciding: the object catches up with it.
      const pose = currentPose();
      if (pose) held.hold = dragHold(pose, held.hold, { x: last.x - tap.x, y: last.y - tap.y }, layer.project);
    }
    follow();
  }

  function endHold() {
    for (const remove of removeButtons) remove();
    removeButtons = [];
    held = null;
    gesture = null;
    pointers.clear();
  }

  function drop() {
    if (!held || stopped) return false;
    const { id } = held;
    follow();
    const entry = objects.get(id);
    const transform = roundTransform(held.shown ?? transformOf(entry));
    if (!transform) return false;
    ctx.room.sendToHost(dropMessage(id, transform));
    place(entry, transform);
    entry.status = 'dropped';
    endHold();
    return true;
  }

  function giveBack() {
    if (!held || stopped) return false;
    const entry = objects.get(held.id);
    ctx.room.sendToHost(returnMessage(held.id));
    toRest(entry);
    endHold();
    return true;
  }

  // ---- picking -------------------------------------------------------------------

  function radiusOf(entry) {
    try {
      const box = new layer.THREE.Box3().setFromObject(entry.obj);
      const sphere = box.getBoundingSphere(new layer.THREE.Sphere());
      return Number.isFinite(sphere.radius) ? sphere.radius : 0;
    } catch {
      return 0;
    }
  }

  /** The id of the free object under the CSS point, or null. */
  function pick(css) {
    const pose = currentPose();
    if (!pose) return null;
    // The camera's right direction in Scene_Space (the pose frame mirrors z).
    const M = pose.matrix;
    const right = [M[0], M[1], -M[2]];
    let best = null;
    for (const entry of objects.values()) {
      if (entry.status !== 'rest' && entry.status !== 'dropped') continue;
      const p = entry.obj.position;
      const c = layer.project({ x: p.x, y: p.y, z: p.z });
      if (!c) continue;
      const r = radiusOf(entry);
      const edge = layer.project({ x: p.x + right[0] * r, y: p.y + right[1] * r, z: p.z + right[2] * r });
      const reach = Math.max(MIN_HIT_PX, edge ? Math.hypot(edge.x - c.x, edge.y - c.y) : 0);
      const d = Math.hypot(css.x - c.x, css.y - c.y);
      if (d <= reach && (!best || d < best.d)) best = { id: entry.id, d };
    }
    return best?.id ?? null;
  }

  /** Asks for the object; `css` is the tapped point (the object's own place when left out). */
  function ask(id, css) {
    const entry = objects.get(id);
    const pose = currentPose();
    if (stopped || !entry || held || !pose) return false;
    if (entry.status !== 'rest' && entry.status !== 'dropped') return false;
    const p = entry.obj.position;
    const at = css ?? layer.project({ x: p.x, y: p.y, z: p.z });
    const hold = pickOut(pose, transformOf(entry), at, layer.project);
    if (!hold) return false;
    pending.set(id, hold);
    ctx.room.sendToHost(askMessage(id, seat));
    return true;
  }

  // ---- gestures while holding ------------------------------------------------------

  const pointers = new Map(); // pointer id -> { x, y }
  const taps = new Map(); // pointer id -> { id, x, y, moved }
  let gesture = null;

  function baseline() {
    const pts = [...pointers.values()];
    if (pts.length >= 2) {
      const [a, b] = pts;
      gesture = { fingers: 2, distance: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x), scale: held.hold.scale };
    } else if (pts.length === 1) gesture = { fingers: 1, x: pts[0].x, y: pts[0].y };
    else gesture = null;
  }

  function moveHeld(point) {
    pointers.set(point.id, { x: point.css.x, y: point.css.y });
    const pts = [...pointers.values()];
    if (!gesture || gesture.fingers !== Math.min(2, pts.length)) baseline();
    if (gesture?.fingers === 2) {
      const [a, b] = pts;
      const distance = Math.hypot(b.x - a.x, b.y - a.y);
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      held.hold = scaleHold(held.hold, pinchScale(gesture.scale, gesture.distance, distance));
      held.hold = twistHold(held.hold, wrapAngle(angle - gesture.angle));
      gesture.angle = angle;
    } else if (gesture?.fingers === 1) {
      const pose = currentPose();
      if (pose) held.hold = dragHold(pose, held.hold, { x: pts[0].x - gesture.x, y: pts[0].y - gesture.y }, layer.project);
      gesture.x = pts[0].x;
      gesture.y = pts[0].y;
    }
    follow();
  }

  const release = ctx.inputClaim.grab({
    predicate: (point) => {
      if (held) return true;
      if (point.pointers !== 1) return false;
      const id = pick(point.css);
      if (id === null) return false;
      taps.set(point.id, { id, x: point.css.x, y: point.css.y, moved: false });
      return true;
    },
    onDown: (point) => {
      if (!held) return;
      pointers.set(point.id, { x: point.css.x, y: point.css.y });
      baseline();
    },
    onMove: (point) => {
      if (held) {
        moveHeld(point);
        return;
      }
      const tap = taps.get(point.id);
      if (!tap) return;
      tap.last = { x: point.css.x, y: point.css.y };
      // A drag that starts on an object asks for it, and goes on as a drag of the held object.
      if (!tap.moved && Math.hypot(point.css.x - tap.x, point.css.y - tap.y) > TAP_SLOP_PX) {
        tap.moved = true;
        ask(tap.id, { x: tap.x, y: tap.y });
      }
    },
    onUp: (point) => {
      if (held) {
        pointers.delete(point.id);
        baseline();
      }
      const tap = taps.get(point.id);
      taps.delete(point.id);
      if (tap && !held && !tap.moved && point.phase === 'up') ask(tap.id);
    },
  });

  // ---- states from the screen ----------------------------------------------------

  function applyState(id) {
    const entry = objects.get(id);
    const state = states.get(id);
    if (!entry || !state) return;
    if (state.state === 'held') {
      if (state.seat === seat) {
        const hold = pending.get(id);
        pending.clear();
        if (held?.id === id) return;
        if (!hold || held) {
          ctx.room.sendToHost(returnMessage(id)); // a hold this page cannot use
          return;
        }
        startHold(id, hold);
        return;
      }
      pending.delete(id);
      if (held?.id === id) endHold();
      entry.obj.visible = false;
      entry.status = 'taken';
      return;
    }
    pending.delete(id);
    if (held?.id === id) endHold();
    if (state.state === 'dropped') {
      place(entry, state.transform);
      entry.status = 'dropped';
    } else toRest(entry);
  }

  const offRoom = ctx.room.on(({ body }) => {
    const state = parseStateMessage(body);
    if (!state) return;
    states.set(state.id, state);
    applyState(state.id);
  });

  // ---- Feature_Api -----------------------------------------------------------------

  function add(id, object3d, restingPosition) {
    if (!isObjectId(id)) throw new TypeError(`showcase.add: id must be a non-empty string of at most ${MAX_ID_LENGTH} characters or an integer`);
    if (objects.has(id)) throw new TypeError(`showcase.add: the id ${JSON.stringify(id)} is already used`);
    if (!object3d?.position?.set || !object3d.quaternion?.copy || !object3d.scale?.copy) throw new TypeError('showcase.add: object3d must be a three.js object');
    const p = restingPosition;
    if (![p?.x, p?.y, p?.z].every((v) => typeof v === 'number' && Number.isFinite(v))) {
      throw new TypeError('showcase.add: restingPosition must be { x, y, z } with finite numbers');
    }
    if (p.z > 0) throw new RangeError(`showcase.add: restingPosition.z must be 0 or less (inside the screen), got ${p.z}`);
    const entry = {
      id, obj: object3d, rest: { x: p.x, y: p.y, z: p.z }, status: 'rest',
      baseQuaternion: object3d.quaternion.clone(), baseScale: object3d.scale.clone(),
    };
    objects.set(id, entry);
    layer.add(object3d);
    toRest(entry);
    applyState(id); // the retained state of a late phone
    return object3d;
  }

  function remove(id) {
    const entry = objects.get(id);
    if (!entry) return false;
    if (held?.id === id) giveBack();
    pending.delete(id);
    objects.delete(id);
    layer.remove(entry.obj);
    return true;
  }

  const api = Object.freeze({
    add,
    remove,
    ids: () => [...objects.keys()],
    stateOf: (id) => objects.get(id)?.status ?? null,
    holding: () => held?.id ?? null,
    ask,
    drop,
    giveBack,
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      offRoom();
      offDraw();
      offHomography();
      release();
      endHold();
      pending.clear();
      taps.clear();
    },
  };
}
