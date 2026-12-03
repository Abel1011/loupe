// Property 28: Showcase hold arbitration grants the first asker and transforms stay bounded.
// **Validates: Requirements 18.2, 18.4, 18.9, 18.11**
//
// The pure logic of `showcase`, reached through loadFeatureLogic the way the
// pages reach it. A random stream of asks, reports, drops, returns and
// leaves from several Phones is fed to the Host's book, and the expected
// holder of each object is worked out from the stream itself: the first
// Phone to ask for an object no Phone holds, unless that Phone already holds
// another. Random pinches are applied to a Hold and its scale never leaves
// 0.25..4. The unit tests after the properties show the transforms: a
// Held_Object stays at its pick-up distance in front of the camera, a twist
// turns it about the view axis and a drag about the vertical axis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, int, float, pick, bool } from '../rng.js';

const showcase = await loadFeatureLogic('showcase');
const layer3d = await loadFeatureLogic('layer3d');

const IDS = ['cube', 'ball', 3];
const PHONES = ['p1', 'p2', 'p3', 'p4'];
const seatOf = (phoneId) => `seat-${phoneId}`;

function randomTransform(rng) {
  return {
    position: { x: float(rng, -500, 2500), y: float(rng, -500, 1500), z: float(rng, -800, 2000) },
    quaternion: randomQuaternion(rng),
    scale: float(rng, showcase.MIN_SCALE, showcase.MAX_SCALE),
  };
}

function randomQuaternion(rng) {
  for (;;) {
    const q = [float(rng, -1, 1), float(rng, -1, 1), float(rng, -1, 1), float(rng, -1, 1)];
    const n = Math.hypot(...q);
    if (n > 0.1 && n <= 1) return q.map((v) => v / n);
  }
}

/** A phone in front of the screen looking roughly at it: a Phone_Pose like layer3d's. */
function randomPose(rng) {
  const R = layer3d.matrixFromQuaternion(randomQuaternion(rng));
  const t = [float(rng, -1500, 500), float(rng, -900, 300), float(rng, 800, 4000)];
  return layer3d.makePose(R, t, { width: 1920, height: 1080 });
}

function streamOf(rng) {
  const n = int(rng, 1, 120);
  const ops = [];
  for (let i = 0; i < n; i++) {
    const phoneId = pick(rng, PHONES);
    const id = pick(rng, IDS);
    const r = rng();
    if (r < 0.4) ops.push({ kind: 'ask', phoneId, id });
    else if (r < 0.65) ops.push({ kind: 'report', phoneId, id, transform: randomTransform(rng) });
    else if (r < 0.78) ops.push({ kind: 'drop', phoneId, id, transform: randomTransform(rng) });
    else if (r < 0.88) ops.push({ kind: 'return', phoneId, id });
    else ops.push({ kind: 'leave', phoneId });
  }
  return ops;
}

/** The model: per object { state, phoneId, transform }, worked out from the rules of Req 18.2, 18.6, 18.8, 18.9. */
function createModel() {
  const objects = new Map(IDS.map((id) => [id, { state: 'rest', phoneId: null, transform: null }]));
  const holds = (phoneId) => [...objects.values()].some((o) => o.state === 'held' && o.phoneId === phoneId);
  return {
    objects,
    apply(o) {
      const obj = objects.get(o.id);
      switch (o.kind) {
        case 'ask':
          if (obj.state !== 'held' && !holds(o.phoneId)) Object.assign(obj, { state: 'held', phoneId: o.phoneId });
          return obj.state === 'held' && obj.phoneId === o.phoneId;
        case 'report':
          if (obj.state === 'held' && obj.phoneId === o.phoneId) obj.transform = o.transform;
          return;
        case 'drop':
          if (obj.state === 'held' && obj.phoneId === o.phoneId) Object.assign(obj, { state: 'dropped', phoneId: null, transform: o.transform });
          return;
        case 'return':
          if (obj.state === 'held' && obj.phoneId === o.phoneId) Object.assign(obj, { state: 'rest', phoneId: null, transform: null });
          return;
        case 'leave':
          for (const x of objects.values()) {
            if (x.state !== 'held' || x.phoneId !== o.phoneId) continue;
            if (x.transform) Object.assign(x, { state: 'dropped', phoneId: null });
            else Object.assign(x, { state: 'rest', phoneId: null, transform: null });
          }
      }
    },
  };
}

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
function sameTransform(actual, expected, label) {
  assert.ok(actual, `${label}: a transform`);
  for (const k of ['x', 'y', 'z']) assert.ok(near(actual.position[k], expected.position[k], 1e-6), `${label}: position.${k}`);
  assert.ok(showcase.qAngle(actual.quaternion, expected.quaternion) < 1e-6, `${label}: rotation`);
  assert.ok(near(actual.scale, expected.scale), `${label}: scale`);
}

