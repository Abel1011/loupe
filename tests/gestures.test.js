// Gestures: what an app receives when a player touches what they see on the lens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGestureReducer, toScene, unmapPoint, solveHomography, TAP_MAX_MS, TAP_MAX_PX } from '../lib/index.js';
import { forAll, homography, float, int, point } from './rng.js';

const W = 1920;
const H = 1080;

// A random view of the scene on a 400x800 CSS pixel lens canvas.
function view(rng) {
  return homography(rng, { sceneW: W, sceneH: H, width: 400, height: 800, solve: solveHomography, fill: [0.7, 1.0], tilt: 0.12, roll: 0.6 }).H;
}

const close = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

test('Feature: loupe-core, Property 20: Gesture classification by thresholds', async () => {
  await forAll(6001, (rng) => {
    const Hm = view(rng);
    const start = point(rng, 50, 350, 100, 700);
    const isTap = rng() < 0.5;
    const steps = int(rng, 1, 6);
    const dist = isTap ? float(rng, 0, TAP_MAX_PX - 0.5) : float(rng, TAP_MAX_PX, 120);
    const angle = float(rng, 0, 2 * Math.PI);
    const duration = isTap ? float(rng, 0, TAP_MAX_MS) : float(rng, 0, 2000);
    return { Hm, start, isTap, steps, dist, angle, duration };
  }, 300, ({ Hm, start, isTap, steps, dist, angle, duration }) => {
    const r = createGestureReducer(Hm, W, H);
    r.push({ id: 1, phase: 'down', x: start.x, y: start.y, t: 0 });
    let last = start;
    for (let i = 1; i <= steps; i++) {
      last = { x: start.x + (dist * i * Math.cos(angle)) / steps, y: start.y + (dist * i * Math.sin(angle)) / steps };
      r.push({ id: 1, phase: 'move', x: last.x, y: last.y, t: (duration * i) / (steps + 1) });
    }
    r.push({ id: 1, phase: 'up', x: last.x, y: last.y, t: duration });
    const events = r.events();
    if (isTap) {
      assert.equal(events.length, 1);
      assert.equal(events[0].type, 'tap');
      const want = unmapPoint(Hm, start);
      assert.ok(close(events[0].x, want.x) && close(events[0].y, want.y));
    } else {
      const types = events.map((e) => e.type);
      assert.equal(types[0], 'dragstart');
      assert.equal(types.at(-1), 'dragend');
      assert.ok(types.slice(1, -1).every((t) => t === 'dragmove'));
      const end = unmapPoint(Hm, last);
      assert.ok(close(events.at(-1).x, end.x) && close(events.at(-1).y, end.y));
    }
  });
});

test('a touch held longer than the tap time is not a tap', () => {
  const Hm = [0.2, 0, 0, 0, 0.2, 0, 0, 0, 1];
  const r = createGestureReducer(Hm, W, H);
  r.push({ id: 1, phase: 'down', x: 100, y: 100, t: 0 });
  r.push({ id: 1, phase: 'up', x: 101, y: 100, t: TAP_MAX_MS + 1 });
  assert.deepEqual(r.events(), []);
});

test('Feature: loupe-core, Property 21: Pinch scale and twist rotation are metamorphic', async () => {
  await forAll(6002, (rng) => {
    const Hm = view(rng);
    const c = point(rng, 120, 280, 250, 550);
    const d0 = float(rng, 30, 120);
    const a0 = float(rng, -Math.PI, Math.PI);
    const scale = float(rng, 0.4, 2.5);
    const turn = float(rng, -2.5, 2.5);
    return { Hm, c, d0, a0, scale, turn, steps: int(rng, 2, 8) };
  }, 300, ({ Hm, c, d0, a0, scale, turn, steps }) => {
    const r = createGestureReducer(Hm, W, H);
    const at = (d, a) => [
      { x: c.x - (d / 2) * Math.cos(a), y: c.y - (d / 2) * Math.sin(a) },
      { x: c.x + (d / 2) * Math.cos(a), y: c.y + (d / 2) * Math.sin(a) },
    ];
    let [p, q] = at(d0, a0);
    r.push({ id: 1, phase: 'down', ...p, t: 0 });
    r.push({ id: 2, phase: 'down', ...q, t: 5 });
    for (let i = 1; i <= steps; i++) {
      const d = d0 * (1 + ((scale - 1) * i) / steps);
      const a = a0 + (turn * i) / steps;
      [p, q] = at(d, a);
      r.push({ id: 1, phase: 'move', ...p, t: 10 * i });
      r.push({ id: 2, phase: 'move', ...q, t: 10 * i + 1 });
    }
    const events = r.events();
    const pinch = events.filter((e) => e.type === 'pinch').at(-1);
    const twist = events.filter((e) => e.type === 'twist').at(-1);
    assert.ok(pinch && close(pinch.scale, scale, 1e-6), `scale ${pinch?.scale} vs ${scale}`);
    assert.ok(twist && close(twist.rotation, turn, 1e-6), `rotation ${twist?.rotation} vs ${turn}`);
    const centre = unmapPoint(Hm, c);
    assert.ok(close(pinch.cx, centre.x, 1e-6) && close(pinch.cy, centre.y, 1e-6));
    assert.ok(events.every((e) => e.type === 'pinch' || e.type === 'twist'));
  });
});

test('Feature: loupe-core, Property 22: Out-of-scene flag matches the scene rectangle', async () => {
  await forAll(6003, (rng) => ({ Hm: view(rng), p: point(rng, -100, 500, -100, 900) }), 300, ({ Hm, p }) => {
    const s = toScene(Hm, p, W, H);
    const inside = s.x >= 0 && s.y >= 0 && s.x <= W && s.y <= H;
    assert.equal(s.outside, !inside);
    const r = createGestureReducer(Hm, W, H);
    r.push({ id: 7, phase: 'down', x: p.x, y: p.y, t: 0 });
    r.push({ id: 7, phase: 'up', x: p.x, y: p.y, t: 50 });
    const [tap] = r.events();
    assert.equal(tap.type, 'tap');
    assert.equal(tap.outside, !inside);
    assert.ok(Number.isFinite(tap.x) && Number.isFinite(tap.y));
  });
});

test('an inactive reducer drops open gestures and produces nothing', () => {
  const Hm = [0.2, 0, 0, 0, 0.2, 0, 0, 0, 1];
  const r = createGestureReducer(Hm, W, H);
  r.push({ id: 1, phase: 'down', x: 10, y: 10, t: 0 });
  r.push({ id: 1, phase: 'move', x: 60, y: 10, t: 10 });
  r.setActive(false);
  r.push({ id: 1, phase: 'move', x: 90, y: 10, t: 20 });
  r.push({ id: 1, phase: 'up', x: 90, y: 10, t: 30 });
  r.push({ id: 2, phase: 'down', x: 10, y: 10, t: 40 });
  r.push({ id: 2, phase: 'up', x: 10, y: 10, t: 50 });
  assert.deepEqual(r.events(), []);
  r.setActive(true);
  r.push({ id: 3, phase: 'down', x: 10, y: 10, t: 60 });
  r.push({ id: 3, phase: 'up', x: 10, y: 10, t: 70 });
  assert.equal(r.events()[0].type, 'tap');
});
