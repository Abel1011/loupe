// The Gyro_Bridge and the edge arrow of `wand` (Feature_Logic_Module),
// through loadFeatureLogic. A phone faces the scene square on; the camera
// calibrates the bridge, then the camera loses the screen and simulated
// rotation readings turn the phone. The reference finds where the back
// camera's ray meets the screen's plane with its own Earth-axes geometry,
// without the bridge's camera matrices.
//
// Conventions (DeviceOrientationEvent): orientation Rz(alpha) Rx(beta)
// Ry(gamma), device x right, y up, z out of the display. A phone held upright
// (beta 90) faces north with its back camera, toward the screen; the scene's
// x is east, its y is down and its z goes north, into the screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic, multiply3 } from '../../lib/index.js';
import { forAll, float } from '../rng.js';

const {
  createPointerBridge, cssCamera, edgeArrow, parseWandMessage, GYRO_MAX_MS, SLIDE_MS, READING_FRESH_MS,
  PAD_AFTER_LOST_MS, PAD_AFTER_GYRO_MS,
} = await loadFeatureLogic('wand');

const RAD = Math.PI / 180;
const SCENE = { width: 1920, height: 1080 };
const CENTRE = { x: 480, y: 270 }; // the lens view centre in CSS px, also the principal point
const CAMERA = { f: 800, cx: CENTRE.x, cy: CENTRE.y };
const DISTANCE = 2000; // scene units from the phone to the screen
// The phone faces the scene centre square on: H = K [r1 r2 t] with R = I and t = -C.
const K = [CAMERA.f, 0, CAMERA.cx, 0, CAMERA.f, CAMERA.cy, 0, 0, 1];
const H = multiply3(K, [1, 0, -SCENE.width / 2, 0, 1, -SCENE.height / 2, 0, 0, DISTANCE]);
const UPRIGHT = { alpha: 0, beta: 90, gamma: 0 };