test('showcase Property 28: the first Phone to ask holds; when the holder leaves, the object drops at its last reported transform', async () => {
  await forAll(2800, streamOf, 300, (ops) => {
    const book = showcase.createShowcaseBook();
    const model = createModel();
    ops.forEach((o, i) => {
      let got;
      if (o.kind === 'ask') got = book.ask(o.phoneId, o.id, seatOf(o.phoneId));
      else if (o.kind === 'report') book.report(o.phoneId, o.id, o.transform);
      else if (o.kind === 'drop') got = book.drop(o.phoneId, o.id, o.transform);
      else if (o.kind === 'return') got = book.giveBack(o.phoneId, o.id);
      else got = book.leave(o.phoneId);
      const before = o.id === undefined ? null : { ...model.objects.get(o.id) };
      const granted = model.apply(o);
      if (o.kind === 'ask') {
        const changed = before.state !== 'held' && granted;
        assert.equal(got !== null, changed, `op ${i}: ask by ${o.phoneId} granted only when nobody holds ${o.id} and the asker holds nothing`);
        if (got) assert.equal(got.seat, seatOf(o.phoneId));
      }
      // After every op the book agrees with the model, object by object.
      for (const id of IDS) {
        const want = model.objects.get(id);
        const e = book.get(id);
        assert.equal(e.state, want.state, `op ${i}: state of ${id}`);
        assert.equal(e.phoneId, want.phoneId, `op ${i}: holder of ${id}`);
        if (want.state === 'dropped') sameTransform(e.transform, want.transform, `op ${i}: ${id} dropped`);
      }
      // Exactly one holder per held object, and at most one held object per Phone.
      for (const phoneId of PHONES) {
        const held = book.list().filter((e) => e.state === 'held' && e.phoneId === phoneId);
        assert.ok(held.length <= 1, `op ${i}: ${phoneId} holds at most one object`);
        assert.equal(book.holding(phoneId), held[0]?.id ?? null);
      }
    });
  });
});

test('showcase Property 28: concurrent asks for a free object grant exactly the first asker, whatever the order', async () => {
  const gen = (rng) => ({
    order: Array.from({ length: int(rng, 2, 12) }, () => pick(rng, PHONES)),
    dropped: bool(rng),
  });
  await forAll(2801, gen, 300, ({ order, dropped }) => {
    const book = showcase.createShowcaseBook();
    if (dropped) {
      // An object dropped earlier is free again.
      book.ask('px', 'cube', 'seat-px');
      book.report('px', 'cube', { position: { x: 1, y: 2, z: 3 }, quaternion: [0, 0, 0, 1], scale: 1 });
      book.leave('px');
      assert.equal(book.get('cube').state, 'dropped');
    }
    const results = order.map((phoneId) => book.ask(phoneId, 'cube', seatOf(phoneId)));
    assert.ok(results[0], 'the first asker is granted');
    assert.equal(book.get('cube').phoneId, order[0]);
    assert.ok(results.slice(1).every((r) => r === null), 'every later ask is refused');
  });
});

test('showcase Property 28: pinches keep the scale between 0.25 and 4 times the original size', async () => {
  const gen = (rng) => ({
    pose: randomPose(rng),
    object: randomTransform(rng),
    pinches: Array.from({ length: int(rng, 1, 30) }, () => ({
      from: float(rng, 1, 600),
      to: pick(rng, [float(rng, 0.01, 2), float(rng, 1, 600), float(rng, 500, 1e5), 0, -5, NaN, Infinity]),
      twist: float(rng, -Math.PI, Math.PI),
    })),
  });
  await forAll(2802, gen, 300, ({ pose, object, pinches }) => {
    let hold = showcase.pickUp(pose, object);
    assert.ok(hold);
    for (const p of pinches) {
      const before = hold.scale;
      hold = showcase.scaleHold(hold, showcase.pinchScale(hold.scale, p.from, p.to));
      hold = showcase.twistHold(hold, p.twist);
      assert.ok(hold.scale >= showcase.MIN_SCALE && hold.scale <= showcase.MAX_SCALE, `scale ${hold.scale}`);
      if (Number.isFinite(p.to) && p.to > 0) {
        const want = Math.min(showcase.MAX_SCALE, Math.max(showcase.MIN_SCALE, before * (p.to / p.from)));
        assert.ok(near(hold.scale, want, 1e-12), `the pinch scales by the finger ratio: ${hold.scale} vs ${want}`);
      } else assert.equal(hold.scale, before, 'a pinch with no finger distance keeps the scale');
      const shown = showcase.heldTransform(pose, hold);
      assert.equal(shown.scale, hold.scale);
      assert.ok(showcase.roundTransform(shown).scale >= showcase.MIN_SCALE && showcase.roundTransform(shown).scale <= showcase.MAX_SCALE);
    }
  });
});

