// The pure logic behind touching a Showcase_Object, reached through
// loadFeatureLogic the way the pages reach it: the options that turn each
// touch control on or off, the easing that lets a dragged Held_Object glide
// after the finger, and orientHold, which keeps a Held_Object's orientation
// in the room when the Feature runs without `tilt`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, float } from '../rng.js';

const showcase = await loadFeatureLogic('showcase');
const layer3d = await loadFeatureLogic('layer3d');

const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

function randomQuaternion(rng) {
  for (;;) {
    const q = [float(rng, -1, 1), float(rng, -1, 1), float(rng, -1, 1), float(rng, -1, 1)];
    const n = Math.hypot(...q);
    if (n > 0.1 && n <= 1) return q.map((v) => v / n);
  }
}

function randomPose(rng) {
  const R = layer3d.matrixFromQuaternion(randomQuaternion(rng));
  const t = [float(rng, -1500, 500), float(rng, -900, 300), float(rng, 800, 4000)];
  return layer3d.makePose(R, t, { width: 1920, height: 1080 });
}

test('showcase options: every touch control is on by default, and each one can be turned off', () => {
  const all = { drag: true, turn: true, pinch: true, tilt: true, dropButton: true, returnButton: true };
  assert.deepEqual(showcase.checkOptions(), all);
  assert.deepEqual(showcase.checkOptions({}), showcase.DEFAULT_OPTIONS);
  assert.deepEqual(showcase.checkOptions({ tilt: false, pinch: false }), { ...all, pinch: false, tilt: false });
});

test('showcase options: the Drop and Return buttons can each be left out', () => {
  assert.deepEqual(showcase.checkOptions({ dropButton: false }), { drag: true, turn: true, pinch: true, tilt: true, dropButton: false, returnButton: true });
  assert.deepEqual(showcase.checkOptions({ returnButton: false }), { drag: true, turn: true, pinch: true, tilt: true, dropButton: true, returnButton: false });
  assert.throws(() => showcase.checkOptions({ dropButton: 'no' }), /showcase: the option "dropButton" must be true or false/);
  assert.throws(() => showcase.checkOptions({ returnButton: 'no' }), /showcase: the option "returnButton" must be true or false/);
});

test('showcase options: an unknown name or a value that is not true or false is refused by name', () => {
  assert.throws(() => showcase.checkOptions({ speed: 2 }), /showcase: unknown option "speed" \(known: drag, turn, pinch, tilt, dropButton, returnButton\)/);
  assert.throws(() => showcase.checkOptions({ drag: 'yes' }), /showcase: the option "drag" must be true or false/);
  assert.throws(() => showcase.checkOptions({ tilt: 0 }), /"tilt" must be true or false/);
  assert.throws(() => showcase.checkOptions(null), /options must be an object/);
  assert.throws(() => showcase.checkOptions([true]), /options must be an object/);
});

test('showcase glide: a dragged object closes the share 1 - exp(-14 t) of the way to the finger each frame', () => {
  const from = [0, 0, 600];
  const to = [100, -40, Math.sqrt(600 ** 2 - 100 ** 2 - 40 ** 2)]; // dragged sideways: also 600 units out
  const step = showcase.followOffset(from, to, 33);
  const k = 1 - Math.exp(-0.033 * showcase.FOLLOW_RATE);
  // Seen from the camera it is that share of the way across, and it stays at its distance.
  const across = from.map((v, i) => v + (to[i] - v) * k);
  for (let i = 0; i < 2; i++) assert.ok(near(step[i] / step[2], across[i] / across[2], 1e-9), `axis ${i}`);
  assert.ok(near(Math.hypot(...step), 600, 1e-9), 'at the same distance from the camera');
  // The same time in two frames gets about as far as in one: the frame rate does not change the feel.
  const twice = showcase.followOffset(showcase.followOffset(from, to, 16.5), to, 16.5);
  for (let i = 0; i < 3; i++) assert.ok(near(twice[i], step[i], 0.05), `axis ${i} in two frames: ${twice[i]} and ${step[i]}`);
  // No time, no move; a long time, all the way; once it is close it lands exactly on the finger.
  assert.deepEqual(showcase.followOffset(from, to, 0), from);
  assert.deepEqual(showcase.followOffset(from, to, 5000), to);
  assert.deepEqual(showcase.followOffset([to[0], to[1], to[2] + 0.0005], to, 1), to);
  assert.deepEqual(showcase.followOffset(null, to, 33), to, 'nothing to glide from');
  assert.deepEqual(showcase.followOffset(from, to, -10), from, 'time never runs backwards');
  assert.equal(showcase.followOffset(from, [1, NaN, 2], 33), null);
});

test('Feature: loupe-features, Property 34: showcase glide: the object always gets closer to the finger, at a distance from the camera between the two', async () => {
  await forAll(2805, (rng) => ({
    from: [float(rng, -800, 800), float(rng, -800, 800), float(rng, 100, 2000)],
    to: [float(rng, -800, 800), float(rng, -800, 800), float(rng, 100, 2000)],
    dt: float(rng, 0, 200),
  }), 200, ({ from, to, dt }) => {
    const gap = (p) => Math.hypot(p[0] - to[0], p[1] - to[1], p[2] - to[2]);
    const next = showcase.followOffset(from, to, dt);
    assert.ok(gap(next) <= gap(from) + 1e-9, 'not farther');
    const [a, b, d] = [Math.hypot(...from), Math.hypot(...to), Math.hypot(...next)];
    assert.ok(d >= Math.min(a, b) - 1e-9 && d <= Math.max(a, b) + 1e-9, 'its distance from the camera is between the two');
  });
});

test('showcase tilt: orientHold shows the given room orientation for any phone pose, at the same place and size', async () => {
  await forAll(2806, (rng) => ({ a: randomPose(rng), b: randomPose(rng), facing: randomQuaternion(rng), resting: randomQuaternion(rng) }), 200, ({ a, b, facing, resting }) => {
    const hold = showcase.pickUp(a, { position: { x: 960, y: 540, z: -200 }, quaternion: resting, scale: 2 });
    for (const pose of [a, b]) {
      const kept = showcase.heldTransform(pose, showcase.orientHold(pose, hold, facing));
      const free = showcase.heldTransform(pose, hold);
      assert.ok(showcase.qAngle(kept.quaternion, facing) < 1e-6, 'the room orientation');
      assert.ok(Math.hypot(kept.position.x - free.position.x, kept.position.y - free.position.y, kept.position.z - free.position.z) < 1e-9, 'the same place');
      assert.equal(kept.scale, free.scale);
    }
  });
  const pose = layer3d.makePose([1, 0, 0, 0, 1, 0, 0, 0, 1], [-960, -540, 2000]);
  const hold = showcase.pickUp(pose, { position: { x: 960, y: 540, z: 0 }, quaternion: [0, 0, 0, 1], scale: 1 });
  assert.equal(showcase.orientHold(pose, hold, [0, 0, 0, 0]), hold, 'a bad quaternion leaves the Hold as it is');
  assert.equal(showcase.orientHold(null, hold, [0, 0, 0, 1]), hold, 'so does a missing pose');
});
