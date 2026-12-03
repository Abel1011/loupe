// Input claims on the lens: a Feature takes touches before the gesture
// recognizer, gets each point in CSS pixels and scene coordinates, and the App
// never sees the claimed touches.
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

// Scene to CSS: scale by 0.5, so CSS (100, 50) is scene (200, 100).
const HALF = [0.5, 0, 0, 0, 0.5, 0, 0, 0, 1];

function setup() {
  const target = fakeTarget();
  const app = [];
  const gestures = attachGestures(target, { sceneW: 1920, sceneH: 1080, deliver: (handler) => app.push(handler), isActive: () => true });
  gestures.setHomography(HALF);
  return { target, app, gestures };
}

function recorder(predicate = () => true) {
  const seen = [];
  const claim = {
    predicate,
    onDown: (p) => seen.push(['down', p]),
    onMove: (p) => seen.push(['move', p]),
    onUp: (p) => seen.push(['up', p]),
  };
  return { claim, seen };
}

test('a claimed touch reaches the claim in CSS and scene coordinates and never the App', () => {
  const { target, app, gestures } = setup();
  const { claim, seen } = recorder();
  gestures.addClaim(claim);
  target.fire('pointerdown', 100, 50, 0);
  target.fire('pointermove', 140, 50, 20);
  target.fire('pointerup', 140, 50, 40);
  assert.deepEqual(app, [], 'the App sees nothing');
  assert.deepEqual(seen.map(([kind]) => kind), ['down', 'move', 'up']);
  const [, first] = seen[0];
  assert.deepEqual(first.css, { x: 100, y: 50 });
  assert.equal(first.scene.x, 200);
  assert.equal(first.scene.y, 100);
  assert.equal(first.scene.outside, false);
  assert.equal(first.pointers, 1);
});

test('touches the predicate refuses still reach the App', () => {
  const { target, app, gestures } = setup();
  const { claim, seen } = recorder((p) => p.css.x < 50);
  gestures.addClaim(claim);
  target.fire('pointerdown', 100, 50, 0);
  target.fire('pointerup', 100, 50, 40);
  assert.deepEqual(app, ['onTap']);
  assert.deepEqual(seen, []);
});

test('claims are tried in order and one claim holds a pointer', () => {
  const { target, app, gestures } = setup();
  const late = recorder();
  const early = recorder();
  gestures.addClaim({ ...late.claim, order: 1 });
  gestures.addClaim({ ...early.claim, order: 0 });
  target.fire('pointerdown', 10, 10, 0);
  target.fire('pointerup', 10, 10, 40);
  assert.equal(early.seen.length, 2);
  assert.equal(late.seen.length, 0);
  assert.deepEqual(app, []);
});

test('releasing a claim returns new pointers to the App', () => {
  const { target, app, gestures } = setup();
  const { claim, seen } = recorder();
  const release = gestures.addClaim(claim);
  target.fire('pointerdown', 10, 10, 0, 1);
  release();
  target.fire('pointerup', 10, 10, 40, 1);
  assert.deepEqual(seen.map(([kind]) => kind), ['down'], 'no events after release');
  assert.deepEqual(app, [], 'the held pointer does not leak to the App');
  target.fire('pointerdown', 20, 20, 100, 2);
  target.fire('pointerup', 20, 20, 140, 2);
  assert.deepEqual(app, ['onTap']);
});

test('a throwing claim is reported and the touch still reaches the App', () => {
  const target = fakeTarget();
  const app = [];
  const errors = [];
  const gestures = attachGestures(target, {
    sceneW: 1920, sceneH: 1080, deliver: (handler) => app.push(handler), isActive: () => true, onClaimError: (e) => errors.push(e),
  });
  gestures.addClaim({ predicate: () => { throw new Error('broken'); } });
  target.fire('pointerdown', 10, 10, 0);
  target.fire('pointerup', 10, 10, 40);
  assert.equal(errors.length, 1);
  assert.deepEqual(app, ['onTap']);
});
