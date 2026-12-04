// Simulator developer tools: a second phone in the same room, pose presets,
// wand gesture buttons, a hand that shakes, and "Blow (hold)", used the way a
// person uses them, through the Simulator's controls. The Simulator runs in a
// fake page against the real Server; the screen page in its iframe is a fake
// canvas with the scene placement the real Screen_Page writes. The gestures
// are checked with the wand Feature's own detectors, fed what the lens would
// read: the simulated motion sensors and the Aim_Point of the camera.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { startSimulator, viewHomography, loadFeatureLogic } from '../lib/index.js';
import { VIEW_PRESETS, turnInPlace, viewOutline, DEFAULT_VIEW } from '../lib/sim/simulated-camera.js';
import { createBreathNoise } from '../lib/sim/simulated-sensors.js';
import { invert3, mapPoint } from '../lib/core/geometry/homography.js';
import { createBlowState, detectBlow } from '../lib/core/features/mic/index.js';
import { startTestServer, host, until } from './helpers.js';
import { createFakeWindow, createFakeDocument } from './fake-dom.js';
import { createSimFilterFeature } from './features/sim-filter-feature.js';

const wand = await loadFeatureLogic('wand');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP = '/tests/apps/counter-app.js'; // scene 1920 x 1080
const SCENE = { width: 1920, height: 1080 };
const FRAME_MS = 16;
let server;

before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

const importFromProject = (url) => import(pathToFileURL(path.join(ROOT, new URL(url).pathname)).href);

/** Hosts a room and opens the Simulator on it in a fake page whose screen canvas shows the scene at half size. */
async function openSimulator(room, { microphone, feature = null } = {}) {
  const screen = await host(server, room);
  const { win, doc } = createFakeWindow(microphone ? { microphone } : {});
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
  const sim = await startSimulator({ root, app: APP, location, search: new URLSearchParams(), importModule: importFromProject,
    ...(feature ? { importFeature: async () => feature } : {}),
  });
  assert.equal(sim.ok, true, sim.error);
  let clock = 0;
  const frames = (n, each = () => {}) => {
    for (let i = 0; i < n; i++) {
      win.runFrames(1, clock);
      each(clock);
      clock += FRAME_MS;
    }
  };
  const close = async () => {
    sim.stop();
    await screen.client.close();
  };
  return { sim, win, root, frames, close };
}

// The Simulator's controls, found the way a person finds them: by their label or class.
const slider = (root, label) => root.findAll('loupe-sim-control').find((l) => l.textContent === label)?.children[0];
const byClass = (root, name) => root.findAll(name)[0];
const phoneSelect = (root) => byClass(root, 'loupe-sim-phone-select').children[0];
const gestureButton = (root, name) => root.findAll('loupe-sim-gesture').find((b) => b.dataset.gesture === name);
const presetButton = (root, name) => root.findAll('loupe-sim-preset').find((b) => b.dataset.preset === name);
const setSlider = (input, value) => {
  input.value = String(value);
  input.fire('input', { type: 'input', target: input });
};

/** The scene point the middle of the phone picture looks at, in scene units. */
function aimPoint(view) {
  const back = invert3(viewHomography(view, 960, 540, 540, 960));
  const p = mapPoint(back, { x: 270, y: 480 });
  return { x: p.x * 2, y: p.y * 2 };
}

/** Runs a gesture on the selected phone and returns every wand gesture its sensors and aim show. */
async function runGesture(s, name) {
  const phone = s.sim.selected;
  assert.equal(await phone.sensors.requestMotion(), 'granted');
  const flick = wand.createFlickDetector({ sceneWidth: SCENE.width });
  const twist = wand.createTwistDetector();
  const shake = wand.createShakeDetector();
  const found = [];
  let roll = 0;
  let last = null;
  const off = phone.sensors.onMotion((m) => {
    if (last !== null) roll += (m.rotationRate.alpha * (m.time - last)) / 1000;
    last = m.time;
    for (const g of [twist.push({ t: m.time, angle: roll }), shake.push({ t: m.time, ...m.acceleration })]) if (g) found.push(g);
  });
  s.frames(2);
  gestureButton(s.root, name).click();
  let n = 0;
  s.frames(100, (time) => {
    // The lens analyses about every other animation frame.
    if (n++ % 2) return;
    const g = flick.push({ t: time, ...aimPoint(phone.camera.getView()) });
    if (g) found.push(g);
  });
  off();
  return found.map((g) => (g.direction ? `${g.kind} ${g.direction}` : g.kind));
}

