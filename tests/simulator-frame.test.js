// The Simulator with the Marker frame around the whole window: the Markers lie in
// the strip outside the scene, and the lens still maps the scene exactly, so
// `trackingError()` on the Simulator handle stays small for the counter app.
//
// The Simulator runs in a fake page against the real Server. The fake screen
// canvas is blank, so a small stand-in draws into each camera frame what the
// screen shows: the strip, the Markers in black and white and the scene, as laid
// out by the library's own geometry (frameGeometry), seen through the frame's
// True_Pose. It is the pattern of tests/features/faint-markers-sim.test.js
// without the faint colours and without camera effects.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { startSimulator, blockIndexForScreen, renderFrame, loadFeatureLogic, multiply3, DEFAULT_SCENE } from '../lib/index.js';
import { startTestServer, host, until } from './helpers.js';
import { createFakeWindow, createFakeDocument } from './fake-dom.js';
import { windowSetup } from './features/faint-window.js';

const fm = await loadFeatureLogic('faint-markers');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = '/tests/apps/counter-app.js';
const { width: W, height: H } = DEFAULT_SCENE;
const FRAMES = 20;
let server;

before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

/** A stand-in Simulator Feature: replaces each frame with the screen picture through the frame's True_Pose. */
function screenFilter(context, pixels, canvasW, canvasH, fit) {
  // Canvas pixels -> scene units, then the True_Pose's scene -> picture homography.
  const toScene = [1 / fit.scale, 0, -fit.offsetX / fit.scale, 0, 1 / fit.scale, -fit.offsetY / fit.scale, 0, 0, 1];
  return context.addFrameFilter(({ width, height, truePose }) => {
    if (!truePose?.H) return undefined;
    return renderFrame({ scenePixels: pixels, sceneW: canvasW, sceneH: canvasH, H: multiply3(truePose.H, toScene), width, height, outside: 70, samples: 2 }).gray;
  });
}

async function openSimulator(room, canvasW, canvasH) {
  const frame = windowSetup(W, H, canvasW, canvasH, { faint: false });
  const { fit } = frame.geo;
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
  canvas.width = canvasW;
  canvas.height = canvasH;
  // What the screen page writes: the scene's place in its canvas.
  canvas.dataset.scene = `${W} ${H} ${fit.scale} ${fit.offsetX} ${fit.offsetY}`;
  inner.body.appendChild(canvas);
  win.iframeDocument = inner;
  // What the screen announces to the phones.
  screen.client.send({ t: 'all', channel: 'loupe:phone', retain: 'marker-frame', body: { size: frame.geo.size, seq: 1, win: frame.geo.win } });
  const { pixels } = fm.renderFaintScene(canvasW, canvasH, blockIndexForScreen(screen.number), {
    dark: '#000', light: '#fff', background: 150, size: frame.geo.sizePx, faint: false,
  });
  const importModule = (url) => import(pathToFileURL(path.join(ROOT, new URL(url).pathname)).href);
  const sim = await startSimulator({
    root, app: APP, location, search: new URLSearchParams('realistic'), importModule,
    importFeature: async () => ({
      start(context) {
        const removeFilter = screenFilter(context, pixels, canvasW, canvasH, fit);
        return { api: {}, stop: removeFilter };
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
  return { sim, frames, close };
}

for (const [canvasW, canvasH] of [[960, 540], [600, 800], [1200, 500]]) {
  test(`simulator: with the frame around a ${canvasW}x${canvasH} window the lens maps the scene within 1.0 px RMS`, async () => {
    const s = await openSimulator(`sim-frame-${process.pid}-${canvasW}x${canvasH}`, canvasW, canvasH);
    try {
      const errors = [];
      for (let i = 0; i < FRAMES; i++) {
        s.frames(1);
        errors.push(s.sim.trackingError());
      }
      const shown = errors.map((e) => (e === null ? 'none' : e.toFixed(3))).join(', ');
      const last = errors.slice(-10);
      assert.ok(last.every((e) => typeof e === 'number'), `the lens finds the Markers (Tracking_Error per frame: ${shown})`);
      assert.ok(last.every((e) => e <= 1.0), `Tracking_Error within 1.0 px RMS (per frame: ${shown})`);
    } finally {
      await s.close();
    }
  });
}
