// Pulling an object out of the screen: the pure maths of `showcase`, reached
// through loadFeatureLogic. The ray from the camera through a tapped point,
// the hold 600 scene units out along it, the 333 ms flight from the resting
// place, the hold that stays fixed in the camera frame while the phone moves,
// and the drag that moves it with the finger. The projection to CSS px is the
// one the layer3d Feature uses (projectionFromPose), so the tests also say
// where the player sees the object.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, float } from '../rng.js';

const showcase = await loadFeatureLogic('showcase');
const layer3d = await loadFeatureLogic('layer3d');

const SCENE = { width: 1920, height: 1080 };
const VIEW = { width: 960, height: 540 };
const FOCAL = 900;

/** A phone about `dist` units from the screen's middle, turned by up to ~0.5 rad. */
function randomPose(rng) {
  const axis = [float(rng, -1, 1), float(rng, -1, 1), float(rng, -1, 1)];
  const n = Math.hypot(...axis) || 1;
  const R = layer3d.matrixFromQuaternion(showcase.qAxisAngle(axis.map((v) => v / n), float(rng, 0, 0.5)));
  const dist = float(rng, 1500, 4000);
  const mid = [SCENE.width / 2, SCENE.height / 2, 0];
  const t = [0, 1, 2].map((r) => -(R[r * 3] * mid[0] + R[r * 3 + 1] * mid[1] + R[r * 3 + 2] * mid[2]) + (r === 2 ? dist : 0));
  return layer3d.makePose(R, t, SCENE);
}

function projectorOf(pose) {
  const p = layer3d.projectionFromPose(pose, FOCAL, { ...VIEW, cssWidth: VIEW.width, cssHeight: VIEW.height });
  return (point) => {
    const out = p.project(point);
    return out ? { x: out.x, y: out.y } : null;
  };
}

const distanceTo = (pose, p) => Math.hypot(p.x - pose.position.x, p.y - pose.position.y, p.z - pose.position.z);
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function inCamera(pose, p) {
  const M = pose.matrix;
  const w = [p.x, p.y, -p.z];
  return [0, 1, 2].map((r) => M[r * 3] * w[0] + M[r * 3 + 1] * w[1] + M[r * 3 + 2] * w[2] + [pose.t.x, pose.t.y, pose.t.z][r]);
}

const resting = (rng) => ({
  position: { x: float(rng, 300, 1600), y: float(rng, 200, 900), z: float(rng, -400, 0) },
  quaternion: [0, 0, 0, 1],
  scale: 1,
});
const tapOf = (rng) => ({ x: float(rng, 100, VIEW.width - 100), y: float(rng, 80, VIEW.height - 80) });

test('showcase flight: the progress is 0 at the start, exactly 1 at 333 ms, monotone and clamped', () => {
  assert.equal(showcase.FLIGHT_MS, 333);
  assert.equal(showcase.flightProgress(0), 0);
  assert.equal(showcase.flightProgress(333), 1);
  assert.equal(showcase.flightProgress(-50), 0);
  assert.equal(showcase.flightProgress(5000), 1);
  assert.equal(showcase.flightProgress(NaN), 0);
  assert.ok(showcase.flightProgress(100) > 100 / 333, 'ease-out: faster than linear at the start');
  let last = -1;
  for (let ms = -20; ms <= 400; ms += 1) {
    const k = showcase.flightProgress(ms);
    assert.ok(k >= last, `monotone at ${ms} ms`);
    assert.ok(k >= 0 && k <= 1);
    last = k;
  }
});

