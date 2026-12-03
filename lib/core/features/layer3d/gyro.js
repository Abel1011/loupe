// Gyro_Bridge: keeps the Phone_Pose from the phone's rotation sensors while
// the camera does not see the screen. Pure: runs in Node with no browser globals.
//
// Readings follow the DeviceOrientationEvent and DeviceMotionEvent
// conventions: degrees, deg/s and ms, device axes x right, y up, z out of the
// display. The orientation { alpha, beta, gamma } is the device-to-Earth
// rotation Rz(alpha) Rx(beta) Ry(gamma); rotationRate { alpha, beta, gamma }
// turns about the device's z, x and y axes.
//
// While tracking is lost the bridged rotation is the last tracked rotation
// turned by the device's rotation since that frame, R = C D^T C R0, where D is
// the device rotation since the last tracked frame (in device axes) and C
// maps device axes to camera axes. The camera centre stays where it was last
// tracked. Orientation readings are used when they came after the last tracked
// frame; otherwise the rotation rates are integrated.

import { makePose, quaternionFromMatrix, matrixFromQuaternion, slerp, cameraCentre, mul3, transpose3 } from './pose.js';

/** After this long without a tracked frame the 3D objects hide and the hint shows (ms). */
export const HIDE_AFTER_MS = 5000;
/** The move from the bridged to the tracked Phone_Pose takes this long (ms). */
export const BLEND_MS = 200;

const RAD = Math.PI / 180;
const IDENTITY = Object.freeze([1, 0, 0, 0, 1, 0, 0, 0, 1]);