// ---- unit tests: the transforms ------------------------------------------------

const distanceTo = (pose, p) => Math.hypot(p.x - pose.position.x, p.y - pose.position.y, p.z - pose.position.z);

/** Where a Scene_Space point is in camera coordinates for `pose`. */
function inCamera(pose, p) {
  const M = pose.matrix;
  const w = [p.x, p.y, -p.z];
  return [0, 1, 2].map((r) => M[r * 3] * w[0] + M[r * 3 + 1] * w[1] + M[r * 3 + 2] * w[2] + [pose.t.x, pose.t.y, pose.t.z][r]);
}

test('showcase: a Held_Object stays on the camera axis at the pick-up distance, and moves and turns with the phone', async () => {
  await forAll(2803, (rng) => ({ a: randomPose(rng), b: randomPose(rng), object: randomTransform(rng) }), 200, ({ a, b, object }) => {
    const hold = showcase.pickUp(a, object);
    assert.ok(near(hold.distance, distanceTo(a, object.position), 1e-6), 'the pick-up distance');
    for (const pose of [a, b]) {
      const shown = showcase.heldTransform(pose, hold);
      assert.ok(near(distanceTo(pose, shown.position), hold.distance, 1e-6), 'at the pick-up distance from the camera');
      const c = inCamera(pose, shown.position);
      assert.ok(Math.hypot(c[0], c[1]) < 1e-6 && c[2] > 0, 'on the optical axis, in front of the camera');
    }
    // The object keeps the rotation it shows to the camera.
    const atA = showcase.heldTransform(a, hold);
    assert.ok(showcase.qAngle(showcase.pickUp(a, atA).quaternion, hold.quaternion) < 1e-6);
    const toCamera = (pose, t) => showcase.qMul(layer3d.quaternionFromMatrix(pose.matrix), [-t.quaternion[0], -t.quaternion[1], t.quaternion[2], t.quaternion[3]]);
    assert.ok(showcase.qAngle(toCamera(b, showcase.heldTransform(b, hold)), toCamera(a, atA)) < 1e-6, 'same rotation relative to the camera');
  });
});

test('showcase: a twist turns about the view axis and a drag about the vertical axis of the view', () => {
  const pose = layer3d.makePose([1, 0, 0, 0, 1, 0, 0, 0, 1], [-960, -540, 2000]); // straight on, 2000 units away
  const hold = showcase.pickUp(pose, { position: { x: 960, y: 540, z: 0 }, quaternion: [0, 0, 0, 1], scale: 1 });
  assert.ok(near(hold.distance, 2000, 1e-9));
  const before = showcase.heldTransform(pose, hold);

  const twisted = showcase.heldTransform(pose, showcase.twistHold(hold, Math.PI / 6));
  assert.ok(near(showcase.qAngle(twisted.quaternion, before.quaternion), Math.PI / 6, 1e-9), 'turned 30°');
  // The view axis of this phone is the scene's z axis: the object's x axis turns in the screen plane.
  const x = showcase.qRotate(twisted.quaternion, [1, 0, 0]);
  assert.ok(near(x[2], 0, 1e-12) && near(Math.atan2(x[1], x[0]), Math.PI / 6, 1e-9), 'clockwise on the phone (y down)');
  sameTransform({ ...twisted, quaternion: before.quaternion }, before, 'the twist keeps the place and size');

  const turned = showcase.heldTransform(pose, showcase.turnHold(hold, 100));
  assert.ok(near(showcase.qAngle(turned.quaternion, before.quaternion), 100 * showcase.TURN_RAD_PER_PX, 1e-9), '0.01 rad per CSS px');
  const front = showcase.qRotate(turned.quaternion, [0, 0, 1]); // the side that faced the player
  assert.ok(front[0] > 0.5 && near(front[1], 0, 1e-12), 'dragging right turns the front to the right, about the vertical axis');
});

