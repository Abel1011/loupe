// Simulator hooks: what a Simulator Feature (such as realistic-camera) gets
// from the Simulator, checked through the Simulator handle, its controls and
// the lens it runs. The Simulator runs in a fake page against the real
// Server; the screen page in its iframe is a fake canvas with the scene
// placement the real Screen_Page writes, and a test Feature
// (tests/features/sim-filter-feature.js) stands in for realistic-camera.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { startSimulator, blockIndexForScreen, viewHomography, mapPoint } from '../lib/index.js';
import { startTestServer, host, until } from './helpers.js';
import { createFakeWindow, createFakeDocument } from './fake-dom.js';
import { createSimFilterFeature, SLIDER, CHECKBOX } from './features/sim-filter-feature.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = '/tests/apps/counter-app.js'; // scene 1920 x 1080
const SCENE = { width: 1920, height: 1080 };
let server;

before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

const importFromProject = (url) => import(pathToFileURL(path.join(ROOT, new URL(url).pathname)).href);

/**
 * Hosts a room and opens the Simulator on it in a fake page. The screen
 * canvas is 960 x 540 with the scene drawn at half size, as the Screen_Page
 * reports it in data-scene.
 */
async function openSimulator(room, { params = '', feature = null } = {}) {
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
  canvas.dataset.scene = `${SCENE.width} ${SCENE.height} 0.5 0 0`;
  inner.body.appendChild(canvas);
  win.iframeDocument = inner;
  const block = blockIndexForScreen(screen.number);
  const testFeature = feature ?? createSimFilterFeature({ block });
  const imported = [];
  const sim = await startSimulator({
    root, app: APP, location, search: new URLSearchParams(params), importModule: importFromProject,
    importFeature: async (name) => {
      imported.push(name);
      return testFeature;
    },
  });
  assert.equal(sim.ok, true, sim.error);
  await until(() => sim.lens.block !== null, 2000, 'the lens hears which screen it looks at');
  let clock = 0;
  // Animation frames 33 ms apart, as a person's browser would run them.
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
  return { sim, win, root, feature: testFeature, imported, frames, close };
}

// The Simulator's controls, found the way a person finds them: by their label.
const slider = (root, label) => root.findAll('loupe-sim-control').find((l) => l.textContent === label)?.children[0];
const featureControls = (root) => root.findAll('loupe-sim-feature-controls')[0];
function realisticBox(root) {
  const slot = featureControls(root);
  const siblings = slot.parentNode.children;
  return siblings[siblings.indexOf(slot) - 1].children[0];
}
const metric = (sim, name) => sim.lens.metrics.entries().find((e) => e.name === name);

test('a person turns the Realistic_Camera on: its frame filter runs before the lens analyses each frame', async () => {
  const s = await openSimulator('hooks-filter');
  // Without the filter the fake screen canvas is blank: nothing to track.
  s.frames(5);
  assert.equal(s.sim.realistic, false);
  assert.equal(s.sim.trackingError(), null, 'no Tracking_Error while the lens finds no screen');
  assert.equal(s.imported.length, 0, 'no Simulator Feature is loaded before it is turned on');

  const box = realisticBox(s.root);
  box.checked = true;
  box.fire('change', { type: 'change', target: box });
  await s.sim.setRealistic(true); // waits for the Feature the control started
  assert.equal(s.sim.realistic, true);
  assert.deepEqual(s.imported, ['realistic-camera']);
  assert.deepEqual(s.sim.results.map((r) => [r.name, r.ok]), [['realistic-camera', true]]);
  assert.equal(s.sim.features['realistic-camera'].state, 'on', 'its Feature_Api is on the handle');
  const run = s.feature.runs[0];
  assert.equal(run.context.page, 'simulator');
  assert.equal(run.context.sensors, s.sim.sensors, 'the Feature reads the same Sensor_Source as the lens');
  assert.equal(run.context.metrics, s.sim.lens.metrics, 'the Feature writes to the lens Metrics_Store');

  // The filter draws the Markers into each frame, and the lens finds them.
  s.frames(12);
  assert.ok(run.frames.length >= 10, 'the filter sees every frame');
  assert.equal(run.frames[0].length, 540 * 960, 'the filter gets the whole gray frame');
  const error = s.sim.trackingError();
  assert.equal(typeof error, 'number', 'the lens tracks the frames the filter changed');
  assert.ok(error < 1.5, `Tracking_Error ${error} px is within 1.5 px RMS`);

  // Off again: the filter and its controls go, and the frames are blank again.
  await s.sim.setRealistic(false);
  assert.equal(s.feature.live.filters, 0);
  assert.equal(s.sim.camera.filterCount, 0);
  assert.equal(box.checked, false, 'the control shows it is off');
  const seen = run.frames.length;
  s.frames(3);
  assert.equal(run.frames.length, seen, 'a removed filter sees no more frames');
  await s.close();
});

