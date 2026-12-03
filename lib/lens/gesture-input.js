// Pointer input on the lens: turns pointer events (touch, pen or mouse) into
// gesture samples, and gesture events into calls to the app's touch handlers.

import { createGestureReducer } from '../core/gestures.js';

const HANDLER = { tap: 'onTap', dragstart: 'onDrag', dragmove: 'onDrag', dragend: 'onDrag', pinch: 'onPinch', twist: 'onTwist' };

/**
 * attachGestures(target, { sceneW, sceneH, deliver })
 * `deliver(handlerName, event)` is called for each gesture event.
 * Returns { setHomography(Hcss), setActive(bool), detach() }.
 * Hcss maps scene coordinates to CSS pixels of `target`.
 */
export function attachGestures(target, { sceneW, sceneH, deliver }) {
  const reducer = createGestureReducer([1, 0, 0, 0, 1, 0, 0, 0, 1], sceneW, sceneH);
  reducer.setActive(false);
  const sample = (phase) => (e) => {
    const rect = target.getBoundingClientRect();
    if (phase === 'down' && target.setPointerCapture) {
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // synthetic events have no capture
      }
    }
    reducer.push({ id: e.pointerId, phase, x: e.clientX - rect.left, y: e.clientY - rect.top, t: e.timeStamp });
    for (const event of reducer.events()) deliver(HANDLER[event.type], event);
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
    setHomography: (H) => reducer.setHomography(H),
    setActive: (on) => {
      if (on !== reducer.active) reducer.setActive(on);
    },
    detach() {
      for (const [name, fn] of Object.entries(handlers)) target.removeEventListener(name, fn);
    },
  };
}
