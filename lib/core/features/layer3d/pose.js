// Phone_Pose from a plane Homography, and the 3D projection built from it.
// Pure: runs in Node with no browser globals.
//
// Frames. The scene plane is z = 0. The pose works in the right-handed frame
// of the scene picture: x right, y down, z into the screen (away from the
// player), in scene units. Camera axes are x right, y down, z forward (the
// optical axis), as in the Simulator's True_Pose. A scene point s = (u, v, w)
// of that frame sits at R s + t in camera coordinates.
//
// Scene_Space for Apps (the 3D layer) has the same x and y but z toward the
// player: an object at z > 0 stands in front of the screen. A Scene_Space
// point (x, y, z) is the pose-frame point (x, y, -z).
//
// Phone_Pose: {
//   R         [x, y, z, w]  unit quaternion of the rotation (pose frame -> camera)
//   matrix    the same rotation, row-major 3x3
//   t         { x, y, z }   camera coordinates of the scene origin, scene units
//   position  { x, y, z }   camera centre in Scene_Space (z > 0 in front of the screen)
//   distance  camera to the scene centre (or the scene origin without a scene), scene units
// }

const DEG = 180 / Math.PI;

/** The default field of view across the longer side of the camera picture, in degrees. */
export const DEFAULT_FOV_DEG = 68;

/**
 * defaultFocalLength(pictureW, pictureH, fovDeg = 68) -> focal length in
 * Detection_Picture pixels for a field of view of `fovDeg` degrees across the
 * longer side: (longer side / 2) / tan(fovDeg / 2).
 */
export function defaultFocalLength(pictureW, pictureH, fovDeg = DEFAULT_FOV_DEG) {
  if (!(pictureW > 0 && pictureH > 0)) throw new RangeError('defaultFocalLength: the picture size must be positive');
  if (!(fovDeg > 0 && fovDeg < 180)) throw new RangeError('defaultFocalLength: fovDeg must be between 0 and 180 degrees');
  return Math.max(pictureW, pictureH) / 2 / Math.tan(fovDeg / 2 / DEG);
}

/**
 * poseFromHomography(H, f, picture, scene?) -> Phone_Pose, or null when H
 * cannot come from a camera looking at the plane.
 *   H        row-major 3x3, scene coordinates -> Detection_Picture pixels
 *   f        focal length in Detection_Picture pixels
 *   picture  { width, height } of the Detection_Picture; the principal point is its centre
 *   scene    { width, height } (optional): `distance` is measured to the scene centre
 *
 * Plane-homography decomposition: K^-1 H = lambda [r1 r2 t], with r3 = r1 x r2,
 * then the nearest rotation to [r1 r2 r3] (polar decomposition).
 */
export function poseFromHomography(H, f, picture, scene = null) {
  if (!Array.isArray(H) || H.length !== 9 || !H.every(Number.isFinite)) return null;
  if (!(f > 0) || !(picture?.width > 0 && picture?.height > 0)) return null;
  const cx = picture.width / 2;
  const cy = picture.height / 2;
  // Columns of B = K^-1 H.
  const col = (j) => [(H[j] - cx * H[6 + j]) / f, (H[3 + j] - cy * H[6 + j]) / f, H[6 + j]];
  const b1 = col(0);
  const b2 = col(1);
  const b3 = col(2);
  const n1 = norm(b1);
  const n2 = norm(b2);
  if (!(n1 > 1e-12 && n2 > 1e-12)) return null;
  let lambda = 2 / (n1 + n2);
  if (b3[2] * lambda < 0) lambda = -lambda; // the scene is in front of the camera
  const r1 = b1.map((v) => v * lambda);
  const r2 = b2.map((v) => v * lambda);
  const t = b3.map((v) => v * lambda);
  const r3 = cross(r1, r2);
  const M = [r1[0], r2[0], r3[0], r1[1], r2[1], r3[1], r1[2], r2[2], r3[2]];
  const R = nearestRotation(M);
  if (!R) return null;
  return makePose(R, t, scene, { x: r1, y: r2 });
}