test('"+ Second phone" adds a phone in the same room, and the selector picks the phone the controls drive', async () => {
  const s = await openSimulator('tools-phones');
  const add = byClass(s.root, 'loupe-sim-add-phone');
  assert.equal(add.textContent, '+ Second phone');
  add.click();
  await until(() => s.sim.phones.length === 2, 2000, 'the second phone starts');
  const [one, two] = s.sim.phones;
  await until(() => one.lens.phoneId && two.lens.phoneId, 2000, 'both phones join the room');
  assert.notEqual(one.lens.phoneId, two.lens.phoneId, 'each phone is its own player');
  assert.equal(s.sim.phones[0].camera, s.sim.camera, 'the handle keeps the first phone');
  assert.equal(s.sim.selected, two, 'the new phone is selected');
  assert.equal(phoneSelect(s.root).children.length, 2, 'the selector lists both phones');
  assert.equal(add.textContent, '+ Third phone');

  // The Turn control drives the selected phone only.
  setSlider(slider(s.root, 'Turn'), 0.4);
  assert.equal(two.getView().yaw, 0.4);
  assert.equal(one.getView().yaw, 0);

  // A person picks Phone 1: the controls show its view and drive it.
  const select = phoneSelect(s.root);
  select.value = '0';
  select.fire('change', { type: 'change', target: select });
  assert.equal(s.sim.selected, one);
  assert.equal(slider(s.root, 'Turn').value, '0', 'the control shows the first phone again');
  setSlider(slider(s.root, 'Tilt'), -0.2);
  assert.equal(one.getView().pitch, -0.2);
  assert.equal(two.getView().pitch, 0);
  await s.close();
});

test('the Realistic_Camera filters the frames of every phone, also of a phone added later', async () => {
  const feature = createSimFilterFeature();
  const s = await openSimulator('tools-filters', { feature });
  await s.sim.setRealistic(true);
  await s.sim.addPhone();
  const [one, two] = s.sim.phones;
  assert.equal(one.camera.filterCount, 1);
  assert.equal(two.camera.filterCount, 1, 'the phone added later gets the filter too');
  await s.sim.setRealistic(false);
  assert.equal(one.camera.filterCount, 0);
  assert.equal(two.camera.filterCount, 0, 'turning it off removes the filter from every phone');
  await s.close();
});

test('the pose presets put the selected phone in front, close to a corner, at a steep angle and far', async () => {
  const s = await openSimulator('tools-presets');
  for (const name of ['corner', 'steep', 'far', 'front']) {
    presetButton(s.root, name).click();
    assert.deepEqual(s.sim.getView(), { ...VIEW_PRESETS[name] }, `${name}: the phone takes the preset`);
    assert.equal(slider(s.root, 'Distance').value, String(VIEW_PRESETS[name].distance), `${name}: the controls show it`);
  }
  // Close to a corner looks at the top-left corner of the screen; far sees all of it.
  presetButton(s.root, 'corner').click();
  const corner = s.sim.selected.outline(960, 540);
  assert.ok(corner[0].x < 0 && corner[0].y < 0, 'the picture reaches past the top-left corner');
  assert.ok(corner[2].x < 480 && corner[2].y < 540, 'and stays in the left part of the screen');
  s.sim.selected.preset('far');
  const far = s.sim.selected.outline(960, 540);
  assert.ok(far[0].x < 0 && far[0].y < 0 && far[2].x > 960 && far[2].y > 540, 'far sees the whole screen');
  await s.close();
});