test('the `realistic` URL parameter starts realistic-camera at load through importFeature', async () => {
  const s = await openSimulator('hooks-param', { params: 'realistic' });
  assert.equal(s.sim.realistic, true, 'on at load');
  assert.deepEqual(s.imported, ['realistic-camera']);
  assert.equal(s.feature.runs.length, 1);
  assert.equal(realisticBox(s.root).checked, true, 'the control shows it is on');
  await s.close();
  assert.equal(s.feature.runs[0].stopped, true, 'stop() stops the Feature');
  assert.deepEqual(s.feature.live, { filters: 0, controls: 0 });
});

test('a Simulator Feature puts its own controls in the control slot, and a person can use them', async () => {
  const s = await openSimulator('hooks-controls', { params: 'realistic' });
  const slot = featureControls(s.root);
  assert.equal(slot.children.length, 2, 'a slider and a checkbox');
  const [sliderLabel, checkLabel] = slot.children;
  assert.equal(sliderLabel.textContent, SLIDER.label);
  const range = sliderLabel.children[0];
  assert.equal(range.type, 'range');
  assert.deepEqual([range.min, range.max, range.step, range.value], [SLIDER.min, SLIDER.max, SLIDER.step, SLIDER.value].map(String));
  const check = checkLabel.children[0];
  assert.equal(check.type, 'checkbox');
  assert.equal(check.checked, CHECKBOX.checked);

  range.value = '0.5';
  range.fire('input', { type: 'input', target: range });
  check.checked = true;
  check.fire('change', { type: 'change', target: check });
  assert.deepEqual(s.feature.runs[0].inputs, [{ label: SLIDER.label, value: 0.5 }, { label: CHECKBOX.label, value: true }]);

  await s.sim.setRealistic(false);
  assert.equal(slot.children.length, 0, 'turning the Feature off removes its controls');
  await s.close();
});

test('every frame has a True_Pose: the filter, the handle and the Feature_Context agree, and it follows the view', async () => {
  const s = await openSimulator('hooks-pose', { params: 'realistic' });
  s.frames(3);
  const run = s.feature.runs[0];
  const first = run.frames.at(-1);
  assert.equal(first.truePose.index, first.index);
  assert.equal(s.sim.truePose(first.index), first.truePose, 'the handle gives the same True_Pose by frame index');
  assert.equal(run.context.truePose(first.index), first.truePose, 'and so does the Feature_Context');
  assert.equal(s.sim.truePose(), first.truePose, 'without an index: the latest frame');
  assert.deepEqual(first.truePose.scene, SCENE);

  // The scene Homography is the view Homography of the 960 x 540 screen picture, with the scene at half size.
  const Hview = viewHomography(s.sim.getView(), 960, 540, 540, 960);
  for (const [u, v] of [[0, 0], [1920, 0], [1920, 1080], [0, 1080], [960, 540]]) {
    const a = mapPoint(first.truePose.H, { x: u, y: v });
    const b = mapPoint(Hview, { x: u / 2, y: v / 2 });
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6, `scene point (${u}, ${v}) lands where the camera draws it`);
  }

  // A person turns the phone: new frames carry the new view, older ones keep theirs.
  const turn = slider(s.root, 'Turn');
  turn.value = '0.3';
  turn.fire('input', { type: 'input', target: turn });
  s.frames(2);
  const next = run.frames.at(-1);
  assert.equal(next.truePose.view.yaw, 0.3);
  assert.equal(next.view.yaw, 0.3, 'the filter is told the view too');
  assert.equal(s.sim.truePose(first.index).view.yaw, 0, 'an older frame keeps its own True_Pose');
  assert.notDeepEqual(next.truePose.H, first.truePose.H);
  await s.close();
});