/**
 * makePose(matrix, t, scene?, plane?) -> Phone_Pose from a row-major rotation
 * and a translation ([x, y, z] or { x, y, z }) in the pose frame.
 * `plane` { x, y } keeps the camera-frame images of the scene's x and y axes
 * exactly as the Homography gives them (lambda K^-1 h1, lambda K^-1 h2). With
 * a Focal_Length that is only an estimate they are not quite a rotation;
 * projectionFromPose uses them so that z = 0 points land exactly where the
 * Homography puts them, whatever the Focal_Length.
 */
export function makePose(matrix, t, scene = null, plane = null) {
  const R = matrix.slice();
  const tv = Array.isArray(t) ? t.slice() : [t.x, t.y, t.z];
  const c = cameraCentre(R, tv);
  const planeAxes = plane && Array.isArray(plane.x) && Array.isArray(plane.y) ? { x: plane.x.slice(), y: plane.y.slice() } : null;
  let distance;
  if (scene && scene.width > 0 && scene.height > 0) {
    const u = scene.width / 2;
    const v = scene.height / 2;
    distance = Math.hypot(R[0] * u + R[1] * v + tv[0], R[3] * u + R[4] * v + tv[1], R[6] * u + R[7] * v + tv[2]);
  } else {
    distance = norm(tv);
  }
  return {
    R: quaternionFromMatrix(R),
    matrix: R,
    t: { x: tv[0], y: tv[1], z: tv[2] },
    position: { x: c[0], y: c[1], z: -c[2] },
    distance,
    ...(planeAxes ? { plane: planeAxes } : {}),
  };
}

/**
 * projectionFromPose(pose, f, viewport) -> { projection, view, viewInverse, project(point) }
 *   viewport: {
 *     width, height        the Detection_Picture in pixels (principal point at its centre)
 *     cssWidth, cssHeight  the drawn view in CSS pixels
 *     toCss                row-major 3x3 affine, Detection_Picture pixels -> CSS pixels (default: identity)
 *     near, far            clip distances in scene units (default: distance / 100 and distance * 100)
 *   }
 * `projection` and `view` are column-major 4x4 arrays in the WebGL camera
 * convention (x right, y up, looking down -z), ready for a three.js
 * Matrix4.fromArray. `view` maps the pose frame (x right, y down, z into the
 * screen) to the camera, so a three.js scene holding Scene_Space objects uses
 * a z scale of -1. project({ x, y, z }) maps a Scene_Space point through those
 * matrices to CSS pixels, or returns null for a point behind the camera.
 */
export function projectionFromPose(pose, f, viewport) {
  const R = pose.matrix ?? matrixFromQuaternion(pose.R);
  const t = [pose.t.x, pose.t.y, pose.t.z];
  const { width, height, cssWidth, cssHeight } = viewport;
  if (!(f > 0 && width > 0 && height > 0 && cssWidth > 0 && cssHeight > 0)) throw new RangeError('projectionFromPose: f and the sizes must be positive');
  const A = viewport.toCss ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const s = A[8];
  const Kc = mul3(A.map((v) => v / s), [f, 0, width / 2, 0, f, height / 2, 0, 0, 1]);
  const d = pose.distance > 0 ? pose.distance : norm(t);
  const near = viewport.near ?? d / 100;
  const far = viewport.far ?? d * 100;
  const W = cssWidth;
  const Hh = cssHeight;
  // Row-major 4x4 acting on WebGL camera coordinates (x, -y, -z of the camera frame).
  const P = [
    (2 * Kc[0]) / W, (-2 * Kc[1]) / W, 1 - (2 * Kc[2]) / W, 0,
    (-2 * Kc[3]) / Hh, (2 * Kc[4]) / Hh, (2 * Kc[5]) / Hh - 1, 0,
    0, 0, -(far + near) / (far - near), (-2 * far * near) / (far - near),
    0, 0, -1, 0,
  ];
  // World (pose frame) -> WebGL camera: diag(1, -1, -1) [a b r3 | t], where a
  // and b are the plane axes of the Homography when the pose has them (so
  // z = 0 lands exactly on it) and the rotation's first two columns otherwise.
  const a = pose.plane?.x ?? [R[0], R[3], R[6]];
  const b = pose.plane?.y ?? [R[1], R[4], R[7]];
  const M = [a[0], b[0], R[2], a[1], b[1], R[5], a[2], b[2], R[8]];
  const V = [
    M[0], M[1], M[2], t[0],
    -M[3], -M[4], -M[5], -t[1],
    -M[6], -M[7], -M[8], -t[2],
    0, 0, 0, 1,
  ];
  // Inverse of an affine transform: [Q^-1 | -Q^-1 q].
  const Qi = invert([V[0], V[1], V[2], V[4], V[5], V[6], V[8], V[9], V[10]]);
  if (!Qi) throw new RangeError('projectionFromPose: the pose has no inverse');
  const q = [V[3], V[7], V[11]];
  const Vi = [
    Qi[0], Qi[1], Qi[2], -(Qi[0] * q[0] + Qi[1] * q[1] + Qi[2] * q[2]),
    Qi[3], Qi[4], Qi[5], -(Qi[3] * q[0] + Qi[4] * q[1] + Qi[5] * q[2]),
    Qi[6], Qi[7], Qi[8], -(Qi[6] * q[0] + Qi[7] * q[1] + Qi[8] * q[2]),
    0, 0, 0, 1,
  ];
  const projection = columnMajor(P);
  const view = columnMajor(V);
  return {
    projection,
    view,
    viewInverse: columnMajor(Vi),
    near,
    far,
    project(point) {
      const w = [point.x, point.y, -(point.z ?? 0), 1];
      const cam = apply4(V, w);
      const clip = apply4(P, cam);
      if (!(clip[3] > 1e-12)) return null;
      const nx = clip[0] / clip[3];
      const ny = clip[1] / clip[3];
      return { x: ((nx + 1) / 2) * W, y: ((1 - ny) / 2) * Hh, depth: clip[2] / clip[3] };
    },
  };
}