test('each gesture button moves the phone fast for a moment, and its sensors and aim show that gesture', async () => {
  const s = await openSimulator('tools-gestures');
  const held = s.sim.getView();
  assert.deepEqual(await runGesture(s, 'flick-up'), ['flick up']);
  assert.deepEqual(await runGesture(s, 'flick-right'), ['flick right']);
  assert.deepEqual(await runGesture(s, 'twist'), ['twist cw']);
  const shake = await runGesture(s, 'shake');
  assert.ok(shake.length >= 1 && shake.every((g) => g === 'shake'), `a shake and nothing else, got ${shake}`);
  assert.equal(s.sim.selected.gestureRunning, false, 'every gesture ends');
  assert.deepEqual(s.sim.camera.getView(), held, 'the phone is back where the controls hold it');
  await s.close();
});

test('a hand turning the phone turns it about its own camera', () => {
  const view = { ...DEFAULT_VIEW, x: 0.1, y: -0.05, yaw: 0.2, pitch: 0.1, roll: 0.4 };
  const same = turnInPlace(view, {});
  for (const key of Object.keys(view)) assert.ok(Math.abs(same[key] - view[key]) < 1e-12, `${key} stays without a turn`);
  const from = aimPoint(view);
  assert.ok(aimPoint(turnInPlace(view, { up: 0.1 })).y < from.y, 'turning up aims higher');
  assert.ok(aimPoint(turnInPlace(view, { right: 0.1 })).x > from.x, 'turning right aims further right');
});

test('Hand shake trembles the view a little, and turning it off puts the phone back', async () => {
  const s = await openSimulator('tools-shake');
  const held = s.sim.getView();
  const box = byClass(s.root, 'loupe-sim-shake').children[0];
  box.checked = true;
  box.fire('change', { type: 'change', target: box });
  assert.equal(s.sim.selected.handShake, true);
  const seen = [];
  s.frames(60, () => seen.push(s.sim.camera.getView()));
  const spread = (key) => Math.max(...seen.map((v) => v[key])) - Math.min(...seen.map((v) => v[key]));
  assert.ok(spread('x') > 0.001 && spread('x') < 0.02, `x trembles a little (${spread('x')})`);
  assert.ok(spread('roll') > 0.001 && spread('roll') < 0.05, `roll trembles a little (${spread('roll')})`);
  assert.deepEqual(s.sim.getView(), held, 'the held view does not move');
  box.checked = false;
  box.fire('change', { type: 'change', target: box });
  s.frames(1);
  assert.deepEqual(s.sim.camera.getView(), held, 'the camera is back at the held view');
  await s.close();
});

test('Landscape turns the selected phone on its side: a wide view and a wide camera picture, and back', async () => {
  const s = await openSimulator('tools-landscape');
  const phone = s.sim.selected;
  assert.equal(phone.landscape, false);
  assert.deepEqual([phone.camera.width, phone.camera.height], [540, 960], 'upright by default');
  const box = byClass(s.root, 'loupe-sim-landscape').children[0];
  box.checked = true;
  box.fire('change', { type: 'change', target: box });
  assert.equal(phone.landscape, true);
  assert.deepEqual([phone.camera.width, phone.camera.height], [960, 540], 'the camera picture is wide');
  assert.match(byClass(s.root, 'loupe-sim-phone').className, /(^| )landscape( |$)/, 'and so is the phone view');
  s.frames(4);
  const pose = phone.truePose();
  assert.ok(pose, 'frames keep coming');
  assert.deepEqual([pose.width, pose.height], [960, 540]);
  phone.setLandscape(false);
  assert.equal(box.checked, false, 'the box follows the handle');
  assert.deepEqual([phone.camera.width, phone.camera.height], [540, 960]);
  assert.doesNotMatch(byClass(s.root, 'loupe-sim-phone').className, /landscape/);
  await s.close();
});

