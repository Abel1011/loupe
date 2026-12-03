// Picture_Tracking timing on 540×960 Detection_Pictures in Node (design
// Adjustment 14): 5 warm-up runs, then the median of 31 timed runs.
//   - tracking path (previous Homography available): median ≤ 17 ms per frame
//   - First_Search (no previous Homography): median < 85 ms
// The frames are Simulated_Camera views of the textured Test_App scene along
// a slow sweep, rendered before any timing starts. Only the tracking call is
// timed. Silent on success; a failure names the measured times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic, renderFrame, viewHomography, DEFAULT_SCENE } from '../../lib/index.js';
import { createPictureTrackingApp } from '../apps/picture-tracking-app.js';

const pt = await loadFeatureLogic('picture-tracking');
const { width: W, height: H } = DEFAULT_SCENE;
const PHONE_W = 540;
const PHONE_H = 960;
const WARM_UP = 5;
const RUNS = 31;

const scene = createPictureTrackingApp();
const size = pt.fingerprintRenderSize(W, H);
const fp = pt.unpackFingerprint(pt.packFingerprint(pt.computeFingerprint(scene.paint(size.width, size.height), size.width, size.height, { width: W, height: H })));
const pixels = scene.paint(W, H);

// A slow sweep: the phone turns and moves a little from frame to frame.
const views = Array.from({ length: WARM_UP + RUNS + 1 }, (_, k) => {
  const t = k / (WARM_UP + RUNS);
  return { x: -0.04 + 0.08 * t, y: 0.02 * Math.sin(6 * t), distance: 1.15 + 0.25 * t, yaw: -0.25 + 0.5 * t, pitch: 0.15 * Math.sin(4 * t), roll: -0.15 + 0.3 * t };
});
const frames = views.map((view) => {
  const Htrue = viewHomography(view, W, H, PHONE_W, PHONE_H);
  return { Htrue, gray: renderFrame({ scenePixels: pixels, sceneW: W, sceneH: H, H: Htrue, width: PHONE_W, height: PHONE_H, outside: 70, samples: 2 }).gray };
});

const median = (values) => {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Runs `step(frameIndex)` for the warm-ups and the timed runs; returns the timed durations in ms. */
function measure(step) {
  const times = [];
  for (let k = 1; k <= WARM_UP + RUNS; k++) {
    const t0 = performance.now();
    const ok = step(k);
    const t = performance.now() - t0;
    assert.ok(ok, `frame ${k}: Picture_Tracking found the screen`);
    if (k > WARM_UP) times.push(t);
  }
  return times;
}

test('Picture_Tracking with the previous Homography takes at most 17 ms median per 540×960 frame', () => {
  const tracker = pt.createPictureTracker();
  let previous = frames[0].Htrue;
  const times = measure((k) => {
    const result = tracker.track(frames[k].gray, PHONE_W, PHONE_H, fp, previous);
    previous = result.H;
    return result.available && result.mode === 'track';
  });
  const m = median(times);
  assert.ok(m <= 17, `tracking path: median ${m.toFixed(2)} ms (min ${Math.min(...times).toFixed(2)}, max ${Math.max(...times).toFixed(2)}) over ${times.length} runs`);
});

test('the First_Search takes under 85 ms median per 540×960 frame', () => {
  const tracker = pt.createPictureTracker();
  const times = measure((k) => {
    const result = tracker.track(frames[k].gray, PHONE_W, PHONE_H, fp, null);
    return result.available && result.mode === 'search';
  });
  const m = median(times);
  assert.ok(m < 85, `First_Search: median ${m.toFixed(2)} ms (min ${Math.min(...times).toFixed(2)}, max ${Math.max(...times).toFixed(2)}) over ${times.length} runs`);
});