function euler({ alpha, beta, gamma }) {
  const a = alpha * RAD, b = beta * RAD, g = gamma * RAD;
  const Rz = [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
  const Rx = [1, 0, 0, 0, Math.cos(b), -Math.sin(b), 0, Math.sin(b), Math.cos(b)];
  const Ry = [Math.cos(g), 0, Math.sin(g), 0, 1, 0, -Math.sin(g), 0, Math.cos(g)];
  return multiply3(Rz, multiply3(Rx, Ry));
}

/** Where the back camera of a phone at `reading` aims on the screen's plane, or null when it looks away. */
function expectedAim(reading) {
  const D = euler(reading);
  const look = [-D[2], -D[5], -D[8]]; // the back camera looks along the device's -z, in Earth axes
  if (look[1] <= 1e-9) return null; // not toward the north, where the screen is
  const k = DISTANCE / look[1];
  return { x: SCENE.width / 2 + look[0] * k, y: SCENE.height / 2 - look[2] * k };
}

/** A bridge calibrated at time 0 by a phone held upright, with the camera's Aim_Point at the scene centre. */
function calibrated(options = {}) {
  const bridge = createPointerBridge({ scene: SCENE, ...options });
  bridge.orientation(UPRIGHT, 0);
  assert.equal(bridge.calibrate({ H, camera: CAMERA }, 0), true);
  const first = bridge.update({ x: SCENE.width / 2, y: SCENE.height / 2 }, CENTRE, 0);
  assert.equal(first.mode, 'camera');
  return bridge;
}

function near(actual, expected, tolerance, label) {
  assert.ok(actual, `${label}: got no point`);
  const d = Math.hypot(actual.x - expected.x, actual.y - expected.y);
  assert.ok(d <= tolerance, `${label}: (${actual.x.toFixed(3)}, ${actual.y.toFixed(3)}) is ${d.toFixed(3)} from (${expected.x.toFixed(3)}, ${expected.y.toFixed(3)})`);
}

test('wand: the timings of the Gyro_Bridge and the Touchpad follow the reference wand', () => {
  assert.equal(GYRO_MAX_MS, 60000);
  assert.equal(SLIDE_MS, 300);
  assert.equal(PAD_AFTER_LOST_MS, 1200);
  assert.equal(PAD_AFTER_GYRO_MS, 3000);
});

test('Feature: loupe-features, Property 32: wand: with the camera lost, the Wand_Pointer follows the phone\'s orientation readings to where its camera aims', async () => {
  await forAll(
    1301,
    (rng) => ({ alpha: float(rng, -40, 40), beta: float(rng, 55, 125), gamma: float(rng, -40, 40) }),
    300,
    (reading) => {
      const bridge = calibrated({ slideMs: 0 });
      bridge.orientation(reading, 100);
      const out = bridge.update(null, CENTRE, 100);
      const expected = expectedAim(reading);
      assert.equal(out.mode, 'gyro');
      near(out.pointer, expected, 1e-6 * Math.max(1, Math.hypot(expected.x, expected.y)), 'the bridged Wand_Pointer');
      assert.equal(out.gyroMs, 100);
    },
  );
});

test('wand: turning right moves the bridged pointer right, tilting up moves it up, and the rotation rates work without orientation readings', () => {
  const right = calibrated({ slideMs: 0 });
  right.orientation({ ...UPRIGHT, gamma: -10 }, 50);
  near(right.update(null, CENTRE, 50).pointer, { x: 960 + DISTANCE * Math.tan(10 * RAD), y: 540 }, 1e-6, 'ten degrees to the right');

  const up = calibrated({ slideMs: 0 });
  up.orientation({ ...UPRIGHT, beta: 100 }, 50);
  near(up.update(null, CENTRE, 50).pointer, { x: 960, y: 540 - DISTANCE * Math.tan(10 * RAD) }, 1e-6, 'ten degrees up');

  // Only rotation rates: 100 degrees per second about the device's x axis for 100 ms.
  const rates = createPointerBridge({ scene: SCENE, slideMs: 0 });
  rates.calibrate({ H, camera: CAMERA }, 0);
  for (let i = 1; i <= 10; i++) rates.motion({ rotationRate: { alpha: 0, beta: 100, gamma: 0 }, interval: 10 }, i * 10);
  const out = rates.update(null, CENTRE, 100);
  assert.equal(out.mode, 'gyro');
  near(out.pointer, { x: 960, y: 540 - DISTANCE * Math.tan(10 * RAD) }, 1e-6, 'from the integrated rates');
});

test('wand: the gyroscope carries the pointer for up to 60 s after the camera last saw the screen, and only while readings keep coming', () => {
  const bridge = calibrated({ slideMs: 0 });
  for (let t = 1000; t <= GYRO_MAX_MS; t += 1000) {
    bridge.orientation({ ...UPRIGHT, gamma: -5 }, t);
    assert.equal(bridge.update(null, CENTRE, t).mode, 'gyro', `on the gyroscope at ${t} ms`);
  }
  bridge.orientation({ ...UPRIGHT, gamma: -5 }, GYRO_MAX_MS + 1);
  const late = bridge.update(null, CENTRE, GYRO_MAX_MS + 1);
  assert.deepEqual([late.mode, late.pointer], ['none', null], 'no pointer after 60 s without the camera');

  // A new calibration starts the 60 s again.
  bridge.calibrate({ H, camera: CAMERA }, GYRO_MAX_MS + 10);
  bridge.orientation(UPRIGHT, GYRO_MAX_MS + 20);
  assert.equal(bridge.update(null, CENTRE, GYRO_MAX_MS + 20).mode, 'gyro');

  // Readings that stop: the sensor is gone, so there is no pointer.
  const quiet = calibrated({ slideMs: 0 });
  quiet.orientation(UPRIGHT, 1000);
  assert.equal(quiet.update(null, CENTRE, 1000 + READING_FRESH_MS).mode, 'gyro');
  assert.equal(quiet.hasReadings, true);
  assert.equal(quiet.update(null, CENTRE, 1001 + READING_FRESH_MS).mode, 'none');
  assert.equal(quiet.hasReadings, false);

  // No calibration yet: the readings alone give no pointer.
  const blind = createPointerBridge({ scene: SCENE });
  blind.orientation(UPRIGHT, 0);
  assert.equal(blind.update(null, CENTRE, 10).mode, 'none');
});

test('wand: a phone that turns away from the screen\'s plane has no bridged pointer, and one aiming far away is pulled back along its direction', () => {
  const bridge = calibrated({ slideMs: 0 });
  bridge.orientation({ ...UPRIGHT, gamma: -120 }, 100);
  const away = bridge.update(null, CENTRE, 100);
  assert.deepEqual([away.mode, away.pointer], ['none', null]);

  bridge.orientation({ ...UPRIGHT, gamma: -89.99 }, 200);
  const far = bridge.update(null, CENTRE, 200);
  assert.equal(far.mode, 'gyro');
  assert.ok(far.pointer.x > SCENE.width, 'to the right of the scene');
  assert.ok(Math.hypot(far.pointer.x - 960, far.pointer.y - 540) <= 20 * SCENE.width + 1e-6, 'within 20 scene widths');
  near({ x: 0, y: far.pointer.y }, { x: 0, y: 540 }, 1e-6, 'along its direction');
});

test('wand: switching between camera and gyroscope slides the pointer over 0.3 s instead of jumping', () => {
  const bridge = calibrated();
  const A = { x: 960, y: 540 };
  bridge.update(A, CENTRE, 100);
  // The camera loses the screen while the phone has turned 10 degrees to the right.
  bridge.orientation({ ...UPRIGHT, gamma: -10 }, 100);
  const B = expectedAim({ ...UPRIGHT, gamma: -10 });
  const path = [];
  for (let t = 100; t <= 400; t += 20) {
    bridge.orientation({ ...UPRIGHT, gamma: -10 }, t);
    const out = bridge.update(null, CENTRE, t);
    assert.equal(out.mode, 'gyro');
    path.push({ t, ...out.pointer });
  }
  near(path[0], A, 1e-9, 'where the camera left it at the switch');
  near(path.find((p) => p.t === 400), B, 1e-6, 'on the gyroscope\'s pointer 0.3 s later');
  for (let i = 1; i < path.length; i++) {
    assert.ok(path[i].x >= path[i - 1].x - 1e-9, 'it moves one way, without jumping back');
    assert.ok(path[i].x - path[i - 1].x < (B.x - A.x) * 0.2, `no jump between ${path[i - 1].t} and ${path[i].t} ms`);
    assert.ok(Math.abs(path[i].y - 540) < 1e-6, 'on the line between the two');
  }
  const mid = path.find((p) => p.t === 240);
  assert.ok(mid.x > A.x + 1 && mid.x < B.x - 1, 'half way through it is between the two');

  // The camera finds the screen again somewhere else: the pointer slides back the same way.
  const C = { x: 700, y: 600 };
  const back = bridge.update(C, CENTRE, 500);
  assert.equal(back.mode, 'camera');
  near(back.pointer, B, 1e-6, 'from the gyroscope\'s pointer');
  const between = bridge.update(C, CENTRE, 650).pointer;
  assert.ok(between.x < B.x && between.x > C.x, 'on its way');
  near(bridge.update(C, CENTRE, 800).pointer, C, 1e-9, 'on the camera\'s Aim_Point 0.3 s later');

  // After no pointer at all, the next pointer shows where it is, with no slide.
  bridge.orientation({ ...UPRIGHT, gamma: -120 }, 900);
  assert.equal(bridge.update(null, CENTRE, 900).mode, 'none');
  near(bridge.update(A, CENTRE, 950).pointer, A, 1e-9, 'straight to the Aim_Point');
});

test('wand: cssCamera finds the focal length and principal point in CSS px from the lens\'s Homography pair', () => {
  const Hdetection = [1.2, 0.1, 40, -0.05, 1.1, 30, 0.0001, 0.00005, 1];
  const toCss = [2, 0, 10, 0, 2, -20, 0, 0, 1];
  const camera = cssCamera({ Hdetection, Hcss: multiply3(toCss, Hdetection), width: 480, height: 270, f: 400 });
  near({ x: camera.f, y: 0 }, { x: 800, y: 0 }, 1e-9, 'the focal length');
  near({ x: camera.cx, y: camera.cy }, { x: 2 * 240 + 10, y: 2 * 135 - 20 }, 1e-9, 'the principal point');
  const byDefault = cssCamera({ Hdetection, Hcss: multiply3(toCss, Hdetection), width: 480, height: 270 });
  assert.ok(byDefault.f > 0, 'the default field of view without a focal length');
  assert.equal(cssCamera({ Hdetection: null, Hcss: Hdetection, width: 480, height: 270 }), null);
});

test('Feature: loupe-features, Property 33: wand: a pointer outside the scene gets an arrow at the scene\'s edge pointing to where the phone aims', async () => {
  const size = 20;
  assert.equal(edgeArrow({ x: 960, y: 540 }, SCENE, size), null, 'no arrow inside the scene');
  assert.equal(edgeArrow({ x: 0, y: SCENE.height }, SCENE, size), null, 'nor on its edge');
  const left = edgeArrow({ x: -300, y: 400 }, SCENE, size);
  assert.deepEqual([left.x, left.y], [2.5 * size, 400]);
  near({ x: Math.cos(left.angle), y: Math.sin(left.angle) }, { x: -1, y: 0 }, 1e-12, 'pointing left');

  await forAll(
    1302,
    (rng) => {
      const angle = float(rng, -Math.PI, Math.PI);
      const d = float(rng, 1.05, 20) * Math.hypot(SCENE.width, SCENE.height) / 2;
      return { x: 960 + Math.cos(angle) * d, y: 540 + Math.sin(angle) * d };
    },
    300,
    (point) => {
      const arrow = edgeArrow(point, SCENE, size);
      assert.ok(arrow, 'an arrow');
      for (const p of [arrow, ...arrow.points]) {
        assert.ok(p.x >= 0 && p.x <= SCENE.width && p.y >= 0 && p.y <= SCENE.height, 'drawn inside the scene');
      }
      assert.ok(Math.min(arrow.x, arrow.y, SCENE.width - arrow.x, SCENE.height - arrow.y) <= 2.5 * size + 1e-9, 'at the edge');
      // The tip lies on the line from the arrow to the point, on the point's side.
      const tip = arrow.points[0];
      const toPoint = { x: point.x - arrow.x, y: point.y - arrow.y };
      const toTip = { x: tip.x - arrow.x, y: tip.y - arrow.y };
      const cross = toPoint.x * toTip.y - toPoint.y * toTip.x;
      assert.ok(Math.abs(cross) <= 1e-6 * Math.hypot(toPoint.x, toPoint.y) * Math.hypot(toTip.x, toTip.y), 'the tip points at the aim');
      assert.ok(toPoint.x * toTip.x + toPoint.y * toTip.y > 0, 'toward the aim, not away');
    },
  );
});

test('wand: a message may carry where the pointer comes from and the wrist roll, and bad ones are refused', () => {
  assert.deepEqual(parseWandMessage({ p: [10, 20] }), { pointer: { x: 10, y: 20 }, gestures: [] });
  assert.deepEqual(parseWandMessage({ p: [10, 20], m: 'gyro', r: -35 }), { pointer: { x: 10, y: 20 }, gestures: [], mode: 'gyro', roll: -35 });
  assert.deepEqual(parseWandMessage({ p: [-500, 20], m: 'pad', r: 0 }).mode, 'pad');
  assert.equal(parseWandMessage({ p: [10, 20], m: 'laser' }), null);
  assert.equal(parseWandMessage({ p: [10, 20], r: 'up' }), null);
  assert.equal(parseWandMessage({ p: [10, 20], r: 9999 }), null);
});