test('Blow (hold): while held, the selected phone\'s microphone hears a Blow; let go, it hears the browser\'s again', async () => {
  const s = await openSimulator('tools-blow');
  const mic = await s.sim.selected.sensors.openMicrophone();
  const block = new Float32Array(1024);
  const listen = (count) => {
    let state = createBlowState();
    const events = [];
    for (let i = 0; i < count; i++) {
      mic.read(block);
      const result = detectBlow(block, mic.sampleRate, state);
      state = result.state;
      if (result.event) events.push(result.event);
    }
    return { events, blowing: state.blowing };
  };
  assert.deepEqual(listen(10).events, [], 'no Blow before the button is held');
  const blow = byClass(s.root, 'loupe-sim-blow');
  assert.equal(blow.textContent, 'Blow (hold)');
  blow.fire('pointerdown', { type: 'pointerdown', target: blow });
  const held = listen(10);
  assert.equal(held.events[0], 'start', 'a Blow starts within 10 blocks');
  assert.equal(held.blowing, true);
  blow.fire('pointerup', { type: 'pointerup', target: blow });
  assert.ok(block.some((v) => v !== 0), 'the last block held breath');
  mic.read(block);
  assert.ok(block.every((v) => v === 0), 'then the browser\'s (silent) microphone again');
  mic.close();
  await s.close();
});

test('without the browser\'s microphone the Simulator\'s own still hears the Blow button', async () => {
  const s = await openSimulator('tools-blow-denied', { microphone: { ok: false, name: 'NotAllowedError' } });
  const mic = await s.sim.selected.sensors.openMicrophone();
  const block = new Float32Array(1024).fill(1);
  mic.read(block);
  assert.ok(block.every((v) => v === 0), 'silence while nobody blows');
  s.sim.selected.setBlow(0.8);
  mic.read(block);
  const rms = Math.sqrt(block.reduce((sum, v) => sum + v * v, 0) / block.length);
  assert.ok(Math.abs(rms - 0.16) < 1e-6, `the breath is 0.8 of full strength (${rms})`);
  await s.close();
  assert.equal(s.sim.selected.sensors.openMicrophones, 0, 'stop() closes the microphone');
});

test('breath noise is a Blow to the mic Feature and repeats with the same seed', () => {
  const a = new Float32Array(1024);
  const b = new Float32Array(1024);
  createBreathNoise(7)(a, 48000, 0.5);
  createBreathNoise(7)(b, 48000, 0.5);
  assert.deepEqual(a, b);
  const fill = createBreathNoise(3);
  let state = createBlowState();
  let started = false;
  for (let i = 0; i < 10; i++) {
    fill(a, 44100, 0.5);
    const result = detectBlow(a, 44100, state);
    state = result.state;
    if (result.event === 'start') started = true;
  }
  assert.ok(started, 'a Blow starts');
});

test('the camera outline covers the screen from the front and is null when the phone looks away', () => {
  const front = viewOutline(DEFAULT_VIEW, 960, 540, 540, 960);
  assert.equal(front.length, 4);
  assert.ok(front[0].x < 0 && front[2].x > 960, 'from the front the picture is wider than the screen');
  assert.equal(viewOutline({ ...DEFAULT_VIEW, yaw: 1.5 }, 960, 540, 540, 960), null, 'part of the picture misses the screen plane');
});

test('stop() removes both phones, the controls and every listener', async () => {
  const s = await openSimulator('tools-stop');
  await s.sim.addPhone();
  const [one, two] = s.sim.phones;
  await one.sensors.requestMotion();
  two.sensors.onMotion(() => {});
  s.sim.selected.setHandShake(true);
  s.sim.selected.gesture('shake');
  s.frames(3);
  await s.close();
  assert.equal(two.sensors.listenerCount, 0, 'no sensor subscription is left');
  assert.deepEqual(s.root.children, [], 'every element is removed');
  assert.equal(s.win.pendingFrames, 0, 'no animation frame is scheduled');
  assert.equal(s.win.listenerCount, 0, 'no window listener is left');
});
