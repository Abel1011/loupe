// realistic-camera in the Simulator: the real Feature, started by the
// `realistic` URL parameter and by the Realistic_Camera control, driven the
// way a person drives it. The Simulator runs in a fake page against the real
// Server. The fake screen canvas is blank, so a small stand-in Feature draws
// the Marker scene into each frame first (tests/features/sim-filter-feature.js);
// the real realistic-camera Feature then adds blur, noise and vignette.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { startSimulator, blockIndexForScreen } from '../../lib/index.js';
import * as realisticCamera from '../../lib/features/realistic-camera/index.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow, createFakeDocument } from '../fake-dom.js';
import { createSimFilterFeature } from './sim-filter-feature.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const APP = '/tests/apps/counter-app.js';
let server;

before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

const importFromProject = (url) => import(pathToFileURL(path.join(ROOT, new URL(url).pathname)).href);

async function openSimulator(room, { params = '' } = {}) {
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
  canvas.width = 960;
  canvas.height = 540;
  canvas.dataset.scene = '1920 1080 0.5 0 0';
  inner.body.appendChild(canvas);
  win.iframeDocument = inner;

  // The stand-in draws the Markers; the real Feature adds the camera effects after it.
  const markers = createSimFilterFeature({ block: blockIndexForScreen(screen.number) });
  const started = [];
  const sim = await startSimulator({
    root, app: APP, location, search: new URLSearchParams(params), importModule: importFromProject,
    importFeature: async () => ({
      start(context, options) {
        const a = markers.start(context, {});
        const b = realisticCamera.start(context, options);
        started.push(b.api);
        return { api: b.api, stop: () => { b.stop(); a.stop(); } };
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
  return { sim, root, win, markers, started, frames, close };
}

const control = (root, label) => root.findAll('loupe-sim-control').find((l) => l.textContent === label)?.children[0];
const realisticBox = (root) => {
  const slot = root.findAll('loupe-sim-feature-controls')[0];
  const siblings = slot.parentNode.children;
  return siblings[siblings.indexOf(slot) - 1].children[0];
};
const setSlider = (input, value) => {
  input.value = String(value);
  input.fire('input', { type: 'input', target: input });
};

// The last frame a filter would produce, seen through a probing filter added after the Feature's own.
function lastFrame(s) {
  let seen = null;
  const camera = s.sim.camera;
  const remove = camera.addFilter(({ gray }) => {
    seen = gray.slice();
  });
  s.frames(1);
  remove();
  return seen;
}

test('the `realistic` URL parameter turns the effects on, and the lens tracks within 1.5 px RMS', async () => {
  const s = await openSimulator('realistic-param', { params: 'realistic' });
  assert.equal(s.sim.realistic, true);
  assert.equal(realisticBox(s.root).checked, true, 'the control shows it is on');
  assert.equal(s.sim.features['realistic-camera'].state, 'on');
  assert.deepEqual(s.sim.features['realistic-camera'].get(), { blur: 1, noise: 6, vignette: 0.3, seed: 1 }, 'the defaults of the spec');
  s.frames(20);
  const error = s.sim.trackingError();
  assert.equal(typeof error, 'number', 'the lens finds the screen through blur, noise and vignette');
  assert.ok(error <= 1.5, `Tracking_Error ${error} px is within 1.5 px RMS`);
  await s.close();
});

test('with a slow import, window.loupeSim appears only once the realistic Feature has started', async () => {
  const room = 'realistic-slow';
  const screen = await host(server, room);
  const { win, doc } = createFakeWindow();
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  const inner = createFakeDocument();
  inner.body.dataset.room = room;
  win.iframeDocument = inner;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const pending = startSimulator({
    root, app: APP, location, search: new URLSearchParams('realistic&test'), importModule: importFromProject,
    importFeature: async () => {
      await gate;
      return realisticCamera;
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(win.loupeSim, undefined, 'the handle is not published while the Feature is still loading');
  release();
  const sim = await pending;
  assert.equal(sim.ok, true, sim.error);
  assert.equal(win.loupeSim, sim, 'published when ready');
  assert.equal(win.loupeSim.realistic, true);
  assert.equal(win.loupeSim.features['realistic-camera'].state, 'on');
  assert.ok(win.loupeSim.results.some((r) => r.name === 'realistic-camera' && r.ok));
  assert.equal(win.loupeSim.camera.filterCount, 1);
  sim.stop();
  await screen.client.close();
});

test('the Realistic_Camera control turns the effects on and off', async () => {
  const s = await openSimulator('realistic-toggle');
  assert.equal(s.sim.realistic, false);
  assert.equal(s.started.length, 0);
  const box = realisticBox(s.root);
  box.checked = true;
  box.fire('change', { type: 'change', target: box });
  await s.sim.setRealistic(true);
  assert.equal(s.started.length, 1);
  const labels = s.root.findAll('loupe-sim-control').map((l) => l.textContent);
  for (const label of ['Blur (px)', 'Noise (levels)', 'Vignette (corner darkening)']) assert.ok(labels.includes(label), `${label} has a control`);
  await s.sim.setRealistic(false);
  assert.equal(s.root.findAll('loupe-sim-feature-controls')[0].children.length, 0, 'turning it off removes the controls');
  await s.close();
});

test('the controls change the effects: noise, blur and vignette each change the frame', async () => {
  const s = await openSimulator('realistic-controls', { params: 'realistic' });
  s.frames(3);
  const base = lastFrame(s);
  const w = 540;

  // Noise 0 and vignette 0 and blur 0: the frame is the plain Marker picture.
  setSlider(control(s.root, 'Noise (levels)'), 0);
  setSlider(control(s.root, 'Blur (px)'), 0);
  setSlider(control(s.root, 'Vignette (corner darkening)'), 0);
  assert.deepEqual(s.sim.features['realistic-camera'].get(), { blur: 0, noise: 0, vignette: 0, seed: 1 });
  const plain = lastFrame(s);
  assert.notDeepEqual(plain, base, 'the effects change the frame');

  setSlider(control(s.root, 'Noise (levels)'), 10);
  const noisy = lastFrame(s);
  assert.notDeepEqual(noisy, plain);
  setSlider(control(s.root, 'Noise (levels)'), 0);
  setSlider(control(s.root, 'Vignette (corner darkening)'), 0.6);
  const dark = lastFrame(s);
  const corner = (g) => g[1 * w + 1];
  assert.ok(corner(dark) < corner(plain), 'the vignette darkens the corner');
  setSlider(control(s.root, 'Vignette (corner darkening)'), 0);
  setSlider(control(s.root, 'Blur (px)'), 3);
  assert.notDeepEqual(lastFrame(s), plain, 'blur changes the frame');
  await s.close();
});

test('the same seed, view and scene give the same frame; another seed gives another', async () => {
  const s = await openSimulator('realistic-seed', { params: 'realistic' });
  s.frames(3);
  const a = lastFrame(s);
  const b = lastFrame(s);
  assert.deepEqual(a, b, 'the same view twice: the same frame');
  s.sim.features['realistic-camera'].set({ seed: 2 });
  assert.notDeepEqual(lastFrame(s), a, 'another seed: another frame');
  s.sim.features['realistic-camera'].set({ seed: 1 });
  assert.deepEqual(lastFrame(s), a, 'the first seed again: the first frame');
  assert.throws(() => s.sim.features['realistic-camera'].set({ blur: 99 }), /blur/);
  await s.close();
});

test('cleanup: stopping the Simulator removes the filter and the controls', async () => {
  const s = await openSimulator('realistic-stop', { params: 'realistic' });
  s.frames(2);
  await s.close();
  assert.equal(s.sim.camera.filterCount, 0);
  assert.deepEqual(s.markers.live, { filters: 0, controls: 0 });
  assert.deepEqual(s.root.children, [], 'every element is removed');
  assert.equal(s.win.pendingFrames, 0);
  assert.equal(s.win.listenerCount, 0);
});
