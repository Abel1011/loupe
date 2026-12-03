// The `layer3d` Feature on the Lens_Page and under the Simulator, in fake
// windows joined through the real Server. The Feature module is the real one
// (lib/features/layer3d) and loads the vendored three.js; the fake DOM has no
// WebGL, so nothing is drawn, the Feature says so and the App keeps running,
// while the Phone_Pose, the Gyro_Bridge, the hint and the messages work as on
// a phone. Frame time is driven by hand: each step sets the camera's frame
// time and runs one animation frame at that time.
//
// Pattern for authors: start the lens with a frame source and a fake
// Sensor_Source (createFakeSensorSource as the `sensors` option), press the
// Feature's button like a person, show the camera the screen or a blank wall,
// run frames, and read the Feature_Api and the page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  startLens, startSimulator, solveHomography, buildMarkerFrame, drawMarker, renderFrame, DICTIONARY, DEFAULT_SCENE,
  blockIndexForScreen, loadFeatureLogic,
} from '../../lib/index.js';
import layer3dApp, { seen, PIN } from '../apps/layer3d-app.js';
import minimalApp from '../apps/minimal-app.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow, createFakeDocument, createFakeSensorSource } from '../fake-dom.js';
import { createSimFilterFeature } from './sim-filter-feature.js';

const logic = await loadFeatureLogic('layer3d');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const FRAME_MS = 33;
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
const QUADS = [
  [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }],
  [{ x: 200, y: 110 }, { x: 800, y: 40 }, { x: 760, y: 500 }, { x: 160, y: 430 }],
];
const RAD = Math.PI / 180;

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// ---- what the camera sees ---------------------------------------------------

const BLANK = new Uint8Array(VIEW_W * VIEW_H).fill(90);
const pictures = new Map();
function markerPicture(block, quad = 0) {
  const key = `${block}:${quad}`;
  if (!pictures.has(key)) {
    const pixels = new Uint8Array(W * H).fill(170);
    for (const m of buildMarkerFrame(W, H, block)) drawMarker(pixels, W, H, m.x, m.y, m.size, DICTIONARY[m.id]);
    const Htrue = solveHomography(CORNERS.map((from, i) => ({ from, to: QUADS[quad][i] }))).H;
    pictures.set(key, renderFrame({ scenePixels: pixels, sceneW: W, sceneH: H, H: Htrue, width: VIEW_W, height: VIEW_H, samples: 2 }).gray);
  }
  return pictures.get(key);
}

/** A camera whose frames carry the time of the animation frame that grabs them. */
function createCamera(doc) {
  const picture = doc.createElement('canvas');
  picture.width = VIEW_W;
  picture.height = VIEW_H;
  let gray = null;
  let index = 0;
  return {
    time: 0,
    show(next) {
      gray = next;
    },
    grab() {
      return gray ? { index: index++, time: this.time, picture, gray, width: VIEW_W, height: VIEW_H } : null;
    },
  };
}

