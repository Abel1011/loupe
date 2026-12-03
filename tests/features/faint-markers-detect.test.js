// faint-markers on plain Simulated_Camera frames: Markers drawn at a
// Faint_Contrast of 32 gray levels, read by the Detector with the Detector
// options the Feature sets, keep the Tracking_Error within 1.0 px RMS
// (Req 15.10).
//
// The frames are rendered the way the Simulated_Camera renders them
// (lib/sim/simulated-camera.js): 2 x 2 samples per pixel, and gray 70 where
// the camera sees past the screen. The scene comes from the Feature's own
// logic (renderFaintScene), with the rest of the scene in the light colour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadFeatureLogic, renderFrame, detectMarkers, buildMarkerFrame, blockIds, markerSize, markerCornerPairs, solveHomography, mapPoint, BLOCK_COUNT,
} from '../../lib/index.js';
import { createRng, int, bool, homography } from '../rng.js';

const fm = await loadFeatureLogic('faint-markers');

const W = 1920;
const H = 1080;
const VIEWS = 12;
const SIM_OUTSIDE = 70; // what the Simulated_Camera sees past the screen
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];

/** Tracking_Error: RMS distance in picture pixels between the scene corners mapped by the two homographies. */
function trackingError(Hest, Htrue) {
  let sum = 0;
  for (const c of CORNERS) {
    const a = mapPoint(Hest, c);
    const b = mapPoint(Htrue, c);
    sum += (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  }
  return Math.sqrt(sum / CORNERS.length);
}

/** Views like a phone held at the screen: landscape or portrait, perspective and roll. */
function views(seed) {
  const rng = createRng(seed);
  return Array.from({ length: VIEWS }, () => {
    const landscape = bool(rng);
    const width = landscape ? 960 : 540;
    const height = landscape ? 540 : 960;
    const block = int(rng, 0, BLOCK_COUNT - 1);
    const { H: Hm } = homography(rng, {
      sceneW: W, sceneH: H, width, height, solve: solveHomography,
      fill: landscape ? [0.6, 0.95] : [0.85, 1.0], tilt: 0.06, roll: 0.25,
    });
    return { width, height, block, Hm };
  });
}

test('faint-markers: plain Simulated_Camera frames at a Faint_Contrast of 32 are read within 1.0 px RMS', () => {
  const colors = { dark: '#a8a8a8', light: '#c8c8c8' };
  assert.equal(fm.checkFaintColors(colors.dark, colors.light).contrast, 32);
  const options = fm.faintDetectorOptions();
  const scenes = new Map();
  const results = views(26003).map(({ width, height, block, Hm }) => {
    if (!scenes.has(block)) scenes.set(block, fm.renderFaintScene(W, H, block, colors));
    const frame = renderFrame({ scenePixels: scenes.get(block).pixels, sceneW: W, sceneH: H, H: Hm, width, height, outside: SIM_OUTSIDE, samples: 2 });
    const found = detectMarkers(frame.gray, width, height, blockIds(block), options);
    if (found.length < 4) return { found: found.length, error: null };
    const solved = solveHomography(markerCornerPairs(found, buildMarkerFrame(W, H, block, undefined, markerSize(W, H))));
    return { found: found.length, error: solved.ok ? trackingError(solved.H, Hm) : null };
  });
  const summary = results.map((r) => `${r.found} Markers, ${r.error === null ? 'no Homography' : `${r.error.toFixed(3)} px`}`).join('; ');
  for (const r of results) {
    assert.ok(r.found >= 4 && r.error !== null, `the Markers are found in every view (${summary})`);
    assert.ok(r.error <= 1.0, `Tracking_Error within 1.0 px RMS in every view (${summary})`);
  }
});
