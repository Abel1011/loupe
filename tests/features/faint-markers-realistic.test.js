// faint-markers through the Realistic_Camera: Markers at a Faint_Contrast of
// 32 and of 36 gray levels, seen through blur (sigma 1.0 px), noise (sigma 6
// levels) and a 30% vignette, are read with the Feature's Detector options
// and keep the Tracking_Error within 1.5 px RMS (Req 15.12).
//
// The effects are the Realistic_Camera's own, reached the way another
// Feature reaches them: loadFeatureLogic('realistic-camera'). The frames are
// rendered the way the Simulated_Camera renders them (2 x 2 samples, gray 70
// past the screen), with the noise seeded so a failure can be replayed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadFeatureLogic, renderFrame, detectMarkers, blockIds, markerCornerPairs, solveHomography, BLOCK_COUNT,
} from '../../lib/index.js';
import { createRng, int, bool, homography } from '../rng.js';
import { windowSetup } from './faint-window.js';

const fm = await loadFeatureLogic('faint-markers');
const camera = await loadFeatureLogic('realistic-camera');

// The window is the screen canvas: the strip and the Markers along its edges, the 1920 x 1080 scene inside.
const W = 1920;
const H = 1080;
// The Realistic_Camera's blur and noise cost faint Markers a few pixels of range, so these views
// use one Marker_Size step (x1.2), the first growth the marker-size Feature makes for a blind phone.
const win = windowSetup(W, H, 1920, 1080, { scale: 1.2 });
const VIEWS = 12;
const SIM_OUTSIDE = 70; // what the Simulated_Camera sees past the screen
const EFFECTS = { blur: 1.0, noise: 6, vignette: 0.3 };
function views(seed) {
  const rng = createRng(seed);
  return Array.from({ length: VIEWS }, () => {
    const landscape = bool(rng);
    const width = landscape ? 960 : 540;
    const height = landscape ? 540 : 960;
    const block = int(rng, 0, BLOCK_COUNT - 1);
    const { H: Hm } = homography(rng, {
      sceneW: win.winW, sceneH: win.winH, width, height, solve: solveHomography,
      fill: landscape ? [0.6, 0.95] : [0.85, 1.0], tilt: 0.06, roll: 0.25,
    });
    return { width, height, block, Hm, seed: int(rng, 0, 1e9) };
  });
}

for (const [contrast, colors] of [[32, { dark: '#10141c', light: '#30343c' }], [36, fm.FAINT_DEFAULT_COLORS]]) {
  test(`faint-markers: Realistic_Camera frames at a Faint_Contrast of ${contrast} are read within 1.5 px RMS`, () => {
    assert.equal(fm.checkFaintColors(colors.dark, colors.light).contrast, contrast);
    const options = fm.faintDetectorOptions();
    const scenes = new Map();
    const results = views(26004 + contrast).map(({ width, height, block, Hm, seed }) => {
      if (!scenes.has(block)) scenes.set(block, fm.renderFaintScene(win.winW, win.winH, block, { ...colors, size: win.geo.sizePx }));
      const frame = renderFrame({ scenePixels: scenes.get(block).pixels, sceneW: win.winW, sceneH: win.winH, H: Hm, width, height, outside: SIM_OUTSIDE, samples: 2 });
      const gray = camera.applyRealisticEffects(frame.gray, width, height, { ...EFFECTS, seed });
      const found = detectMarkers(gray, width, height, blockIds(block), options);
      if (found.length < 4) return { found: found.length, error: null };
      const solved = solveHomography(markerCornerPairs(found, win.markers(block)));
      return { found: found.length, error: solved.ok ? win.trackingError(solved.H, Hm) : null };
    });
    const summary = results.map((r) => `${r.found} Markers, ${r.error === null ? 'no Homography' : `${r.error.toFixed(3)} px`}`).join('; ');
    for (const r of results) {
      assert.ok(r.found >= 4 && r.error !== null, `the Markers are found in every view (${summary})`);
      assert.ok(r.error <= 1.5, `Tracking_Error within 1.5 px RMS in every view (${summary})`);
    }
  });
}
