// True_Pose of a Simulated_Camera frame and the Tracking_Error of a lens
// Homography against it. Pure: runs in Node with no browser globals.
//
// The Simulated_Camera looks at the whole screen picture (the canvas of the
// Screen_Page, scene letterboxed inside it). The screen is 1 world unit wide,
// centred on the world origin, with X to the right, Y down and Z into the
// screen. A view { x, y, distance, yaw, pitch, roll } turns the screen by yaw
// about Y, then pitch about X, then roll about the view axis, and places the
// camera so that a world point p lands at c = R p + (-x, -y, distance) in
// camera coordinates (x right, y down, z forward). The picture point is
// (width / 2 + f c.x / c.z, height / 2 + f c.y / c.z).

import { mapPoint } from '../geometry/homography.js';

/** Metric names the Simulator writes (and shows) in the lens Metrics_Store. */
export const TRUE_POSE_METRICS = Object.freeze({
  /** RMS over the four scene corners, Detection_Picture pixels (written by the Simulator). */
  trackingError: 'trackingErrorPx',
  /** Phone_Pose rotation error in degrees (written by a Feature such as layer3d, shown by the Simulator). */
  rotationError: 'poseRotationErrorDeg',
  /** Phone_Pose position error as a share of the camera-to-screen distance (written by a Feature, shown by the Simulator). */
  positionError: 'posePositionError',
});

/** Focal length, in phone-picture pixels, of a Simulated_Camera picture of width x height. */
export function simFocalLength(width, height) {
  return 0.9 * Math.min(width, height) * 1.25;
}

/** Rotation of a view, row-major 3x3: R = Rz(roll) * Rx(pitch) * Ry(yaw). */
export function viewRotation({ yaw = 0, pitch = 0, roll = 0 } = {}) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const Ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const Rx = [1, 0, 0, 0, cp, -sp, 0, sp, cp];
  const Rz = [cr, -sr, 0, sr, cr, 0, 0, 0, 1];
  return mul(Rz, mul(Rx, Ry));
}

/**
 * truePose(view, geometry) -> True_Pose, or null when the geometry is incomplete.
 *
 * geometry:
 *   width, height     the phone picture (Detection_Picture) in pixels
 *   sourceW, sourceH  the screen picture the camera looked at, in pixels
 *   scene             optional { width, height, toSource } where toSource is
 *                     { sx, sy, ox, oy }: a scene point (u, v) sits at
 *                     (ox + sx u, oy + sy v) in screen-picture pixels
 *
 * True_Pose: { view, f, width, height, scene, R, t, distance, Hsource, H }
 *   scene     { width, height } in scene units (null without `scene`)
 *   R, t      scene axes to camera axes (row-major R), t in scene units: a
 *             scene point s = (u, v, 0) is at R s + t in camera coordinates
 *             (only with `scene`; otherwise null)
 *   distance  camera to scene centre, scene units (null without `scene`)
 *   Hsource   screen-picture pixels -> Detection_Picture pixels
 *   H         scene coordinates -> Detection_Picture pixels (null without `scene`)
 * Homographies are row-major with H[8] = 1.
 */
export function truePose(view, { width, height, sourceW, sourceH, scene = null } = {}) {
  if (!(width > 0 && height > 0 && sourceW > 0 && sourceH > 0)) return null;
  const v = { x: 0, y: 0, distance: 1, yaw: 0, pitch: 0, roll: 0, ...view };
  const f = simFocalLength(width, height);
  const R = viewRotation(v);
  const T = [-v.x, -v.y, v.distance];
  const K = [f, 0, width / 2, 0, f, height / 2, 0, 0, 1];
  // Screen-picture pixel (px, py) -> world point (px / sourceW - 0.5, (py / sourceH - 0.5) * sourceH / sourceW, 0).
  const a = 1 / sourceW;
  const world = (ax, ay, bx, by) => {
    const b = [bx, by, 0];
    const Rb = [R[0] * b[0] + R[1] * b[1], R[3] * b[0] + R[4] * b[1], R[6] * b[0] + R[7] * b[1]];
    // Columns: ax * r1, ay * r2, R b + T.
    const M = [
      ax * R[0], ay * R[1], Rb[0] + T[0],
      ax * R[3], ay * R[4], Rb[1] + T[1],
      ax * R[6], ay * R[7], Rb[2] + T[2],
    ];
    return normalise(mul(K, M));
  };
  const Hsource = world(a, a, -0.5, -0.5 * (sourceH / sourceW));
  let H = null;
  let Rs = null;
  let t = null;
  let distance = null;
  const toSource = scene?.toSource;
  if (scene && scene.width > 0 && scene.height > 0 && toSource && [toSource.sx, toSource.sy, toSource.ox, toSource.oy].every(Number.isFinite)) {
    const ax = toSource.sx * a;
    const ay = toSource.sy * a;
    const bx = toSource.ox * a - 0.5;
    const by = (toSource.oy - sourceH / 2) * a;
    H = world(ax, ay, bx, by);
    // In scene units (one scene unit = ax world units along x).
    Rs = R.slice();
    const Rb = [R[0] * bx + R[1] * by, R[3] * bx + R[4] * by, R[6] * bx + R[7] * by];
    t = [(Rb[0] + T[0]) / ax, (Rb[1] + T[1]) / ax, (Rb[2] + T[2]) / ax];
    const c = { x: scene.width / 2, y: scene.height / 2 };
    const centre = [R[0] * c.x + R[1] * c.y + t[0], R[3] * c.x + R[4] * c.y + t[1], R[6] * c.x + R[7] * c.y + t[2]];
    distance = Math.hypot(centre[0], centre[1], centre[2]);
  }
  return { view: v, f, width, height, scene: H ? { width: scene.width, height: scene.height } : null, R: Rs, t, distance, Hsource, H };
}

/**
 * Tracking_Error: RMS distance, in Detection_Picture pixels, between the four
 * scene corners mapped by Hlens and by Htrue. Null when either is missing or a
 * corner maps to infinity.
 */
export function trackingError(Hlens, Htrue, sceneW, sceneH) {
  if (!Array.isArray(Hlens) || !Array.isArray(Htrue) || Hlens.length !== 9 || Htrue.length !== 9) return null;
  let sum = 0;
  for (const p of [{ x: 0, y: 0 }, { x: sceneW, y: 0 }, { x: sceneW, y: sceneH }, { x: 0, y: sceneH }]) {
    const a = mapPoint(Hlens, p);
    const b = mapPoint(Htrue, p);
    const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
    if (!Number.isFinite(d)) return null;
    sum += d;
  }
  return Math.sqrt(sum / 4);
}

function mul(a, b) {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  }
  return out;
}

function normalise(m) {
  const s = Math.abs(m[8]) > 1e-12 ? m[8] : 1;
  return m.map((x) => x / s);
}