/** Device-to-Earth rotation (row-major 3x3) of an orientation reading in degrees, or null. */
export function orientationMatrix({ alpha, beta, gamma } = {}) {
  if (![alpha, beta, gamma].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  const a = alpha * RAD, b = beta * RAD, g = gamma * RAD;
  const ca = Math.cos(a), sa = Math.sin(a);
  const cb = Math.cos(b), sb = Math.sin(b);
  const cg = Math.cos(g), sg = Math.sin(g);
  const Rz = [ca, -sa, 0, sa, ca, 0, 0, 0, 1];
  const Rx = [1, 0, 0, 0, cb, -sb, 0, sb, cb];
  const Ry = [cg, 0, sg, 0, 1, 0, -sg, 0, cg];
  return mul3(Rz, mul3(Rx, Ry));
}

/**
 * Device axes -> camera axes for a screen angle of 0, 90, 180 or 270 degrees:
 * camera x is the picture's right, camera y its bottom, camera z the
 * direction the back camera looks (-z of the device).
 */
export function cameraFromDevice(screenAngle = 0) {
  const a = screenAngle * RAD;
  const c = Math.round(Math.cos(a));
  const s = Math.round(Math.sin(a));
  return [c, s, 0, s, -c, 0, 0, 0, -1];
}

/** Rotation by the vector w (radians, axis * angle), row-major (Rodrigues). */
export function rotationFromVector(w) {
  const angle = Math.hypot(w[0], w[1], w[2]);
  if (angle < 1e-15) return IDENTITY.slice();
  const x = w[0] / angle, y = w[1] / angle, z = w[2] / angle;
  const c = Math.cos(angle), s = Math.sin(angle), k = 1 - c;
  return [
    c + x * x * k, x * y * k - z * s, x * z * k + y * s,
    y * x * k + z * s, c + y * y * k, y * z * k - x * s,
    z * x * k - y * s, z * y * k + x * s, c + z * z * k,
  ];
}

/**
 * createGyroBridge({ hideAfterMs = 5000, blendMs = 200, screenAngle = 0, scene = null }) -> bridge
 *   (scene { width, height }: the bridged poses measure `distance` to its centre)
 *   track(pose, time)    a tracked Phone_Pose for this frame, or null when the
 *                        camera does not see the screen (time in ms)
 *   orientation(reading) a { alpha, beta, gamma } reading in degrees
 *   motion(reading)      a { rotationRate: { alpha, beta, gamma }, interval } reading (deg/s, ms)
 *   setScreenAngle(a)    the screen orientation, 0, 90, 180 or 270
 *   reset()              forgets every reading (the sensors stopped)
 *   pose(time) -> { mode, visible, lostMs, pose }
 *     mode     'none'      nothing tracked yet
 *              'tracked'   the tracked Phone_Pose
 *              'blend'     moving from the bridged to the tracked pose (blendMs)
 *              'bridged'   tracking lost, rotation from the sensors, position held
 *              'expired'   lost for more than hideAfterMs: hide and show the hint
 *              'no-sensor' lost and no rotation readings: hide
 *     visible  true for tracked, blend and bridged
 *     lostMs   time since tracking was lost (0 while tracked)
 *     pose     the Phone_Pose (null for none and no-sensor)
 *   hasReadings  true once a rotation reading came after the last reset()
 */
export function createGyroBridge({ hideAfterMs = HIDE_AFTER_MS, blendMs = BLEND_MS, screenAngle = 0, scene = null } = {}) {
  let tracked = null; // { R, t, c, pose }
  let lostSince = null;
  let blend = null; // { q, c, start }
  let anchor = null; // device-to-Earth rotation at the last tracked frame
  let latest = null; // latest orientation reading as a matrix
  let latestAfterAnchor = false;
  let integrated = IDENTITY.slice(); // device rotation since the last tracked frame, from the rates
  let rateCount = 0;
  let readings = false;
  let angle = screenAngle;

  function relative() {
    if (anchor && latestAfterAnchor && latest) return mul3(transpose3(anchor), latest);
    if (rateCount > 0) return integrated;
    return IDENTITY;
  }

  function bridged() {
    const C = cameraFromDevice(angle);
    const R = mul3(C, mul3(transpose3(relative()), mul3(C, tracked.R)));
    return { R, t: translationFor(R, tracked.c) };
  }

  function at(time) {
    if (!tracked) return { mode: 'none', visible: false, lostMs: 0, pose: null };
    if (lostSince === null) {
      if (blend && time - blend.start < blendMs) {
        const k = Math.max(0, (time - blend.start) / blendMs);
        const R = matrixFromQuaternion(slerp(blend.q, quaternionFromMatrix(tracked.R), k));
        const c = blend.c.map((v, i) => v + (tracked.c[i] - v) * k);
        return { mode: 'blend', visible: true, lostMs: 0, pose: makePose(R, translationFor(R, c), scene) };
      }
      return { mode: 'tracked', visible: true, lostMs: 0, pose: tracked.pose };
    }
    const lostMs = Math.max(0, time - lostSince);
    if (!readings) return { mode: 'no-sensor', visible: false, lostMs, pose: null };
    const b = bridged();
    const pose = makePose(b.R, b.t, scene);
    if (lostMs > hideAfterMs) return { mode: 'expired', visible: false, lostMs, pose };
    return { mode: 'bridged', visible: true, lostMs, pose };
  }

  return {
    track(pose, time) {
      if (!pose) {
        if (tracked && lostSince === null) lostSince = time;
        return;
      }
      if (lostSince !== null) {
        // Tracking returns: move from the bridged pose when it was shown.
        const before = at(time);
        blend = before.mode === 'bridged' ? { q: before.pose.R, c: cameraCentre(before.pose.matrix, vec(before.pose.t)), start: time } : null;
        lostSince = null;
      }
      const R = pose.matrix ?? matrixFromQuaternion(pose.R);
      const t = vec(pose.t);
      tracked = { R: R.slice(), t, c: cameraCentre(R, t), pose: pose.matrix ? pose : makePose(R, t, scene) };
      anchor = latest;
      latestAfterAnchor = false;
      integrated = IDENTITY.slice();
      rateCount = 0;
    },
    orientation(reading) {
      const M = orientationMatrix(reading ?? {});
      if (!M) return;
      readings = true;
      latest = M;
      if (!anchor && tracked && lostSince !== null) {
        // The first reading after the loss: the phone has not turned since.
        anchor = M;
        latestAfterAnchor = false;
      } else {
        latestAfterAnchor = Boolean(anchor);
      }
    },
    motion(reading) {
      const r = reading?.rotationRate;
      if (!r || ![r.alpha, r.beta, r.gamma].every((v) => typeof v === 'number' && Number.isFinite(v))) return;
      readings = true;
      const dt = reading.interval > 0 ? reading.interval / 1000 : 0;
      if (!dt) return;
      const step = rotationFromVector([r.beta * RAD * dt, r.gamma * RAD * dt, r.alpha * RAD * dt]);
      integrated = mul3(integrated, step);
      rateCount++;
    },
    setScreenAngle(a) {
      angle = a === 90 || a === 180 || a === 270 ? a : 0;
    },
    reset() {
      readings = false;
      anchor = null;
      latest = null;
      latestAfterAnchor = false;
      integrated = IDENTITY.slice();
      rateCount = 0;
    },
    pose: at,
    get hasReadings() {
      return readings;
    },
  };
}

function vec(t) {
  return Array.isArray(t) ? t.slice() : [t.x, t.y, t.z];
}

// t = -R c: the translation that puts the camera centre at c.
function translationFor(R, c) {
  return [
    -(R[0] * c[0] + R[1] * c[1] + R[2] * c[2]),
    -(R[3] * c[0] + R[4] * c[1] + R[5] * c[2]),
    -(R[6] * c[0] + R[7] * c[1] + R[8] * c[2]),
  ];
}