test('showcase: messages are rounded, checked and give every page the same transform', () => {
  const t = { position: { x: 100.123456, y: -2.006, z: -0.0001 }, quaternion: [0.1, 0.2, 0.3, 0.9], scale: 2.00004 };
  const drop = showcase.dropMessage('cube', t);
  assert.deepEqual(drop.p, [100.12, -2.01, 0]);
  const parsed = showcase.parsePhoneMessage(JSON.parse(JSON.stringify(drop)));
  assert.equal(parsed.kind, 'drop');
  assert.deepEqual(parsed.transform, showcase.roundTransform(t), 'the holder and the others see the same transform');
  const state = showcase.parseStateMessage(showcase.stateMessage({ id: 'cube', state: 'dropped', transform: parsed.transform }));
  assert.deepEqual(state.transform, showcase.roundTransform(parsed.transform), 'rounding is stable');

  assert.deepEqual(showcase.parsePhoneMessage(showcase.askMessage(7, 'abc')), { kind: 'ask', id: 7, seat: 'abc' });
  assert.deepEqual(showcase.parsePhoneMessage(showcase.returnMessage('x')), { kind: 'return', id: 'x' });
  for (const bad of [null, [], { t: 'ask', id: 'x' }, { t: 'ask', id: '', seat: 's' }, { t: 'ask', id: 1.5, seat: 's' },
    { t: 'drop', id: 'x', p: [1, 2], q: [0, 0, 0, 1], s: 1 }, { t: 'drop', id: 'x', p: [1, 2, 3], q: [0, 0, 0, 0], s: 1 },
    { t: 'pose', id: 'x', p: [1, 2, 3], q: [0, 0, 0, 1], s: 9 }, { t: 'pose', id: 'x', p: [1, 'a', 3], q: [0, 0, 0, 1], s: 1 }, { t: 'nope', id: 'x' }]) {
    assert.equal(showcase.parsePhoneMessage(bad), null, JSON.stringify(bad));
  }
  assert.deepEqual(showcase.parseStateMessage(showcase.stateMessage({ id: 'a', state: 'held', seat: 's', color: '#fff' })), { id: 'a', state: 'held', seat: 's', color: '#fff' });
  assert.deepEqual(showcase.parseStateMessage(showcase.stateMessage({ id: 'a', state: 'rest' })), { id: 'a', state: 'rest' });
  assert.equal(showcase.parseStateMessage({ t: 'state', id: 'a', st: 'held' }), null, 'a hold names its seat');
  assert.equal(showcase.stateKey('cube'), 'o:cube');
});

test('showcase: the book refuses bad asks, and only the holder reports, drops or returns', () => {
  const book = showcase.createShowcaseBook({ maxObjects: 2 });
  assert.equal(book.ask('', 'a', 's'), null);
  assert.equal(book.ask('p1', '', 's'), null);
  assert.equal(book.ask('p1', 'a', ''), null);
  assert.ok(book.ask('p1', 'a', 's1', { color: '#f00' }));
  assert.equal(book.get('a').color, '#f00');
  const t = { position: { x: 1, y: 2, z: 3 }, quaternion: [0, 0, 0, 1], scale: 1 };
  assert.equal(book.report('p2', 'a', t), false);
  assert.equal(book.drop('p2', 'a', t), null);
  assert.equal(book.giveBack('p2', 'a'), null);
  assert.equal(book.report('p1', 'a', { ...t, scale: 5 }), false, 'a scale out of range is refused');
  assert.ok(book.ask('p2', 'b', 's2'));
  assert.equal(book.ask('p3', 'c', 's3'), null, 'no more than maxObjects objects');
  assert.equal(book.giveBack('p1', 'a').state, 'rest');
  assert.deepEqual(book.get('a'), { id: 'a', state: 'rest', phoneId: null, seat: null, transform: null });
  assert.deepEqual(book.leave('p2'), [{ id: 'b', state: 'rest', phoneId: null, seat: null, transform: null }], 'never reported: back at rest');
  assert.deepEqual(book.list(), []);
});
