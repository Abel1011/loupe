// The Phone_Pose of `layer3d`, pure, through loadFeatureLogic('layer3d'):
// decomposing a Simulated_Camera Homography (viewHomography) with its known
// Focal_Length gives back the view's rotation and camera position, and the 3D
// projection built from that pose puts every z = 0 point where the 2D
// Homography in use puts it.
//
// The reference pose is written here from the Simulator's documented view
// model (see viewHomography): the screen picture is 1 unit wide and centred on
// the origin, the view turns it by yaw about Y, then pitch about X, then roll
// about the view axis, and moves it to (-x, -y, distance) in front of the
// camera; the focal length is 0.9 * min(width, height) * 1.25 picture pixels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic, viewHomography, multiply3, mapPoint } from '../../lib/index.js';
import { forAll, float, pick } from '../rng.js';

const logic = await loadFeatureLogic('layer3d');
const DEG = 180 / Math.PI;

const PICTURES = [[540, 960], [960, 540], [720, 1280], [480, 640]];
const SOURCES = [[1920, 1080], [1280, 800], [1024, 768], [960, 960]];

/** Focal length of the Simulated_Camera, in picture pixels. */
const simFocal = (width, height) => 0.9 * Math.min(width, height) * 1.25;

function rotation({ yaw, pitch, roll }) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const Ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const Rx = [1, 0, 0, 0, cp, -sp, 0, sp, cp];
  const Rz = [cr, -sr, 0, sr, cr, 0, 0, 0, 1];
  return multiply3(Rz, multiply3(Rx, Ry));
}

/** The true pose of a view in source-picture units (one unit = one source pixel). */
function truth(view, srcW, srcH) {
  const R = rotation(view);
  const b = [-0.5, -0.5 * (srcH / srcW), 0];
  const T = [-view.x, -view.y, view.distance];
  const t = [0, 1, 2].map((r) => srcW * (R[r * 3] * b[0] + R[r * 3 + 1] * b[1] + T[r]));
  const centre = [0, 1, 2].map((c) => -(R[c] * t[0] + R[3 + c] * t[1] + R[6 + c] * t[2]));
  return { R, t, centre, distance: srcW * Math.hypot(...T) };
}

function angleBetween(A, B) {
  // trace(A B^T) = 1 + 2 cos(angle)
  let tr = 0;
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) tr += A[r * 3 + c] * B[r * 3 + c];
  return Math.acos(Math.min(1, Math.max(-1, (tr - 1) / 2))) * DEG;
}

const views = (rng) => {
  const [width, height] = pick(rng, PICTURES);
  const [srcW, srcH] = pick(rng, SOURCES);
  return {
    width, height, srcW, srcH,
    view: {
      x: float(rng, -0.3, 0.3), y: float(rng, -0.2, 0.2), distance: float(rng, 0.8, 2.5),
      yaw: float(rng, -0.7, 0.7), pitch: float(rng, -0.6, 0.6), roll: float(rng, -0.8, 0.8),
    },
    css: { width: float(rng, 300, 1200), height: float(rng, 300, 1200), scale: float(rng, 0.5, 3), ox: float(rng, -300, 300), oy: float(rng, -300, 300) },
    points: Array.from({ length: 6 }, () => ({ u: rng(), v: rng() })),
  };
};