test('showcase flight: the held point is 600 units out along the tapped ray, and shows under the tapped point', async () => {
  assert.equal(showcase.HOLD_DISTANCE, 600);
  await forAll(2810, (rng) => ({ pose: randomPose(rng), object: resting(rng), tap: tapOf(rng) }), 200, ({ pose, object, tap }) => {
    const project = projectorOf(pose);
    const hold = showcase.pickOut(pose, object, tap, project);
    assert.ok(hold);
    const shown = showcase.heldTransform(pose, hold);
    assert.ok(Math.abs(distanceTo(pose, shown.position) - 600) < 1e-6, 'exactly 600 units from the camera');
    const css = project(shown.position);
    assert.ok(Math.hypot(css.x - tap.x, css.y - tap.y) < 0.5, `the object shows at the tapped point, not ${css.x}, ${css.y}`);
    const c = inCamera(pose, shown.position);
    assert.ok(c[2] > 0, 'in front of the camera');
    // The point is on the ray: the direction camera -> point is the direction of the tapped pixel.
    const nearer = showcase.offsetAtPixel(pose, tap, project, 300);
    assert.ok(nearer && Math.abs(nearer[0] * 2 - c[0]) < 1e-3 && Math.abs(nearer[1] * 2 - c[1]) < 1e-3 && Math.abs(nearer[2] * 2 - c[2]) < 1e-3, 'twice as far, on the same ray');
  });
  // With no projection the object is held on the optical axis.
  const pose = randomPose(() => 0.5);
  const hold = showcase.pickOut(pose, { position: { x: 960, y: 540, z: -100 }, quaternion: [0, 0, 0, 1], scale: 1 }, { x: 5, y: 5 }, () => null);
  assert.deepEqual(hold.offset, [0, 0, 600]);
  assert.equal(showcase.pickOut(pose, { position: { x: NaN, y: 0, z: 0 }, quaternion: [0, 0, 0, 1], scale: 1 }, { x: 5, y: 5 }, () => null), null);
});

test('showcase flight: the object flies from where it rests to the hold, monotonically, and arrives at 333 ms', async () => {
  await forAll(2811, (rng) => ({ pose: randomPose(rng), object: resting(rng), tap: tapOf(rng) }), 150, ({ pose, object, tap }) => {
    const hold = showcase.pickOut(pose, object, tap, projectorOf(pose));
    const end = showcase.heldTransform(pose, hold);
    const start = showcase.flightTransform(pose, hold, object, 0);
    assert.ok(dist3(start.position, object.position) < 1e-9, 'it starts where it rests');
    let last = -1;
    for (let ms = 0; ms <= 400; ms += 16) {
      const at = showcase.flightTransform(pose, hold, object, ms);
      const travelled = dist3(at.position, object.position);
      assert.ok(travelled >= last - 1e-9, `it keeps going out at ${ms} ms`);
      last = travelled;
      assert.ok(showcase.qAngle(at.quaternion, end.quaternion) < 1e-5 + 1e-3, 'a held object keeps the rotation it showed');
    }
    const arrived = showcase.flightTransform(pose, hold, object, 333);
    assert.deepEqual(arrived, end, 'at 333 ms it is exactly at the hold');
    assert.ok(Math.abs(distanceTo(pose, arrived.position) - 600) < 1e-6, 'at 600 units from the camera');
    assert.deepEqual(showcase.flightTransform(pose, hold, object, 1e6), end, 'and it stays there');
    // The start stays in the world while the phone moves: only the end follows the phone.
    const mid = showcase.flightTransform(pose, hold, object, 100);
    const other = randomPose(() => 0.9);
    const midOther = showcase.flightTransform(other, hold, object, 100);
    assert.notDeepEqual(mid.position, midOther.position);
    assert.ok(dist3(showcase.flightTransform(other, hold, object, 0).position, object.position) < 1e-9);
  });
});

