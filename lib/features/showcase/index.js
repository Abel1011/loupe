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
// front of the phone along the touched ray, and stays there in the phone's
// camera frame as the phone moves. While it is held, a drag that starts on it
// moves it with the finger (it glides after the finger rather than jumping
// with each touch event), a drag that starts elsewhere turns it, and two
// fingers pinch it to scale it and twist it to turn it. The holder reports its
// transform (at most 10 times a second). When the holder drops it, or leaves
// the room, the object stays where it was as a Dropped_Object, the same place
// on every phone. Putting it back returns it to its resting place inside the
// screen.
//
// Options (each true by default; false turns that control off):
//   drag    a drag that starts on an object pulls it out, and a drag that starts
//           on the Held_Object moves it with the finger (a tap still pulls out)
//   turn    a one-finger drag that starts away from the Held_Object turns it
//           about the vertical axis of the view
//   pinch   two fingers pinch the Held_Object to scale it (0.25 to 4 times) and
//           twist to turn it about the view axis
//   tilt    the Held_Object turns with the phone, like a thing in the hand: it is
//           fixed in the camera frame, so it tilts as the phone rolls, taken
//           from the Phone_Pose with no motion sensor needed; false keeps its
//           orientation in the room while it follows the phone
//   dropButton    the Drop button shown while holding (false leaves it out)
//   returnButton  the Return button shown while holding (false leaves it out; the
//                 App then calls giveBack() from its own control)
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
  scaleHold, twistHold, turnHold, orientHold, heldTransform, followOffset, blendTransform, flightProgress, checkOptions,
  FLIGHT_MS, RETURN_MS,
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
  const opts = checkOptions(options ?? {});
  return ctx.page === 'screen' ? startScreen(ctx) : startLens(ctx, opts);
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