/** Angle in degrees between two rotations (row-major 3x3 matrices or quaternions). */
export function rotationAngleDeg(a, b) {
  const A = a.length === 4 ? matrixFromQuaternion(a) : a;
  const B = b.length === 4 ? matrixFromQuaternion(b) : b;
  const q = quaternionFromMatrix(mul3(A, transpose3(B)));
  return 2 * Math.atan2(Math.hypot(q[0], q[1], q[2]), Math.abs(q[3])) * DEG;
}

/**
 * poseError(pose, truth) -> { rotationDeg, position } of a Phone_Pose against
 * a True_Pose { R: row-major 3x3, t: [x, y, z], distance } of the Simulator:
 * the rotation error in degrees and the distance between the camera centres
 * as a share of the true camera-to-screen distance.
 */
export function poseError(pose, truth) {
  const Rt = truth.R;
  const tt = Array.isArray(truth.t) ? truth.t : [truth.t.x, truth.t.y, truth.t.z];
  const R = pose.matrix ?? matrixFromQuaternion(pose.R);
  const ce = cameraCentre(R, [pose.t.x, pose.t.y, pose.t.z]);
  const ct = cameraCentre(Rt, tt);
  const distance = truth.distance > 0 ? truth.distance : norm(tt);
  return {
    rotationDeg: rotationAngleDeg(R, Rt),
    position: Math.hypot(ce[0] - ct[0], ce[1] - ct[1], ce[2] - ct[2]) / distance,
  };
}

/**
 * viewAngleDeg(pose, scene?) -> the angle in degrees between the screen's
 * normal and the line from the scene centre (or origin) to the camera: 0 when
 * the phone looks at the screen straight on, near 90 at a grazing view.
 */
export function viewAngleDeg(pose, scene = null) {
  const u = scene?.width > 0 ? scene.width / 2 : 0;
  const v = scene?.height > 0 ? scene.height / 2 : 0;
  const dx = pose.position.x - u;
  const dy = pose.position.y - v;
  return Math.atan2(Math.hypot(dx, dy), pose.position.z) * DEG;
}

// ---- rotations and small matrices ------------------------------------------

