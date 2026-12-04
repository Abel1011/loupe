// Pointer input on the lens: turns pointer events (touch, pen or mouse) into
// gesture samples, and gesture events into calls to the app's touch handlers.
//
// Input claims: before the gesture reducer sees a new pointer, the active
// claims are asked in order (Feature load order) whether they take it. A
// claimed pointer's events go to that claim only, with the point in CSS
// pixels and in scene coordinates, and the reducer (so the App) never sees
// them. One claim holds a pointer at most.

import { createGestureReducer, toScene } from '../core/gestures.js';

const HANDLER = { tap: 'onTap', dragstart: 'onDrag', dragmove: 'onDrag', dragend: 'onDrag', pinch: 'onPinch', twist: 'onTwist' };
const CLAIM_CALLBACK = { down: 'onDown', move: 'onMove', up: 'onUp', cancel: 'onUp' };

/**
 * attachGestures(target, { sceneW, sceneH, deliver, isActive, onClaimError })
 * `deliver(handlerName, event)` is called for each gesture event.
 * `isActive()` (optional) is asked on every pointer event, so touches count
 * from the moment the lens allows them, without waiting for the next frame.
 * It gates the reducer only; claims get their pointers either way.
 * `onClaimError(error)` (optional) gets errors thrown by claim callbacks;
 * a throwing predicate counts as "not taken".
 * Returns { setHomography(Hcss), setActive(bool), addClaim(claim), detach() }.
 * Hcss maps scene coordinates to CSS pixels of `target`.
 *
 * addClaim({ predicate, onDown, onMove, onUp, order }) returns release().
 * `predicate(point)` is asked on each new pointer; when it returns truthy the
 * claim takes that pointer until it lifts. Every callback gets
 * `{ id, phase, t, pointers, css: { x, y }, scene: { x, y, outside } }`,
 * where `pointers` is the number of pointers down on the target.
 * `onUp` is called for both 'up' and 'cancel' (see `phase`). Claims are tried
 * by `order` (default 0), then in the order they were added. After
 * release(), the claim gets no more events; pointers it held stay away from
 * the reducer until they lift, and new pointers go to the reducer again.
 */
export function attachGestures(target, { sceneW, sceneH, deliver, isActive = null, onClaimError = null }) {
  const reducer = createGestureReducer([1, 0, 0, 0, 1, 0, 0, 0, 1], sceneW, sceneH);
  reducer.setActive(false);
  let homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  let claims = []; // { claim, order, seq }
  let seq = 0;
  const down = new Set(); // pointer ids down on the target
  const owner = new Map(); // pointer id -> claim entry, or null once released

  const reportError = (error) => {
    if (onClaimError) onClaimError(error);
    else console.error(error);
  };
  const call = (fn, point) => {
    if (typeof fn !== 'function') return undefined;
    try {
      return fn(point);
    } catch (error) {
      reportError(error);
      return undefined;
    }
  };

  /** Routes one sample to a claim; returns true when the reducer must not see it. */
  function routeToClaim(id, phase, x, y, t) {
    if (phase === 'down' && !owner.has(id)) {
      const point = makePoint(id, phase, x, y, t);
      for (const entry of claims) {
        if (call(entry.claim.predicate, point)) {
          owner.set(id, entry);
          call(entry.claim.onDown, point);
          return true;
        }
      }
      return false;
    }
    if (!owner.has(id)) return false;
    const entry = owner.get(id);
    if (entry && claims.includes(entry)) call(entry.claim[CLAIM_CALLBACK[phase]], makePoint(id, phase, x, y, t));
    if (phase === 'up' || phase === 'cancel') owner.delete(id);
    return true;
  }

  function makePoint(id, phase, x, y, t) {
    return { id, phase, t, pointers: down.size, css: { x, y }, scene: toScene(homography, { x, y }, sceneW, sceneH) };
  }

  const sample = (phase) => (e) => {
    if (isActive) {
      const on = Boolean(isActive());
      if (on !== reducer.active) reducer.setActive(on);
    }
    const rect = target.getBoundingClientRect();
    if (phase === 'down' && target.setPointerCapture) {
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // synthetic events have no capture
      }
    }
    const id = e.pointerId;
    // In CSS px of the element: a page that shows the lens scaled down (the Simulator) shows it smaller than its layout size.
    const kx = target.clientWidth > 0 && rect.width > 0 ? target.clientWidth / rect.width : 1;
    const ky = target.clientHeight > 0 && rect.height > 0 ? target.clientHeight / rect.height : 1;
    const x = (e.clientX - rect.left) * kx;
    const y = (e.clientY - rect.top) * ky;
    if (phase === 'down') down.add(id);
    const claimed = routeToClaim(id, phase, x, y, e.timeStamp);
    if (phase === 'up' || phase === 'cancel') down.delete(id);
    if (!claimed) {
      reducer.push({ id, phase, x, y, t: e.timeStamp });
      for (const event of reducer.events()) deliver(HANDLER[event.type], event);
    }
    e.preventDefault?.();
  };
  const handlers = {
    pointerdown: sample('down'),
    pointermove: sample('move'),
    pointerup: sample('up'),
    pointercancel: sample('cancel'),
  };
  for (const [name, fn] of Object.entries(handlers)) target.addEventListener(name, fn);
  return {
    setHomography: (H) => {
      homography = H;
      reducer.setHomography(H);
    },
    setActive: (on) => {
      if (on !== reducer.active) reducer.setActive(on);
    },
    addClaim(claim) {
      if (!claim || typeof claim.predicate !== 'function') throw new TypeError('An input claim needs a predicate function');
      const entry = { claim, order: Number.isFinite(claim.order) ? claim.order : 0, seq: seq++ };
      claims = [...claims, entry].sort((a, b) => a.order - b.order || a.seq - b.seq);
      return function release() {
        claims = claims.filter((other) => other !== entry);
        for (const [id, held] of owner) if (held === entry) owner.set(id, null);
      };
    },
    detach() {
      for (const [name, fn] of Object.entries(handlers)) target.removeEventListener(name, fn);
      claims = [];
      owner.clear();
      down.clear();
    },
  };
}
