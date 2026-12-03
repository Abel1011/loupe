// Gesture reducer: turns touch samples on the lens into tap, drag, pinch and
// twist events in scene coordinates ("touch what you see").
//
// Pure and Node-runnable. The browser side only feeds it samples:
//   { id, phase: 'down' | 'move' | 'up' | 'cancel', x, y, t }
// with x, y in CSS pixels of the lens canvas and t in milliseconds.
// H maps scene coordinates to the same CSS pixels.

import { unmapPoint } from './geometry/homography.js';

export const TAP_MAX_MS = 300;
export const TAP_MAX_PX = 10;

/** Maps a CSS point to scene coordinates and flags points outside the scene. */
export function toScene(H, cssPoint, sceneW, sceneH) {
  const p = unmapPoint(H, cssPoint);
  const outside = !(p.x >= 0 && p.y >= 0 && p.x <= sceneW && p.y <= sceneH);
  return { x: p.x, y: p.y, outside };
}

function angleDelta(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return d;
}

export function createGestureReducer(H, sceneW, sceneH) {
  let homography = H;
  let active = true;
  const touches = new Map(); // id -> { x, y, startX, startY, startT, moved }
  let mode = 'idle'; // idle | one | drag | two | done
  let two = null; // { a, b, startDist, startAngle, lastAngle, rotation, lastScale, lastRotation }
  let queue = [];

  const scene = (x, y) => toScene(homography, { x, y }, sceneW, sceneH);
  const emit = (type, fields) => queue.push({ type, ...fields });

  function pointEvent(type, x, y) {
    const s = scene(x, y);
    emit(type, { x: s.x, y: s.y, outside: s.outside });
  }

  function reset() {
    touches.clear();
    mode = 'idle';
    two = null;
  }

  function startTwo() {
    const [a, b] = [...touches.keys()];
    const ta = touches.get(a);
    const tb = touches.get(b);
    const angle = Math.atan2(tb.y - ta.y, tb.x - ta.x);
    two = {
      a, b,
      startDist: Math.hypot(tb.x - ta.x, tb.y - ta.y),
      lastAngle: angle,
      rotation: 0,
      lastScale: 1,
      lastRotation: 0,
    };
    mode = 'two';
  }

  function twoMoved() {
    const ta = touches.get(two.a);
    const tb = touches.get(two.b);
    const dist = Math.hypot(tb.x - ta.x, tb.y - ta.y);
    const angle = Math.atan2(tb.y - ta.y, tb.x - ta.x);
    two.rotation += angleDelta(two.lastAngle, angle);
    two.lastAngle = angle;
    const c = scene((ta.x + tb.x) / 2, (ta.y + tb.y) / 2);
    const scale = two.startDist > 0 ? dist / two.startDist : 1;
    if (Math.abs(scale - two.lastScale) > 1e-9) {
      two.lastScale = scale;
      emit('pinch', { scale, cx: c.x, cy: c.y, outside: c.outside });
    }
    if (Math.abs(two.rotation - two.lastRotation) > 1e-9) {
      two.lastRotation = two.rotation;
      emit('twist', { rotation: two.rotation, cx: c.x, cy: c.y, outside: c.outside });
    }
  }

  function push(sample) {
    if (!active) return;
    const { id, phase, x, y, t } = sample;
    if (phase === 'down') {
      if (touches.has(id)) return;
      if (mode === 'done') return; // wait until every finger lifts
      touches.set(id, { x, y, startX: x, startY: y, startT: t, moved: 0 });
      if (touches.size === 1) {
        mode = 'one';
      } else if (touches.size === 2) {
        if (mode === 'drag') {
          const first = [...touches.values()][0];
          pointEvent('dragend', first.x, first.y);
        }
        startTwo();
      } else {
        // A third finger ends the gesture.
        mode = 'done';
        two = null;
      }
      return;
    }
    const touch = touches.get(id);
    if (!touch) return;
    if (phase === 'move') {
      touch.x = x;
      touch.y = y;
      touch.moved = Math.max(touch.moved, Math.hypot(x - touch.startX, y - touch.startY));
      if (mode === 'one' && touch.moved >= TAP_MAX_PX) {
        mode = 'drag';
        pointEvent('dragstart', touch.startX, touch.startY);
        pointEvent('dragmove', x, y);
      } else if (mode === 'drag') {
        pointEvent('dragmove', x, y);
      } else if (mode === 'two' && (id === two.a || id === two.b)) {
        twoMoved();
      }
      return;
    }
    if (phase === 'up' || phase === 'cancel') {
      touch.x = x ?? touch.x;
      touch.y = y ?? touch.y;
      if (phase === 'up') {
        if (mode === 'drag') {
          pointEvent('dragend', touch.x, touch.y);
        } else if (mode === 'one') {
          const moved = Math.max(touch.moved, Math.hypot(touch.x - touch.startX, touch.y - touch.startY));
          if (t - touch.startT <= TAP_MAX_MS && moved < TAP_MAX_PX) pointEvent('tap', touch.startX, touch.startY);
        }
      } else if (mode === 'drag') {
        pointEvent('dragend', touch.x, touch.y);
      }
      touches.delete(id);
      if (touches.size === 0) {
        mode = 'idle';
        two = null;
      } else if (mode === 'two' || mode === 'one' || mode === 'drag') {
        // The remaining finger does nothing until every finger lifts.
        mode = 'done';
        two = null;
      }
    }
  }

  return {
    push,
    /** Returns the events produced since the last call, and clears them. */
    events() {
      const out = queue;
      queue = [];
      return out;
    },
    setHomography(next) {
      homography = next;
    },
    /** While inactive, samples are ignored and any open gesture is dropped. */
    setActive(on) {
      const next = Boolean(on);
      if (!next) {
        reset();
        queue = [];
      }
      active = next;
    },
    get active() {
      return active;
    },
  };
}