test('showcase hold: a held object keeps its place in the camera frame while the phone moves and turns', async () => {
  await forAll(2812, (rng) => ({ a: randomPose(rng), b: randomPose(rng), object: resting(rng), tap: tapOf(rng) }), 200, ({ a, b, object, tap }) => {
    const hold = showcase.pickOut(a, object, tap, projectorOf(a));
    const atA = showcase.heldTransform(a, hold);
    const atB = showcase.heldTransform(b, hold);
    const ca = inCamera(a, atA.position);
    const cb = inCamera(b, atB.position);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(ca[k] - cb[k]) < 1e-6, 'the same camera coordinates');
    assert.ok(Math.abs(distanceTo(b, atB.position) - 600) < 1e-6, 'still 600 units out');
    // It is the same rotation relative to the camera, too.
    const toCamera = (pose, t) => showcase.qMul(layer3d.quaternionFromMatrix(pose.matrix), [-t.quaternion[0], -t.quaternion[1], t.quaternion[2], t.quaternion[3]]);
    assert.ok(showcase.qAngle(toCamera(a, atA), toCamera(b, atB)) < 1e-6);
    // And the shown object is not at rest any more: it left the screen.
    assert.ok(dist3(atB.position, object.position) > 1);
  });
});

test('showcase hold: dragging moves the object with the finger and keeps its distance', async () => {
  await forAll(2813, (rng) => ({
    pose: randomPose(rng), object: resting(rng), tap: tapOf(rng),
    delta: { x: float(rng, -150, 150), y: float(rng, -100, 100) },
  }), 200, ({ pose, object, tap, delta }) => {
    const project = projectorOf(pose);
    const hold = showcase.pickOut(pose, object, tap, project);
    const before = project(showcase.heldTransform(pose, hold).position);
    const dragged = showcase.dragHold(pose, hold, delta, project);
    const shown = showcase.heldTransform(pose, dragged);
    const after = project(shown.position);
    assert.ok(Math.hypot(after.x - (before.x + delta.x), after.y - (before.y + delta.y)) < 0.5, 'the object moved by the finger delta');
    assert.ok(Math.abs(distanceTo(pose, shown.position) - 600) < 1e-6, 'at the same distance');
    assert.equal(dragged.scale, hold.scale);
    assert.deepEqual(dragged.quaternion, hold.quaternion, 'a drag does not turn it');
    // Two drags add up, and the phone moving afterwards leaves it where the camera frame says.
    const twice = showcase.dragHold(pose, dragged, { x: -delta.x, y: -delta.y }, project);
    const back = project(showcase.heldTransform(pose, twice).position);
    assert.ok(Math.hypot(back.x - before.x, back.y - before.y) < 1, 'dragging back returns it');
  });
  const pose = randomPose(() => 0.3);
  const hold = showcase.pickOut(pose, resting(() => 0.5), { x: 400, y: 300 }, projectorOf(pose));
  assert.equal(showcase.dragHold(pose, hold, { x: NaN, y: 0 }, projectorOf(pose)), hold, 'a bad delta changes nothing');
  assert.equal(showcase.dragHold(pose, hold, { x: 10, y: 0 }, () => null), hold, 'no projection changes nothing');
});

test('blendTransform: the way back starts where the object was shown and ends at rest', async () => {
  const logic = await loadFeatureLogic('showcase');
  const from = { position: { x: 900, y: 500, z: 450 }, quaternion: [0, 0, 0.3826834, 0.9238795], scale: 2 };
  const rest = { position: { x: 700, y: 540, z: -200 }, quaternion: [0, 0, 0, 1], scale: 1 };
  assert.deepEqual(logic.blendTransform(from, rest, 0).position, from.position);
  assert.deepEqual(logic.blendTransform(from, rest, 1), logic.checkTransform(rest));
  const half = logic.blendTransform(from, rest, 0.5);
  assert.deepEqual(half.position, { x: 800, y: 520, z: 125 });
  assert.equal(half.scale, 1.5);
  assert.ok(Math.abs(logic.qAngle(half.quaternion, rest.quaternion) - logic.qAngle(from.quaternion, rest.quaternion) / 2) < 1e-6, 'half the turn');
  assert.deepEqual(logic.blendTransform(null, rest, 0.3), logic.checkTransform(rest), 'a bad start goes straight to the end');
  assert.ok(logic.RETURN_MS > logic.FLIGHT_MS, 'the way back is slow enough to see');
});
