// faint-markers in the Simulator with the Realistic_Camera on (the `realistic`
// URL parameter): the faint-markers Test_App at a Faint_Contrast of 32 and of
// 36 gray levels, and the lens finds the Markers with `trackingError()` on the
// Simulator handle within 1.5 px RMS (Req 15.12, 21.8).
//
// The Simulator runs in a fake page against the real Server, and its lens
// loads the real faint-markers Feature (the Detector options). The fake screen
// canvas is blank, so a small stand-in draws into each camera frame what the
// screen shows: the Feature's faint Marker scene in the App's colours, seen
// through the frame's True_Pose, with gray 70 past the screen like the
// Simulated_Camera. The real realistic-camera Feature then adds blur, noise
// and vignette, as in tests/features/realistic-camera-sim.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { startSimulator, blockIndexForScreen, renderFrame, loadFeatureLogic, multiply3, DEFAULT_SCENE } from '../../lib/index.js';
import * as realisticCamera from '../../lib/features/realistic-camera/index.js';
import { faintMarkersApp } from '../apps/faint-markers-app.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow, createFakeDocument } from '../fake-dom.js';
import { windowSetup } from './faint-window.js';

const fm = await loadFeatureLogic('faint-markers');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP = '/tests/apps/faint-markers-app.js';
const { width: W, height: H } = DEFAULT_SCENE;
const FRAMES = 20;
// The screen canvas of the fake page is 1920 x 1080: the strip and the Markers along its edges, the scene inside.
const CANVAS_W = 1920;
const CANVAS_H = 1080;
// The Realistic_Camera's blur and noise cost faint Markers a few pixels of range, so these views
// use one Marker_Size step (x1.2), the first growth the marker-size Feature makes for a blind phone.
const frame = windowSetup(W, H, CANVAS_W, CANVAS_H, { scale: 1.2 });
const { fit } = frame.geo;
let server;

before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

/** A stand-in Simulator Feature: replaces each frame with the faint screen picture (strip, Markers) through the frame's True_Pose. */
function faintScreenFilter(context, scenePixels) {
  // Window pixels -> scene units, then the True_Pose's scene -> picture homography.
  const toScene = [1 / fit.scale, 0, -fit.offsetX / fit.scale, 0, 1 / fit.scale, -fit.offsetY / fit.scale, 0, 0, 1];
  return context.addFrameFilter(({ width, height, truePose }) => {
    if (!truePose?.H) return undefined;
    return renderFrame({ scenePixels, sceneW: CANVAS_W, sceneH: CANVAS_H, H: multiply3(truePose.H, toScene), width, height, outside: 70, samples: 2 }).gray;
  });
}

async function openSimulator(room, options) {
  const app = faintMarkersApp(options);
  const colors = fm.faintColors(options, app.screen.background);
  const screen = await host(server, room);
  const { win, doc } = createFakeWindow();
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  const inner = createFakeDocument();
  inner.body.dataset.room = room;
  const canvas = inner.createElement('canvas');
  canvas.className = 'loupe-screen-canvas';
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  canvas.dataset.scene = `${W} ${H} ${fit.scale} ${fit.offsetX} ${fit.offsetY}`;
  inner.body.appendChild(canvas);
  win.iframeDocument = inner;

  // What the screen announces: the Marker size, the window rectangle (the strip's outer edge) in scene units, and the deeper faint strip.
  screen.client.send({ t: 'all', channel: 'loupe:phone', retain: 'marker-frame', body: { size: frame.geo.size, seq: 1, win: frame.geo.win, faint: true } });
  const scene = fm.renderFaintScene(CANVAS_W, CANVAS_H, blockIndexForScreen(screen.number), { ...colors, size: frame.geo.sizePx });
  // The lens imports the Test_App with the asked colours; anything else comes from the project.
  const importModule = (url) => (new URL(url).pathname === APP
    ? Promise.resolve({ default: app })
    : import(pathToFileURL(path.join(ROOT, new URL(url).pathname)).href));
  const sim = await startSimulator({
    root, app: APP, location, search: new URLSearchParams('realistic'), importModule,
    importFeature: async () => ({
      start(context, opts) {
        const removeFilter = faintScreenFilter(context, scene.pixels);
        const real = realisticCamera.start(context, opts);
        return { api: real.api, stop: () => { real.stop(); removeFilter(); } };
      },
    }),
  });
  assert.equal(sim.ok, true, sim.error);
  await until(() => sim.lens.block !== null, 2000, 'the lens hears which screen it looks at');
  let clock = 0;
  const frames = (n) => {
    for (let i = 0; i < n; i++) {
      win.runFrames(1, clock);
      clock += 33;
    }
  };
  const close = async () => {
    sim.stop();
    await screen.client.close();
  };
  return { sim, win, root, frames, close };
}

for (const [contrast, options] of [[32, { dark: '#10141c', light: '#30343c' }], [36, {}]]) {
  test(`faint-markers: the realistic Simulator at a Faint_Contrast of ${contrast}: the lens finds the Markers within 1.5 px RMS`, async () => {
    const s = await openSimulator(`faint-sim-${process.pid}-${contrast}`, options);
    try {
      assert.equal(s.sim.realistic, true, 'the `realistic` URL parameter turned the Realistic_Camera on');
      assert.deepEqual(s.sim.features['realistic-camera'].get(), { blur: 1, noise: 6, vignette: 0.3, seed: 1 });
      const api = s.sim.lens.features['faint-markers'];
      assert.equal(api.contrast, contrast, 'the lens runs faint-markers with the App colours');
      assert.deepEqual({ ...api.detectorOptions }, { minContrast: 15, minEdgeContrast: 8, offset: 7 });
      const errors = [];
      for (let i = 0; i < FRAMES; i++) {
        s.frames(1);
        errors.push(s.sim.trackingError());
      }
      const shown = errors.map((e) => (e === null ? 'none' : e.toFixed(3))).join(', ');
      const last = errors.slice(-10);
      assert.ok(last.every((e) => typeof e === 'number'), `the lens finds the Markers (Tracking_Error per frame: ${shown})`);
      assert.ok(last.every((e) => e <= 1.5), `Tracking_Error within 1.5 px RMS (per frame: ${shown})`);
    } finally {
      await s.close();
    }
    assert.equal(s.sim.camera.filterCount, 0, 'stopping removes the filters');
    assert.deepEqual(s.root.children, [], 'every element is removed');
  });
}