function page() {
  const { win, doc } = createFakeWindow();
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

/** Starts a lens with `app` on a hosted room. `sensors` replaces the Sensor_Source. */
async function startSession(room, { app = layer3dApp, sensors = createFakeSensorSource(), importFeature = null } = {}) {
  const p = page();
  const screen = await host(server, room);
  const camera = createCamera(p.doc);
  const lens = await startLens({
    root: p.root, app, room, location: p.location, search: p.search, frameSource: camera, sensors,
    ...(importFeature ? { importFeature } : {}),
  });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block !== null && lens.client.touchesAllowed(), 3000, 'the lens joins the room');
  let clock = 0;
  const s = {
    p, screen, lens, camera, sensors,
    api: lens.features.layer3d,
    get clock() {
      return clock;
    },
    /** n animation frames, `step` ms apart. */
    run(n = 1, step = FRAME_MS) {
      for (let i = 0; i < n; i++) {
        clock += step;
        camera.time = clock;
        p.win.runFrames(1, clock);
      }
    },
    /** Runs frames until `predicate()` holds; fails after `max` frames. */
    runUntil(predicate, why, { max = 60, step = FRAME_MS } = {}) {
      for (let i = 0; i < max; i++) {
        if (predicate()) return;
        s.run(1, step);
      }
      assert.ok(predicate(), `after ${max} frames: ${why}`);
    },
    find: (selector) => p.root.querySelector(selector),
    press() {
      p.root.findAll('loupe-permission-button').find((b) => b.textContent === 'Motion for 3D').click();
    },
    showScreen(quad = 0) {
      camera.show(markerPicture(lens.block, quad));
    },
    showWall() {
      camera.show(BLANK);
    },
    async close() {
      lens.stop();
      await screen.client.close();
    },
  };
  return s;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test('layer3d: the three.js module is offered only to an App that enables layer3d', async () => {
  const imported = [];
  const plain = await startSession('layer3d-page-plain', {
    app: minimalApp,
    importFeature: async (name) => {
      imported.push(name);
      throw new Error('no Feature should load');
    },
  });
  try {
    assert.deepEqual(imported, [], 'an App without layer3d loads no Feature');
    assert.equal(plain.lens.features.layer3d, undefined);
  } finally {
    await plain.close();
  }

  const s = await startSession('layer3d-page-three');
  try {
    assert.ok(s.lens.results.some((r) => r.name === 'layer3d' && r.ok), 'layer3d started');
    assert.equal(seen.api, s.api, 'the App reaches it as api.features.layer3d');
    assert.equal(s.api.THREE.REVISION, '187');
    assert.ok(s.api.scene instanceof s.api.THREE.Scene);
    const { pin, box, ball } = seen.objects;
    for (const obj of [pin, box, ball]) assert.ok(s.api.scene.children.includes(obj), 'the App added its objects');
    s.api.remove(ball);
    assert.ok(!s.api.scene.children.includes(ball), 'remove() takes an object out');
    s.api.add(ball);
  } finally {
    await s.close();
  }
});

test('layer3d: without WebGL the Feature says so and the App keeps running', async () => {
  const s = await startSession('layer3d-page-nowebgl');
  try {
    assert.equal(s.api.webgl, false, 'the fake DOM has no WebGL');
    assert.equal(s.api.state, 'unavailable');
    assert.equal(s.api.renderer, null);
    const message = s.find('div.loupe-layer3d-webgl');
    assert.equal(message.hidden, false);
    assert.match(message.textContent, /3D layer is not available: this browser has no WebGL 2/);
    assert.match(message.textContent, /The rest of the app keeps working/);

    s.showScreen();
    const before = seen.draws;
    s.run(5);
    assert.equal(s.lens.status, 'tracking', 'the lens tracks the screen');
    assert.ok(seen.draws > before, 'the App keeps drawing its layer');
    assert.ok(s.api.pose(), 'the Phone_Pose is still computed');
    assert.equal(s.api.render(), undefined, 'render() does nothing without WebGL');
  } finally {
    await s.close();
  }
});

test('layer3d: the Phone_Pose follows the Homography with the 68° default, and z = 0 lands on the 2D layer', async () => {
  const s = await startSession('layer3d-page-pose');
  try {
    assert.equal(s.api.pose(), null, 'no pose before the screen is seen');
    assert.equal(s.api.mode, 'none');
    s.showScreen(0);
    s.runUntil(() => s.api.mode === 'tracked', 'the pose is tracked');
    s.run(3);
    assert.equal(s.api.focalSource, 'default', 'no Focal_Length from the camera or the options');
    assert.ok(Math.abs(s.api.focalLength - 480 / Math.tan(34 * RAD)) < 1e-9, `f = ${s.api.focalLength}`);
    const first = s.api.pose();
    assert.equal(first.mode, 'tracked');
    assert.equal(first.f, s.api.focalLength);
    assert.ok(first.position.z > 0, 'the phone is in front of the screen');
    for (const p of [...CORNERS, PIN, { x: W / 2, y: H / 2 }]) {
      const got = s.api.project({ ...p, z: 0 });
      const want = s.lens.sceneToCss(p);
      assert.ok(dist(got, want) <= 1, `(${p.x}, ${p.y}, 0) is drawn ${dist(got, want).toFixed(3)} CSS px from the 2D layer`);
    }
    const raised = s.api.project({ x: 300, y: 300, z: 300 });
    assert.ok(dist(raised, s.lens.sceneToCss({ x: 300, y: 300 })) > 5, 'a point in front of the screen is drawn elsewhere');

    // The phone moves: the pose follows the new Homography.
    s.showScreen(1);
    s.run(20);
    const second = s.api.pose();
    assert.ok(logic.rotationAngleDeg(first.matrix, second.matrix) > 1, 'the rotation changed');
    for (const p of [...CORNERS, PIN]) {
      const d = dist(s.api.project({ ...p, z: 0 }), s.lens.sceneToCss(p));
      assert.ok(d <= 1, `after the move (${p.x}, ${p.y}, 0) is ${d.toFixed(3)} CSS px off`);
    }
  } finally {
    await s.close();
  }
});

test('layer3d: a fovDeg or focalLength option replaces the 68° default', async () => {
  for (const [options, source, f] of [[{ fovDeg: 60 }, 'fovDeg', 480 / Math.tan(30 * RAD)], [{ focalLength: 700 }, 'focalLength', 700]]) {
    const app = { ...layer3dApp, features: [{ name: 'layer3d', options }] };
    const s = await startSession(`layer3d-page-${source}`, { app });
    try {
      s.showScreen();
      s.runUntil(() => s.api.mode === 'tracked', 'the pose is tracked');
      assert.equal(s.api.focalSource, source);
      assert.ok(Math.abs(s.api.focalLength - f) < 1e-9);
      const d = dist(s.api.project({ ...PIN, z: 0 }), s.lens.sceneToCss(PIN));
      assert.ok(d <= 1, `the pin is ${d.toFixed(3)} CSS px off`);
    } finally {
      await s.close();
    }
  }
  // A bad option stops only the Feature, with its name in the message.
  const bad = await startSession('layer3d-page-badoption', { app: { ...layer3dApp, features: [{ name: 'layer3d', options: { fov: 60 } }] } });
  try {
    const result = bad.lens.results.find((r) => r.name === 'layer3d');
    assert.equal(result.ok, false);
    assert.match(result.error, /unknown option "fov"/);
    assert.equal(bad.lens.ok, true);
  } finally {
    await bad.close();
  }
});

test('layer3d: while the screen is out of view the Gyro_Bridge keeps the pose, and it blends back within 200 ms', async () => {
  const fake = createFakeSensorSource();
  const s = await startSession('layer3d-page-bridge', { sensors: fake });
  try {
    assert.equal(s.api.motion, 'off', 'the sensors wait for the press');
    assert.deepEqual(fake.requests, []);
    s.press();
    await until(() => s.api.motion === 'on', 2000, 'the motion sensors turn on');
    assert.deepEqual(fake.requests, ['motion']);

    s.showScreen();
    fake.emitOrientation({ alpha: 0, beta: 90, gamma: 0 }); // held upright
    s.runUntil(() => s.api.mode === 'tracked', 'the pose is tracked');
    s.run(3);
    const tracked = s.api.pose();

    // The camera turns to the wall; once the lens's short hold ends, the bridge takes over.
    s.showWall();
    s.runUntil(() => s.api.mode !== 'tracked', 'tracking is lost');
    assert.equal(s.api.mode, 'bridged');
    assert.equal(s.api.visible, true, 'the 3D objects stay');
    assert.equal(s.find('div.loupe-layer3d-hint').hidden, true, 'no hint yet');
    assert.ok(logic.rotationAngleDeg(s.api.pose().matrix, tracked.matrix) < 1e-6, 'the phone has not turned');

    const ahead = s.api.project({ x: W / 2, y: H / 2, z: 0 });
    fake.emitOrientation({ alpha: 20, beta: 90, gamma: 0 }); // the player turns 20° to the left
    s.run(1);
    const bridged = s.api.pose();
    assert.equal(bridged.mode, 'bridged');
    const turned = logic.rotationAngleDeg(bridged.matrix, tracked.matrix);
    assert.ok(Math.abs(turned - 20) < 1e-6, `the pose turned ${turned}°`);
    assert.ok(dist(bridged.position, tracked.position) < 1e-6 && Math.abs(bridged.position.z - tracked.position.z) < 1e-6, 'the position is held');
    // Turning left moves what was ahead to the right of the view.
    assert.ok(s.api.project({ x: W / 2, y: H / 2, z: 0 }).x > ahead.x + 50, 'the screen moves right in the view');

    // Back to the screen: the pose moves from the bridged one to the tracked one within 200 ms.
    s.showScreen();
    s.runUntil(() => s.api.mode !== 'bridged', 'tracking returns');
    assert.equal(s.api.mode, 'blend');
    const start = s.clock;
    assert.ok(logic.rotationAngleDeg(s.api.pose().matrix, bridged.matrix) < 1, 'the blend starts at the bridged pose');
    s.runUntil(() => s.api.mode === 'tracked', 'the blend ends');
    assert.ok(s.clock - start <= 200 + FRAME_MS, `the blend took ${s.clock - start} ms`);
    assert.ok(s.clock - start >= 200, 'and is not cut short');
    assert.ok(logic.rotationAngleDeg(s.api.pose().matrix, tracked.matrix) < 1, 'back on the tracked pose');
  } finally {
    await s.close();
  }
});

test('layer3d: after 5 seconds without the screen the objects hide and the hint shows', async () => {
  const fake = createFakeSensorSource();
  const s = await startSession('layer3d-page-hint', { sensors: fake });
  try {
    s.press();
    await until(() => s.api.motion === 'on', 2000, 'the motion sensors turn on');
    s.showScreen();
    fake.emitOrientation({ alpha: 0, beta: 90, gamma: 0 });
    s.runUntil(() => s.api.mode === 'tracked', 'the pose is tracked');
    s.showWall();
    s.runUntil(() => s.api.mode === 'bridged', 'the bridge takes over');
    const lostAt = s.clock;
    const hint = s.find('div.loupe-layer3d-hint');
    s.runUntil(() => s.clock - lostAt >= 4900, 'almost 5 seconds', { step: 700, max: 10 });
    assert.equal(s.api.mode, 'bridged', 'still bridged before 5 seconds');
    assert.equal(hint.hidden, true);
    s.run(1, 200);
    assert.equal(s.api.mode, 'expired');
    assert.equal(s.api.visible, false, 'the 3D objects hide');
    assert.equal(hint.hidden, false, 'the hint shows');
    assert.match(hint.textContent, /Point at the screen/);

    s.showScreen();
    s.runUntil(() => s.api.mode === 'tracked', 'tracking returns');
    assert.equal(hint.hidden, true, 'the hint goes');
    assert.equal(s.api.visible, true);
  } finally {
    await s.close();
  }
});

test('layer3d: without rotation readings the objects hide while the screen is out of view, with a message', async () => {
  // Not pressed yet: a message invites the player to turn the sensor on.
  const idle = await startSession('layer3d-page-idle');
  try {
    idle.showScreen();
    idle.runUntil(() => idle.api.mode === 'tracked', 'the pose is tracked');
    idle.showWall();
    idle.runUntil(() => idle.api.mode !== 'tracked', 'tracking is lost');
    assert.equal(idle.api.mode, 'no-sensor');
    assert.equal(idle.api.visible, false);
    assert.equal(idle.api.pose(), null);
    const message = idle.find('div.loupe-layer3d-message');
    assert.equal(message.hidden, false);
    assert.match(message.textContent, /Turn on the motion sensor/);
  } finally {
    await idle.close();
  }

  for (const motion of ['missing', 'denied']) {
    const s = await startSession(`layer3d-page-${motion}`, { sensors: createFakeSensorSource({ motion }) });
    try {
      s.press();
      await until(() => s.api.motion === 'unavailable', 2000, `${motion}: unavailable`);
      assert.match(s.find('div.loupe-permission-message').textContent, /Motion sensors is not available/);
      s.showScreen();
      s.runUntil(() => s.api.mode === 'tracked', 'the pose is tracked');
      const message = s.find('div.loupe-layer3d-message');
      assert.equal(message.hidden, true, 'no message while the screen is in view');
      s.showWall();
      s.runUntil(() => s.api.mode !== 'tracked', 'tracking is lost');
      assert.equal(s.api.mode, 'no-sensor');
      assert.equal(s.api.visible, false, 'the 3D objects hide');
      assert.equal(message.hidden, false);
      assert.match(message.textContent, /The motion sensor is missing/);
      assert.equal(s.lens.ok, true);
    } finally {
      await s.close();
    }
  }
});

test('layer3d: stopping the page removes the sensor listeners and the Feature elements', async () => {
  const fake = createFakeSensorSource();
  const s = await startSession('layer3d-page-stop', { sensors: fake });
  s.press();
  await until(() => s.api.motion === 'on', 2000, 'the motion sensors turn on');
  assert.ok(fake.listenerCount > 0);
  assert.ok(s.find('div.loupe-layer3d'));
  await s.close();
  assert.equal(fake.listenerCount, 0, 'no sensor listener is left');
  assert.equal(s.find('div.loupe-layer3d'), null, 'the Feature elements are gone');
  assert.equal(s.p.win.pendingFrames, 0, 'no animation frame is scheduled');
});

// ---- under the Simulator ----------------------------------------------------

const importFromProject = (url) => import(pathToFileURL(path.join(ROOT, new URL(url).pathname)).href);

/**
 * Opens the Simulator on layer3d-app in a fake page. The screen canvas is a
 * blank 960 x 540 fake with the scene at half size; the test Simulator
 * Feature (as `realistic-camera`) draws the screen's Markers into each frame
 * through that frame's True_Pose, so the lens tracks it.
 */
async function openSimulator(room) {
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
  canvas.dataset.scene = `${W} ${H} 0.5 0 0`;
  inner.body.appendChild(canvas);
  win.iframeDocument = inner;
  const filter = createSimFilterFeature({ block: blockIndexForScreen(screen.number) });
  const sim = await startSimulator({
    root, app: '/tests/apps/layer3d-app.js', location, search: new URLSearchParams('realistic'), importModule: importFromProject,
    importFeature: async () => filter,
  });
  assert.equal(sim.ok, true, sim.error);
  await until(() => sim.lens.block !== null, 3000, 'the lens hears which screen it looks at');
  let clock = 0;
  const s = {
    sim, win, root,
    get api() {
      return sim.lens.features.layer3d;
    },
    frames(n) {
      for (let i = 0; i < n; i++) win.runFrames(1, (clock += FRAME_MS));
    },
    framesUntil(predicate, why, max = 60) {
      for (let i = 0; i < max && !predicate(); i++) s.frames(1);
      assert.ok(predicate(), `after ${max} frames: ${why}`);
    },
    metric: (name) => sim.lens.metrics.entries().find((e) => e.name === name),
    async close() {
      sim.stop();
      await screen.client.close();
    },
  };
  return s;
}

test('layer3d under the Simulator: the pose errors against the True_Pose go to the lens metrics', async (t) => {
  const s = await openSimulator('layer3d-sim-metrics');
  try {
    s.framesUntil(() => s.api.mode === 'tracked', 'the lens tracks the simulated screen');
    s.frames(10);
    assert.equal(s.api.focalSource, 'camera', 'the Simulated_Camera gives its Focal_Length');
    assert.ok(Math.abs(s.api.focalLength - 0.9 * 540 * 1.25) < 1e-9);
    const rotation = s.metric('poseRotationErrorDeg');
    const position = s.metric('posePositionError');
    assert.ok(rotation && position, 'both pose errors are written');
    assert.equal(rotation.unit, '°');
    assert.ok(rotation.value <= 1, `rotation error ${rotation.value}°`);
    assert.ok(position.value <= 0.02, `position error ${position.value} of the distance`);
    // The Feature's pose agrees with the frame's True_Pose too.
    const truth = s.sim.truePose();
    const e = logic.poseError(s.api.pose(), truth);
    assert.ok(e.rotationDeg <= 1 && e.position <= 0.02, `shown pose: ${e.rotationDeg.toFixed(3)}°, ${(e.position * 100).toFixed(2)}%`);
    s.frames(10);
    assert.match(s.root.findAll('loupe-sim-truth')[0].textContent, /Pose error: rotation \d+\.\d\d°, position \d+\.\d%/);
    t.diagnostic(`Simulator pose error: metrics rotation ${rotation.value}°, position ${position.value}; shown pose rotation ${e.rotationDeg.toFixed(4)}°, position ${(e.position * 100).toFixed(4)}% of the distance`);
  } finally {
    await s.close();
  }
});

test('layer3d under the Simulator: the bridge follows the simulated sensors when the phone turns away', async () => {
  const s = await openSimulator('layer3d-sim-bridge');
  try {
    s.root.findAll('loupe-permission-button').find((b) => b.textContent === 'Motion for 3D').click();
    await until(() => s.api.motion === 'on', 2000, 'the simulated sensors turn on');
    s.framesUntil(() => s.api.mode === 'tracked', 'the lens tracks the simulated screen');
    s.frames(5);

    // The person moves the phone so the screen leaves the picture, then turns it.
    s.sim.setView({ x: 3 });
    s.framesUntil(() => s.api.mode === 'bridged', 'the bridge takes over');
    s.sim.setView({ yaw: 0.3 });
    s.frames(2);
    assert.equal(s.api.mode, 'bridged');
    const error = logic.rotationAngleDeg(s.api.pose().matrix, s.sim.truePose().R);
    assert.ok(error <= 2, `the bridged rotation is ${error.toFixed(3)}° from the True_Pose`);

    s.sim.setView({ x: 0 });
    s.framesUntil(() => s.api.mode === 'tracked', 'tracking returns and the blend ends');
  } finally {
    await s.close();
  }
});
