// The Gyro_Bridge of `layer3d`, pure, through loadFeatureLogic('layer3d'):
// while tracking is lost it turns the last tracked Phone_Pose by the phone's
// measured rotation and keeps the last tracked position. The reference here
// integrates the same angular velocity analytically (or in 1 ms steps) with
// its own small rotation code.
//
// Conventions (DeviceOrientationEvent / DeviceMotionEvent): device axes x
// right, y up, z out of the display; orientation Rz(alpha) Rx(beta) Ry(gamma);
// rotationRate alpha, beta, gamma about the device's z, x and y axes in deg/s.
// The back camera looks along -z of the device, with picture y down, so in
// portrait camera axes = diag(1, -1, -1) device axes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic, multiply3 } from '../../lib/index.js';
import { forAll, float, int } from '../rng.js';

const logic = await loadFeatureLogic('layer3d');
const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;
const C = [1, 0, 0, 0, -1, 0, 0, 0, -1];

const T3 = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];

/** Rotation by angle (radians) about a unit axis. */
function axisAngle([x, y, z], angle) {
  const c = Math.cos(angle), s = Math.sin(angle), k = 1 - c;
  return [
    c + x * x * k, x * y * k - z * s, x * z * k + y * s,
    y * x * k + z * s, c + y * y * k, y * z * k - x * s,
    z * x * k - y * s, z * y * k + x * s, c + z * z * k,
  ];
}
const stepOf = (w, dt) => {
  const n = Math.hypot(...w);
  return n < 1e-15 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : axisAngle(w.map((v) => v / n), n * dt);
};
function euler(alpha, beta, gamma) {
  const a = alpha * RAD, b = beta * RAD, g = gamma * RAD;
  const Rz = [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
  const Rx = [1, 0, 0, 0, Math.cos(b), -Math.sin(b), 0, Math.sin(b), Math.cos(b)];
  const Ry = [Math.cos(g), 0, Math.sin(g), 0, 1, 0, -Math.sin(g), 0, Math.cos(g)];
  return multiply3(Rz, multiply3(Rx, Ry));
}
/** Orientation angles (degrees) of a device-to-Earth rotation, beta within (-90, 90). */
function angles(M) {
  return { alpha: Math.atan2(-M[1], M[4]) * DEG, beta: Math.asin(Math.max(-1, Math.min(1, M[7]))) * DEG, gamma: Math.atan2(-M[6], M[8]) * DEG };
}
function angleBetween(A, B) {
  let tr = 0;
  for (let i = 0; i < 9; i++) tr += A[i] * B[i];
  return Math.acos(Math.min(1, Math.max(-1, (tr - 1) / 2))) * DEG;
}
const unit = (rng) => {
  const v = [float(rng, -1, 1), float(rng, -1, 1), float(rng, -1, 1)];
  const n = Math.hypot(...v) || 1;
  return v.map((x) => x / n);
};
const randomRotation = (rng) => axisAngle(unit(rng), float(rng, 0, Math.PI));

/** The camera rotation after the device turned by D (device axes) since the pose R0. */
const expected = (R0, D) => multiply3(C, multiply3(T3(D), multiply3(C, R0)));

function anchored(rng) {
  const R0 = randomRotation(rng);
  const pose0 = logic.makePose(R0, [float(rng, -800, 800), float(rng, -500, 500), float(rng, 1000, 4000)]);
  const M0 = euler(float(rng, 0, 360), float(rng, -80, 80), float(rng, -80, 80));
  const bridge = logic.createGyroBridge();
  bridge.orientation(angles(M0));
  bridge.track(pose0, 0);
  bridge.track(null, 16); // the camera stops seeing the screen
  return { R0, pose0, M0, bridge };
}

test('Feature: loupe-features, Property 8: Gyro_Bridge keeps orientation within bound while tracking is lost', async (t) => {
  let worst = 0;
  await forAll(0x1a3d08, (rng) => ({
    seed: int(rng, 1, 2 ** 30),
    seconds: float(rng, 0.5, 4.5),
    rate: float(rng, 5, 120), // deg/s
    wobble: float(rng, 0, 2), // how fast the axis turns, rad/s
    axis: unit(rng), drift: unit(rng),
    jitter: float(rng, 0, 4), // ms
  }), 100, ({ seed, seconds, rate, wobble, axis, drift, jitter }) => {
    // A random anchor, then a smooth angular velocity whose axis turns.
    let r = seed;
    const rng = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
    const { R0, pose0, bridge } = anchored(rng);
    const omega = (time) => {
      const k = Math.sin(wobble * time);
      const w = axis.map((v, i) => v + k * drift[i]);
      const n = Math.hypot(...w) || 1;
      return w.map((v) => ((v / n) * rate * RAD) * (1 + 0.3 * Math.sin(3 * time)));
    };
    // Reference: 1 ms steps of the continuous rate (device axes).
    let D = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    let time = 0.016;
    let refTime = time;
    const end = 0.016 + seconds;
    while (time < end) {
      const dt = Math.max(0.008, 1 / 60 + (rng() - 0.5) * 2 * jitter / 1000);
      const next = Math.min(end, time + dt);
      while (refTime < next - 1e-9) {
        const h = Math.min(0.001, next - refTime);
        D = multiply3(D, stepOf(omega(refTime + h / 2), h));
        refTime += h;
      }
      // The sensor reports the rate at the middle of its interval.
      const w = omega((time + next) / 2);
      bridge.motion({ rotationRate: { alpha: w[2] * DEG, beta: w[0] * DEG, gamma: w[1] * DEG }, interval: (next - time) * 1000 });
      time = next;
      const out = bridge.pose(time * 1000);
      assert.equal(out.mode, 'bridged');
      const error = angleBetween(out.pose.matrix, expected(R0, D));
      worst = Math.max(worst, error);
      assert.ok(error <= 2, `orientation off by ${error.toFixed(3)}° after ${time.toFixed(2)} s`);
      const p = out.pose.position;
      assert.ok(Math.hypot(p.x - pose0.position.x, p.y - pose0.position.y, p.z - pose0.position.z) < 1e-6, 'the position is held');
    }
  });
  t.diagnostic(`worst orientation error over 100 random streams: ${worst.toFixed(4)}°`);
});

test('Gyro_Bridge: 2 seconds at 30° per second end within 2° of the true orientation, from rates and from orientation readings', async () => {
  await forAll(0x30d5, (rng) => ({ axis: unit(rng), seed: int(rng, 1, 2 ** 30) }), 100, ({ axis, seed }) => {
    let r = seed;
    const rng = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
    const truth = (s) => axisAngle(axis, 30 * RAD * s); // device rotation after s seconds
    // Rotation rates at 60 readings a second.
    const a = anchored(rng);
    for (let i = 1; i <= 120; i++) {
      a.bridge.motion({ rotationRate: { alpha: 30 * axis[2], beta: 30 * axis[0], gamma: 30 * axis[1] }, interval: 1000 / 60 });
    }
    const fromRates = a.bridge.pose(2016);
    assert.equal(fromRates.mode, 'bridged');
    const e1 = angleBetween(fromRates.pose.matrix, expected(a.R0, truth(2)));
    assert.ok(e1 <= 2, `from rates: ${e1.toFixed(3)}°`);

    // Orientation readings of the same turn.
    const b = anchored(rng);
    for (let i = 1; i <= 120; i++) b.bridge.orientation(angles(multiply3(b.M0, truth(i / 60))));
    const fromOrientation = b.bridge.pose(2016);
    const e2 = angleBetween(fromOrientation.pose.matrix, expected(b.R0, truth(2)));
    assert.ok(e2 <= 2, `from orientation readings: ${e2.toFixed(3)}°`);
  });
});

test('Gyro_Bridge: after 5 seconds lost it hides, and on return it moves to the tracked pose within 200 ms', () => {
  const R0 = euler(10, 20, 30);
  const pose0 = logic.makePose(R0, [0, 0, 2000]);
  const bridge = logic.createGyroBridge();
  assert.equal(bridge.pose(0).mode, 'none');
  bridge.orientation({ alpha: 0, beta: 90, gamma: 0 });
  bridge.track(pose0, 0);
  assert.equal(bridge.pose(0).mode, 'tracked');
  bridge.track(null, 100);
  bridge.orientation({ alpha: 20, beta: 90, gamma: 0 }); // the phone turns 20°
  assert.equal(bridge.pose(5100).mode, 'bridged');
  assert.equal(bridge.pose(5101).mode, 'expired');
  assert.equal(bridge.pose(5101).visible, false);

  // Tracking returns while bridged: blend over 200 ms.
  const back = logic.createGyroBridge();
  back.orientation({ alpha: 0, beta: 90, gamma: 0 });
  back.track(pose0, 0);
  back.track(null, 100);
  back.orientation({ alpha: 20, beta: 90, gamma: 0 });
  const bridged = back.pose(1000).pose;
  const pose1 = logic.makePose(euler(0, 0, 0), [100, 50, 2100]);
  back.track(pose1, 1000);
  const first = back.pose(1000);
  assert.equal(first.mode, 'blend');
  assert.ok(angleBetween(first.pose.matrix, bridged.matrix) < 1e-6, 'it starts at the bridged pose');
  const mid = back.pose(1100);
  assert.equal(mid.mode, 'blend');
  const half = angleBetween(bridged.matrix, pose1.matrix) / 2;
  assert.ok(Math.abs(angleBetween(mid.pose.matrix, pose1.matrix) - half) < 0.01, 'half way after 100 ms');
  const done = back.pose(1200);
  assert.equal(done.mode, 'tracked');
  assert.ok(angleBetween(done.pose.matrix, pose1.matrix) < 1e-9, 'at the tracked pose after 200 ms');

  // Without any rotation reading the bridge has nothing to keep.
  const blind = logic.createGyroBridge();
  blind.track(pose0, 0);
  blind.track(null, 50);
  assert.equal(blind.pose(60).mode, 'no-sensor');
  assert.equal(blind.pose(60).pose, null);
});
