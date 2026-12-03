// Touch input on the lens: a touch counts from the moment the lens allows
// touches (for example right after the screen comes back), not one frame later.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attachGestures } from '../lib/index.js';

function fakeTarget() {
  const listeners = new Map();
  return {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name) => listeners.delete(name),
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    fire(name, x, y, t, id = 1) {
      listeners.get(name)({ pointerId: id, clientX: x, clientY: y, timeStamp: t, preventDefault() {} });
    },
  };
}

test('a tap right after touches are allowed is delivered without waiting for a frame', () => {
  const target = fakeTarget();
  const delivered = [];
  let allowed = false;
  attachGestures(target, { sceneW: 1920, sceneH: 1080, deliver: (handler, e) => delivered.push({ handler, e }), isActive: () => allowed });
  target.fire('pointerdown', 50, 50, 0);
  target.fire('pointerup', 50, 50, 40);
  assert.deepEqual(delivered, [], 'nothing while touches are not allowed');
  // The screen comes back; the lens has not drawn a frame yet.
  allowed = true;
  target.fire('pointerdown', 60, 60, 100);
  target.fire('pointerup', 60, 60, 140);
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].handler, 'onTap');
  assert.equal(delivered[0].e.x, 60);
});

test('a touch in progress is dropped when touches stop being allowed', () => {
  const target = fakeTarget();
  const delivered = [];
  let allowed = true;
  attachGestures(target, { sceneW: 1920, sceneH: 1080, deliver: (handler) => delivered.push(handler), isActive: () => allowed });
  target.fire('pointerdown', 50, 50, 0);
  target.fire('pointermove', 90, 50, 20);
  allowed = false;
  target.fire('pointermove', 120, 50, 40);
  target.fire('pointerup', 120, 50, 60);
  assert.deepEqual(delivered, ['onDrag', 'onDrag'], 'dragstart and one dragmove, then nothing');
});