test('the Tracking_Error is shown, written to the lens Metrics_Store and exposed on the handle', async () => {
  const s = await openSimulator('hooks-error', { params: 'realistic' });
  s.frames(15);
  const error = s.sim.trackingError();
  assert.equal(typeof error, 'number');
  assert.ok(error >= 0 && error < 1.5, `Tracking_Error ${error} px`);
  assert.equal(s.feature.runs[0].context.trackingError(), error, 'the Feature_Context reads the same value');
  const entry = metric(s.sim, 'trackingErrorPx');
  assert.deepEqual(entry, { name: 'trackingErrorPx', value: Math.round(error * 100) / 100, unit: 'px' });
  const shown = s.root.findAll('loupe-sim-truth')[0].textContent;
  assert.match(shown, /^Tracking error: \d+\.\d\d px/);
  assert.ok(Math.abs(Number(shown.match(/([\d.]+) px/)[1]) - error) < 0.05, 'the shown value is the current one');

  // A Feature that reports the pose errors gets them shown next to it.
  s.sim.lens.metrics.set('poseRotationErrorDeg', 0.5, '°');
  s.sim.lens.metrics.set('posePositionError', 0.02, '');
  s.frames(10);
  assert.match(s.root.findAll('loupe-sim-truth')[0].textContent, /Pose error: rotation 0\.50°, position 2\.0%/);
  await s.close();
});

test('the Sensor_Source follows the view controls', async () => {
  const s = await openSimulator('hooks-sensors');
  const sensors = s.sim.sensors;
  assert.equal(await sensors.requestMotion(), 'granted');
  const orientation = [];
  const motion = [];
  const offs = [sensors.onOrientation((r) => orientation.push(r)), sensors.onMotion((r) => motion.push(r))];
  s.frames(2);
  const still = orientation.at(-1);
  assert.ok(Math.abs(still.beta - 90) < 1e-6, 'held upright facing the screen');
  assert.ok(Math.hypot(motion.at(-1).rotationRate.alpha, motion.at(-1).rotationRate.beta, motion.at(-1).rotationRate.gamma) < 1e-6, 'a still phone does not turn');

  // A person turns the phone 0.3 rad with the Turn control.
  const turn = slider(s.root, 'Turn');
  turn.value = '0.3';
  turn.fire('input', { type: 'input', target: turn });
  s.frames(1);
  const turned = orientation.at(-1);
  const deg = 0.3 * (180 / Math.PI);
  const dAlpha = Math.abs((((turned.alpha - still.alpha) % 360) + 540) % 360 - 180);
  assert.ok(Math.abs(dAlpha - deg) < 0.01, `alpha turns by ${deg.toFixed(2)}°, got ${dAlpha.toFixed(2)}°`);
  const rate = motion.at(-1).rotationRate;
  assert.ok(Math.hypot(rate.alpha, rate.beta, rate.gamma) > 100, 'the turn shows in the rotation rate');
  assert.deepEqual(sensors.read().orientation.alpha, turned.alpha, 'read() gives the reading of the current view');

  for (const off of offs) off();
  assert.equal(sensors.listenerCount, 0);
  await s.close();
});

test('stop() removes the Simulator, its Feature and every listener', async () => {
  const s = await openSimulator('hooks-stop', { params: 'realistic' });
  const sensors = s.sim.sensors;
  await sensors.requestMotion();
  sensors.onOrientation(() => {});
  s.frames(2);
  await s.close();
  assert.equal(s.feature.runs[0].stopped, true);
  assert.deepEqual(s.feature.live, { filters: 0, controls: 0 });
  assert.equal(sensors.listenerCount, 0, 'no sensor subscription is left');
  assert.deepEqual(s.root.children, [], 'every element is removed');
  assert.equal(s.win.pendingFrames, 0, 'no animation frame is scheduled');
  assert.equal(s.win.listenerCount, 0, 'no window listener is left');
});
