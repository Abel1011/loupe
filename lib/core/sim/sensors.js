// Simulated rotation, motion and orientation readings that follow the
// Simulated_Camera view. Pure: runs in Node with no browser globals.
//
// The screen stands upright and faces south; the player looks at it from the
// south, so with the default view the phone is held upright in portrait with
// its back camera pointing north: alpha 0, beta 90, gamma 0, and gravity along
// the device's +y axis. Readings use the DeviceOrientationEvent and
// DeviceMotionEvent conventions: degrees, deg/s, m/s^2, device axes x right,
// y up, z out of the display. One screen width counts as one metre.

import { viewRotation } from './true-pose.js';

export const GRAVITY = 9.81;
const DEG = 180 / Math.PI;

// Screen-world axes (X right, Y down, Z into the screen) in Earth axes (X east, Y north, Z up).
const EARTH_FROM_SCREEN = [1, 0, 0, 0, 0, 1, 0, -1, 0];
// Device axes (x right, y up, z toward the user) in camera axes (x right, y down, z forward).
const CAMERA_FROM_DEVICE = [1, 0, 0, 0, -1, 0, 0, 0, -1];

/** Device-to-Earth rotation (row-major 3x3) of the phone for a view. */
export function deviceRotation(view) {
  const R = viewRotation(view); // screen-world -> camera
  return mul(EARTH_FROM_SCREEN, mul(transpose(R), CAMERA_FROM_DEVICE));
}

/** Device orientation { alpha, beta, gamma } in degrees (Z-X'-Y'' angles) of a device-to-Earth rotation. */
export function orientationAngles(M) {
  // M = Rz(alpha) Rx(beta) Ry(gamma); gamma is kept in [-90, 90).
  if (Math.hypot(M[6], M[8]) < 1e-6) {
    // Upright (beta = +-90): alpha and gamma turn about the same axis; gamma is 0.
    const up = M[7] >= 0 ? 1 : -1;
    let alpha = Math.atan2(up * M[2], M[0]);
    if (alpha < 0) alpha += 2 * Math.PI;
    return { alpha: alpha * DEG, beta: 90 * up, gamma: 0 };
  }
  let gamma = Math.atan2(-M[6], M[8]);
  if (gamma >= Math.PI / 2) gamma -= Math.PI;
  else if (gamma < -Math.PI / 2) gamma += Math.PI;
  const cg = Math.cos(gamma);
  const sg = Math.sin(gamma);
  const cb = Math.abs(cg) > 1e-9 ? M[8] / cg : -M[6] / sg;
  const beta = Math.atan2(M[7], cb);
  const sign = cb < 0 ? -1 : 1;
  let alpha = Math.atan2(-M[1] * sign, M[4] * sign);
  if (alpha < 0) alpha += 2 * Math.PI;
  let b = beta * DEG;
  if (b >= 180) b -= 360;
  return { alpha: alpha * DEG, beta: b, gamma: gamma * DEG };
}

/** Gravity (as accelerationIncludingGravity of a still phone) in device axes. */
export function gravityInDevice(M) {
  // M^T * (0, 0, g): the third row of M.
  return { x: M[6] * GRAVITY, y: M[7] * GRAVITY, z: M[8] * GRAVITY };
}

/** Camera position in Earth axes, metres (one screen width = 1 m). */
export function cameraPosition(view) {
  const R = viewRotation(view);
  const T = [-(view.x ?? 0), -(view.y ?? 0), view.distance ?? 1];
  // Camera centre in screen-world: -R^T T.
  const Rt = transpose(R);
  const p = [
    -(Rt[0] * T[0] + Rt[1] * T[1] + Rt[2] * T[2]),
    -(Rt[3] * T[0] + Rt[4] * T[1] + Rt[5] * T[2]),
    -(Rt[6] * T[0] + Rt[7] * T[1] + Rt[8] * T[2]),
  ];
  return apply(EARTH_FROM_SCREEN, p);
}

/**
 * createViewSensorModel() -> { orientation(view, time), motion(view, time) }
 * Turns successive views into readings. `motion` derives rotationRate from
 * the turn between calls and acceleration from the second difference of the
 * camera position; the first call reports a still phone.
 */
export function createViewSensorModel() {
  let last = null; // { M, time, position, velocity }
  return {
    orientation(view, time) {
      return { ...orientationAngles(deviceRotation(view)), absolute: false, time };
    },
    motion(view, time) {
      const M = deviceRotation(view);
      const position = cameraPosition(view);
      const g = gravityInDevice(M);
      let rotationRate = { alpha: 0, beta: 0, gamma: 0 };
      let accEarth = [0, 0, 0];
      let velocity = [0, 0, 0];
      let interval = 16;
      if (last && time > last.time) {
        const dt = (time - last.time) / 1000;
        interval = time - last.time;
        // Turn between the two readings, in device axes: D = Mprev^T M.
        const D = mul(transpose(last.M), M);
        const w = rotationVector(D);
        rotationRate = { alpha: (w[2] / dt) * DEG, beta: (w[0] / dt) * DEG, gamma: (w[1] / dt) * DEG };
        velocity = position.map((p, i) => (p - last.position[i]) / dt);
        accEarth = velocity.map((v, i) => (v - last.velocity[i]) / dt);
      }
      last = { M, time, position, velocity };
      const a = apply(transpose(M), accEarth);
      return {
        acceleration: { x: a[0], y: a[1], z: a[2] },
        accelerationIncludingGravity: { x: a[0] + g.x, y: a[1] + g.y, z: a[2] + g.z },
        rotationRate,
        interval,
        time,
      };
    },
  };
}

// Axis-angle vector of a rotation matrix.
function rotationVector(D) {
  const cos = Math.min(1, Math.max(-1, (D[0] + D[4] + D[8] - 1) / 2));
  const angle = Math.acos(cos);
  const v = [(D[7] - D[5]) / 2, (D[2] - D[6]) / 2, (D[3] - D[1]) / 2];
  const s = Math.sin(angle);
  const k = s > 1e-9 ? angle / s : 1;
  return v.map((x) => x * k);
}

function mul(a, b) {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  }
  return out;
}

function transpose(m) {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

function apply(m, v) {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]];
}