function startLens(ctx, opts) {
  const layer = ctx.features?.layer3d;
  if (!layer || !layer.THREE) throw new Error('showcase needs the layer3d Feature, which is not available');
  const seat = newSeat();
  let stopped = false;

  const objects = new Map(); // id -> { id, obj, rest, baseQuaternion, baseScale, status, radius }
  const states = new Map(); // id -> latest parsed state message, also for objects not added yet
  const pending = new Map(); // id -> Hold computed when this phone asked
  // hold: the Hold shown; aim: the camera-frame place the finger asks for, which
  // hold.offset eases toward; facing: the Scene_Space rotation kept without `tilt`.
  let held = null; // { id, hold, aim, facing, from, startedAt, frameAt, elapsed, shown, reportedAt, reported }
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

  // Objects flying back to their resting place after Return: id -> { from, startedAt }.
  const returning = new Map();
  const restTransform = (entry) => ({ position: { ...entry.rest }, quaternion: entry.baseQuaternion.toArray(), scale: 1 });

  /** Moves each returning object one frame along its way back; at the end it is at rest. */
  function flyBack(time) {
    for (const [id, trip] of returning) {
      const entry = objects.get(id);
      if (!entry) {
        returning.delete(id);
        continue;
      }
      trip.startedAt ??= time;
      // The same easing as the pick-up flight, stretched to RETURN_MS.
      const k = flightProgress(((time - trip.startedAt) * FLIGHT_MS) / RETURN_MS);
      if (k >= 1) {
        returning.delete(id);
        toRest(entry);
        continue;
      }
      const shown = blendTransform(trip.from, restTransform(entry), k);
      if (shown) place(entry, shown);
      else {
        returning.delete(id);
        toRest(entry);
      }
    }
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
    const hold = pose && !opts.tilt ? orientHold(pose, held.hold, held.facing) : held.hold;
    const shown = pose ? flightTransform(pose, hold, held.from, held.elapsed) : null;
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
    flyBack(time);
    if (!held) return;
    // The flight starts at the first frame after the hold was granted.
    held.startedAt ??= time;
    held.elapsed = time - held.startedAt;
    glide(time);
    follow();
    report(time);
  });

  // The lens computes the Homography after the drawing hooks of a frame, and
  // layer3d updates its pose first: following again keeps the object on the
  // pose that is drawn.
  const offHomography = ctx.onHomography(() => follow());

  /** Eases the Held_Object one frame on toward the place the finger asks for. */
  function glide(time) {
    const dt = held.frameAt === null ? 0 : time - held.frameAt;
    held.frameAt = time;
    const offset = followOffset(held.hold.offset, held.aim, dt);
    if (offset) held.hold = { ...held.hold, offset };
  }

  /**
   * Turns the Held_Object by `change(hold)`. Without `tilt` the turn is kept as
   * its orientation in the room, so it is worked out on the pose of now.
   */
  function turnHeld(change) {
    const pose = currentPose();
    if (opts.tilt) held.hold = change(held.hold);
    else if (pose) held.facing = heldTransform(pose, change(orientHold(pose, held.hold, held.facing)))?.quaternion ?? held.facing;
  }

  // ---- holding -------------------------------------------------------------------

  function startHold(id, hold) {
    // A finger that is still dragging the object it asked for goes on dragging it.
    const dragging = opts.drag ? [...taps].find(([, tap]) => tap.moved && tap.id === id) : null;
    const entry = objects.get(id);
    const from = transformOf(entry);
    held = {
      id, hold, aim: hold.offset, facing: from.quaternion, from,
      startedAt: null, frameAt: null, elapsed: 0, shown: null, reportedAt: null, reported: null,
    };
    entry.status = 'held';
    removeButtons = [
      ...(opts.dropButton ? [ctx.buttonSlot({ label: DROP_LABEL, onPress: ctx.guard(drop) })] : []),
      ...(opts.returnButton ? [ctx.buttonSlot({ label: RETURN_LABEL, onPress: ctx.guard(giveBack) })] : []),
    ];
    if (dragging) {
      const [pointerId, tap] = dragging;
      const last = tap.last ?? { x: tap.x, y: tap.y };
      pointers.set(pointerId, last);
      grips.set(pointerId, 'move');
      baseline();
      // The finger moved while the screen was deciding: the object glides after it as it flies out.
      const pose = currentPose();
      if (pose) held.aim = dragHold(pose, held.hold, { x: last.x - tap.x, y: last.y - tap.y }, layer.project).offset;
    }
    follow();
  }

  function endHold() {
    for (const remove of removeButtons) remove();
    removeButtons = [];
    held = null;
    gesture = null;
    pointers.clear();
    grips.clear();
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
    const { id } = held;
    const entry = objects.get(id);
    follow();
    ctx.room.sendToHost(returnMessage(id));
    // It flies back from where the phone showed it, so the player sees it go into the screen.
    returning.set(id, { from: held.shown ?? transformOf(entry), startedAt: null });
    entry.status = 'rest';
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

  /** How far (CSS px) the point is from where the object shows when a touch there lands on it, else null. */
  function hitDistance(entry, css, pose) {
    // The camera's right direction in Scene_Space (the pose frame mirrors z).
    const M = pose.matrix;
    const right = [M[0], M[1], -M[2]];
    const p = entry.obj.position;
    const c = layer.project({ x: p.x, y: p.y, z: p.z });
    if (!c) return null;
    const r = radiusOf(entry);
    const edge = layer.project({ x: p.x + right[0] * r, y: p.y + right[1] * r, z: p.z + right[2] * r });
    const reach = Math.max(MIN_HIT_PX, edge ? Math.hypot(edge.x - c.x, edge.y - c.y) : 0);
    const d = Math.hypot(css.x - c.x, css.y - c.y);
    return d <= reach ? d : null;
  }

  /** The id of the free object under the CSS point, or null. */
  function pick(css) {
    const pose = currentPose();
    if (!pose) return null;
    let best = null;
    for (const entry of objects.values()) {
      if (entry.status !== 'rest' && entry.status !== 'dropped') continue;
      const d = hitDistance(entry, css, pose);
      if (d !== null && (!best || d < best.d)) best = { id: entry.id, d };
    }
    return best?.id ?? null;
  }

  /** True when the CSS point lands on the Held_Object as this phone shows it. */
  function onHeld(css) {
    const pose = currentPose();
    return Boolean(held && pose && hitDistance(objects.get(held.id), css, pose) !== null);
  }

  /** Asks for the object; `css` is the tapped point (the object's own place when left out). */
  function ask(id, css) {
    const entry = objects.get(id);
    const pose = currentPose();
    if (stopped || !entry || held || !pose) return false;
    if (entry.status !== 'rest' && entry.status !== 'dropped') return false;
    returning.delete(id); // caught on its way back: it is picked up from where it is now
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
  // What a finger alone does to the Held_Object, decided where it went down:
  // 'move' on the object, 'turn' away from it, null after it took part in a pinch.
  const grips = new Map(); // pointer id -> 'move' | 'turn' | null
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

  const gripAt = (css) => (onHeld(css) ? (opts.drag ? 'move' : null) : opts.turn ? 'turn' : null);

  function addFinger(point) {
    pointers.set(point.id, { x: point.css.x, y: point.css.y });
    grips.set(point.id, pointers.size === 1 ? gripAt(point.css) : null);
    // A finger that took part in a pinch neither moves nor turns the object when the other one lifts.
    if (pointers.size >= 2) for (const id of grips.keys()) grips.set(id, null);
    baseline();
  }

  function moveHeld(point) {
    if (!pointers.has(point.id)) addFinger(point);
    pointers.set(point.id, { x: point.css.x, y: point.css.y });
    const pts = [...pointers.values()];
    if (!gesture || gesture.fingers !== Math.min(2, pts.length)) baseline();
    if (gesture?.fingers === 2) {
      const [a, b] = pts;
      const distance = Math.hypot(b.x - a.x, b.y - a.y);
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      if (opts.pinch) {
        held.hold = scaleHold(held.hold, pinchScale(gesture.scale, gesture.distance, distance));
        turnHeld((hold) => twistHold(hold, wrapAngle(angle - gesture.angle)));
      }
      gesture.angle = angle;
    } else if (gesture?.fingers === 1) {
      const delta = { x: pts[0].x - gesture.x, y: pts[0].y - gesture.y };
      const grip = grips.get(pointers.keys().next().value);
      const pose = currentPose();
      // The finger moves the place the object glides to, so it never jumps with a touch event.
      if (grip === 'move' && pose) held.aim = dragHold(pose, { ...held.hold, offset: held.aim }, delta, layer.project).offset;
      else if (grip === 'turn') turnHeld((hold) => turnHold(hold, delta.x));
      gesture.x = pts[0].x;
      gesture.y = pts[0].y;
    }
    follow();
  }

  const release = ctx.inputClaim.grab({
    predicate: (point) => {
      if (held) return opts.drag || opts.turn || opts.pinch;
      if (point.pointers !== 1) return false;
      const id = pick(point.css);
      if (id === null) return false;
      taps.set(point.id, { id, x: point.css.x, y: point.css.y, moved: false });
      return true;
    },
    onDown: (point) => {
      if (held) addFinger(point);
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
      // When it cannot be asked yet (no pose for a moment), the next move asks again.
      // Without `drag` it is only no longer a tap.
      if (!tap.moved && Math.hypot(point.css.x - tap.x, point.css.y - tap.y) > TAP_SLOP_PX) {
        tap.moved = !opts.drag || ask(tap.id, { x: tap.x, y: tap.y }) !== false;
      }
    },
    onUp: (point) => {
      if (held) {
        pointers.delete(point.id);
        grips.delete(point.id);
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
      returning.delete(id);
      entry.obj.visible = false;
      entry.status = 'taken';
      return;
    }
    pending.delete(id);
    if (held?.id === id) endHold();
    if (state.state === 'dropped') {
      returning.delete(id);
      place(entry, state.transform);
      entry.status = 'dropped';
    } else if (!returning.has(id)) toRest(entry); // a returning object finishes its flight first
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
    returning.delete(id);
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
      returning.clear();
    },
  };
}