/** Unit quaternion [x, y, z, w] of a row-major rotation matrix. */
export function quaternionFromMatrix(m) {
  const tr = m[0] + m[4] + m[8];
  let x, y, z, w;
  if (tr > 0) {
    const s = 2 * Math.sqrt(tr + 1);
    w = s / 4;
    x = (m[7] - m[5]) / s;
    y = (m[2] - m[6]) / s;
    z = (m[3] - m[1]) / s;
  } else if (m[0] > m[4] && m[0] > m[8]) {
    const s = 2 * Math.sqrt(1 + m[0] - m[4] - m[8]);
    w = (m[7] - m[5]) / s;
    x = s / 4;
    y = (m[1] + m[3]) / s;
    z = (m[2] + m[6]) / s;
  } else if (m[4] > m[8]) {
    const s = 2 * Math.sqrt(1 + m[4] - m[0] - m[8]);
    w = (m[2] - m[6]) / s;
    x = (m[1] + m[3]) / s;
    y = s / 4;
    z = (m[5] + m[7]) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m[8] - m[0] - m[4]);
    w = (m[3] - m[1]) / s;
    x = (m[2] + m[6]) / s;
    y = (m[5] + m[7]) / s;
    z = s / 4;
  }
  const n = Math.hypot(x, y, z, w);
  const sign = w < 0 ? -1 : 1;
  return [(sign * x) / n, (sign * y) / n, (sign * z) / n, (sign * w) / n];
}

/** Row-major rotation matrix of a quaternion [x, y, z, w]. */
export function matrixFromQuaternion(q) {
  const n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  const x = q[0] / n, y = q[1] / n, z = q[2] / n, w = q[3] / n;
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
}

/** Spherical interpolation between quaternions a and b, k in [0, 1]. */
export function slerp(a, b, k) {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  let bb = b;
  if (dot < 0) {
    dot = -dot;
    bb = b.map((v) => -v);
  }
  if (dot > 0.9995) {
    const out = a.map((v, i) => v + (bb[i] - v) * k);
    const n = Math.hypot(...out);
    return out.map((v) => v / n);
  }
  const theta = Math.acos(Math.min(1, dot));
  const s = Math.sin(theta);
  const wa = Math.sin((1 - k) * theta) / s;
  const wb = Math.sin(k * theta) / s;
  return a.map((v, i) => v * wa + bb[i] * wb);
}

/** Camera centre -R^T t in the pose frame. */
export function cameraCentre(R, t) {
  return [
    -(R[0] * t[0] + R[3] * t[1] + R[6] * t[2]),
    -(R[1] * t[0] + R[4] * t[1] + R[7] * t[2]),
    -(R[2] * t[0] + R[5] * t[1] + R[8] * t[2]),
  ];
}

export function mul3(a, b) {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  }
  return out;
}

export function transpose3(m) {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

// Nearest rotation (polar factor) by the iteration X <- (X + X^-T) / 2.
function nearestRotation(M) {
  let X = M.slice();
  for (let i = 0; i < 20; i++) {
    const inv = invert(X);
    if (!inv) return null;
    const next = X.map((v, k) => (v + inv[(k % 3) * 3 + Math.floor(k / 3)]) / 2); // (X + inv^T) / 2
    let change = 0;
    for (let k = 0; k < 9; k++) change = Math.max(change, Math.abs(next[k] - X[k]));
    X = next;
    if (change < 1e-15) break;
  }
  return det(X) > 0 ? X : null;
}

function invert(m) {
  const d = det(m);
  if (!(Math.abs(d) > 1e-18)) return null;
  return [
    (m[4] * m[8] - m[5] * m[7]) / d, (m[2] * m[7] - m[1] * m[8]) / d, (m[1] * m[5] - m[2] * m[4]) / d,
    (m[5] * m[6] - m[3] * m[8]) / d, (m[0] * m[8] - m[2] * m[6]) / d, (m[2] * m[3] - m[0] * m[5]) / d,
    (m[3] * m[7] - m[4] * m[6]) / d, (m[1] * m[6] - m[0] * m[7]) / d, (m[0] * m[4] - m[1] * m[3]) / d,
  ];
}

function det(m) {
  return m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function norm(v) {
  return Math.hypot(v[0], v[1], v[2]);
}

function columnMajor(M) {
  const out = new Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) out[c * 4 + r] = M[r * 4 + c];
  return out;
}

function apply4(M, v) {
  return [0, 1, 2, 3].map((r) => M[r * 4] * v[0] + M[r * 4 + 1] * v[1] + M[r * 4 + 2] * v[2] + M[r * 4 + 3] * v[3]);
}
