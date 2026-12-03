// Picture_Tracking on Simulated_Camera views of the textured Test_App scene,
// without Markers (Property 23): both the First_Search (no previous
// Homography) and the tracking path (the Homography of a nearby earlier view)
// find the screen within 2.0 px RMS of the true Homography, with a median
// inlier Reprojection_Error within 1.2 px. A scene with too little texture
// gives Picture_Tracking as unavailable.
//
// Everything goes through loadFeatureLogic('picture-tracking') and the
// public simulator helpers (viewHomography, renderFrame), the way an author
// would test tracking for their own scene.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic, renderFrame, viewHomography, mapPoint, DEFAULT_SCENE } from '../../lib/index.js';
import { createPictureTrackingApp } from '../apps/picture-tracking-app.js';
import { forAll, float } from '../rng.js';

const pt = await loadFeatureLogic('picture-tracking');
const { width: W, height: H } = DEFAULT_SCENE;
const PHONE_W = 540; // a portrait Detection_Picture
const PHONE_H = 960;

/** The Scene_Fingerprint the screen would send for a texture, after packing and unpacking. */
function fingerprintOf(texture) {
  const scene = createPictureTrackingApp({ texture });
  const { width, height } = pt.fingerprintRenderSize(W, H);
  return { scene, fp: pt.unpackFingerprint(pt.packFingerprint(pt.computeFingerprint(scene.paint(width, height), width, height, { width: W, height: H }))) };
}
const rich = fingerprintOf('rich');
const SCENE_PIXELS = rich.scene.paint(W, H);

/** RMS distance in picture pixels between the scene corners mapped by two Homographies (the Tracking_Error). */
function trackingError(Ha, Hb) {
  let sum = 0;
  for (const p of [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }]) {
    const a = mapPoint(Ha, p);
    const b = mapPoint(Hb, p);
    sum += (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  }
  return Math.sqrt(sum / 4);
}

/** A phone view of the screen, and the view of the frame before it (slightly moved). */
function genViews(rng) {
  const view = {
    x: float(rng, -0.08, 0.08), y: float(rng, -0.06, 0.06), distance: float(rng, 0.9, 1.7),
    yaw: float(rng, -0.35, 0.35), pitch: float(rng, -0.3, 0.3), roll: float(rng, -0.35, 0.35),
  };
  const before = { ...view, x: view.x + float(rng, -0.008, 0.008), yaw: view.yaw + float(rng, -0.015, 0.015), roll: view.roll + float(rng, -0.01, 0.01) };
  return { view, before };
}

function cameraFrame(view, pixels = SCENE_PIXELS) {
  const Htrue = viewHomography(view, W, H, PHONE_W, PHONE_H);
  const { gray } = renderFrame({ scenePixels: pixels, sceneW: W, sceneH: H, H: Htrue, width: PHONE_W, height: PHONE_H, outside: 70, samples: 2 });
  return { gray, Htrue };
}

function assertTracked(result, Htrue, label) {
  assert.equal(result.available, true, `${label}: ${result.reason}`);
  const error = trackingError(result.H, Htrue);
  assert.ok(error <= 2.0, `${label}: Tracking_Error ${error.toFixed(3)} px RMS`);
  assert.ok(result.inliers >= pt.MIN_INLIERS, `${label}: ${result.inliers} inliers`);
  assert.ok(result.medianError <= 1.2, `${label}: median Reprojection_Error ${result.medianError.toFixed(3)} px`);
}

test('Property 23: Picture_Tracking recovers the perspective from textured frames, by First_Search and by the tracking path', async () => {
  const tracker = pt.createPictureTracker();
  await forAll(2301, genViews, 100, ({ view, before }) => {
    const { gray, Htrue } = cameraFrame(view);
    const searched = tracker.track(gray, PHONE_W, PHONE_H, rich.fp, null);
    assert.equal(searched.mode, 'search');
    assertTracked(searched, Htrue, 'First_Search');
    const tracked = tracker.track(gray, PHONE_W, PHONE_H, rich.fp, viewHomography(before, W, H, PHONE_W, PHONE_H));
    assert.equal(tracked.mode, 'track');
    assertTracked(tracked, Htrue, 'tracking path');
  });
});

test('trackPicture: a frame where the screen is not in view gives no Homography', () => {
  const blank = new Uint8Array(PHONE_W * PHONE_H).fill(90);
  const result = pt.trackPicture(blank, PHONE_W, PHONE_H, rich.fp, null);
  assert.deepEqual([result.available, result.reason, result.H], [false, 'not-found', null]);
  // Another scene than the fingerprint's is not found either.
  const other = createPictureTrackingApp({ texture: 'other' }).paint(W, H);
  const { gray } = cameraFrame({ x: 0, y: 0, distance: 1.25, yaw: 0, pitch: 0, roll: 0 }, other);
  assert.equal(pt.trackPicture(gray, PHONE_W, PHONE_H, rich.fp, null).available, false);
});

test('a scene with too little texture gives Picture_Tracking as unavailable', () => {
  const flat = fingerprintOf('flat');
  assert.ok(flat.fp.count < pt.MIN_KEYPOINTS, `${flat.fp.count} Keypoints`);
  const { gray, Htrue } = cameraFrame({ x: 0, y: 0, distance: 1.25, yaw: 0.1, pitch: 0, roll: 0 }, flat.scene.paint(W, H));
  for (const prior of [null, Htrue]) {
    const result = pt.trackPicture(gray, PHONE_W, PHONE_H, flat.fp, prior);
    assert.deepEqual([result.available, result.reason, result.H], [false, 'too-little-texture', null]);
  }
});