test('Feature: loupe-features, Property 7: Phone_Pose recovers the simulator\'s true pose and projection', async (t) => {
  let worstRotation = 0;
  let worstPosition = 0;
  let worstPx = 0;
  await forAll(0x1a3d07, views, 200, ({ width, height, srcW, srcH, view, css, points }) => {
    const H = viewHomography(view, srcW, srcH, width, height);
    assert.ok(H, 'the view gives a Homography');
    const f = simFocal(width, height);
    const pose = logic.poseFromHomography(H, f, { width, height }, { width: srcW, height: srcH });
    assert.ok(pose, 'the Homography gives a Phone_Pose');
    const want = truth(view, srcW, srcH);

    const rotationDeg = angleBetween(pose.matrix, want.R);
    const c = [pose.position.x, pose.position.y, -pose.position.z]; // Scene_Space z is toward the player
    const position = Math.hypot(c[0] - want.centre[0], c[1] - want.centre[1], c[2] - want.centre[2]) / want.distance;
    worstRotation = Math.max(worstRotation, rotationDeg);
    worstPosition = Math.max(worstPosition, position);
    assert.ok(rotationDeg <= 1, `rotation off by ${rotationDeg.toFixed(4)}°`);
    assert.ok(position <= 0.02, `position off by ${(position * 100).toFixed(4)}% of the distance`);
    assert.ok(Math.abs(pose.distance - want.distance) / want.distance <= 0.02, 'distance to the scene centre');
    assert.ok(pose.position.z > 0, 'the camera is in front of the screen');
    // The quaternion is the same rotation as the matrix.
    assert.ok(angleBetween(logic.matrixFromQuaternion(pose.R), pose.matrix) < 1e-4);

    // The projection maps z = 0 points where the 2D Homography in use does.
    const toCss = [css.scale, 0, css.ox, 0, css.scale, css.oy, 0, 0, 1];
    const Hcss = multiply3(toCss, H);
    const projection = logic.projectionFromPose(pose, f, { width, height, cssWidth: css.width, cssHeight: css.height, toCss });
    assert.equal(projection.projection.length, 16);
    assert.equal(projection.view.length, 16);
    for (const { u, v } of points) {
      const p = { x: u * srcW, y: v * srcH, z: 0 };
      const got = projection.project(p);
      const expected = mapPoint(Hcss, p);
      const d = Math.hypot(got.x - expected.x, got.y - expected.y);
      worstPx = Math.max(worstPx, d);
      assert.ok(d <= 1, `scene point (${p.x.toFixed(0)}, ${p.y.toFixed(0)}) lands ${d.toFixed(4)} CSS px away`);
    }

    // With only the 68° estimate of the Focal_Length, z = 0 still lands on the 2D layer.
    const guess = logic.defaultFocalLength(width, height);
    const guessed = logic.poseFromHomography(H, guess, { width, height }, { width: srcW, height: srcH });
    const guessedProjection = logic.projectionFromPose(guessed, guess, { width, height, cssWidth: css.width, cssHeight: css.height, toCss });
    for (const { u, v } of points) {
      const p = { x: u * srcW, y: v * srcH, z: 0 };
      const got = guessedProjection.project(p);
      const expected = mapPoint(Hcss, p);
      const d = Math.hypot(got.x - expected.x, got.y - expected.y);
      worstPx = Math.max(worstPx, d);
      assert.ok(d <= 1, `with the default Focal_Length, scene point (${p.x.toFixed(0)}, ${p.y.toFixed(0)}) lands ${d.toFixed(4)} CSS px away`);
    }
  });
  t.diagnostic(`worst over 200 views: rotation ${worstRotation.toExponential(2)}°, position ${worstPosition.toExponential(2)} of the distance, z = 0 projection ${worstPx.toExponential(2)} CSS px`);
});

test('layer3d pose: a point in front of the screen moves away from the 2D layer, a point behind the camera has no place', () => {
  const view = { x: 0, y: 0, distance: 1.25, yaw: 0.3, pitch: 0, roll: 0 };
  const H = viewHomography(view, 1920, 1080, 540, 960);
  const f = simFocal(540, 960);
  const pose = logic.poseFromHomography(H, f, { width: 540, height: 960 }, { width: 1920, height: 1080 });
  const projection = logic.projectionFromPose(pose, f, { width: 540, height: 960, cssWidth: 540, cssHeight: 960 });
  const flat = projection.project({ x: 200, y: 200, z: 0 });
  const raised = projection.project({ x: 200, y: 200, z: 400 });
  assert.ok(Math.hypot(raised.x - flat.x, raised.y - flat.y) > 5, 'a raised point is drawn elsewhere');
  const behind = { x: pose.position.x, y: pose.position.y, z: pose.position.z + 100 };
  assert.equal(projection.project(behind), null);
});

test('layer3d pose: the view angle is 0 straight on and follows the turn of the phone', () => {
  const at = (yaw, pitch) => {
    const H = viewHomography({ x: 0, y: 0, distance: 1.5, yaw, pitch, roll: 0.2 }, 1920, 1080, 540, 960);
    const pose = logic.poseFromHomography(H, simFocal(540, 960), { width: 540, height: 960 }, { width: 1920, height: 1080 });
    return logic.viewAngleDeg(pose, { width: 1920, height: 1080 });
  };
  assert.ok(at(0, 0) < 1e-6);
  assert.ok(Math.abs(at(0.5, 0) - 0.5 * DEG) < 1e-6);
  assert.ok(Math.abs(at(0.4, -0.3) - Math.acos(Math.cos(0.4) * Math.cos(0.3)) * DEG) < 1e-6);
});

test('layer3d pose: a Homography that no camera can give has no Phone_Pose', () => {
  assert.equal(logic.poseFromHomography([0, 0, 0, 0, 0, 0, 0, 0, 1], 500, { width: 540, height: 960 }), null);
  assert.equal(logic.poseFromHomography(null, 500, { width: 540, height: 960 }), null);
  assert.equal(logic.poseFromHomography([1, 0, 0, 0, 1, 0, 0, 0, 1], 0, { width: 540, height: 960 }), null);
});
