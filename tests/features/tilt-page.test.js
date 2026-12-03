// The `tilt` Feature on the Lens_Page, with fake motion sensors and no phone:
// the sensors start only when the player presses the button, every motion
// reading gives a Tilt_Reading, the first reading (or the calibrate control)
// sets zero, the reading follows the screen orientation, refused or missing
// sensors give `unavailable` with a message, and off() and stopping the page
// release the listeners.
//
// Two kinds of fake are used, as an author could use them:
// - createFakeSensorSource, passed as the `sensors` start option;
// - the window's fake motion events (createFakeWindow), through the lens's
//   real Sensor_Source: checks the press gesture and the window listeners.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startLens } from '../../lib/index.js';
import tiltApp, { seen } from '../apps/tilt-app.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow, createFakeSensorSource } from '../fake-dom.js';

const VIEW_W = 960;
const VIEW_H = 540;
const RAD = Math.PI / 180;

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

/** What a phone held upright in portrait with `roll` and `pitch` reports as gravity. */
function gravity(roll, pitch) {
  return {
    x: -9.81 * Math.sin(roll * RAD) * Math.cos(pitch * RAD),
    y: 9.81 * Math.cos(roll * RAD) * Math.cos(pitch * RAD),
    z: 9.81 * Math.sin(pitch * RAD),
  };
}
const reading = (g) => ({ accelerationIncludingGravity: g });

function pageFor(win, doc) {
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { root, location, search: new URLSearchParams() };
}

/** A frame source that never sees the screen; the Feature does not need the camera. */
function blindCamera(doc) {
  const picture = doc.createElement('canvas');
  picture.width = VIEW_W;
  picture.height = VIEW_H;
  return { picture, grab: () => null };
}

/** Starts the lens with the `tilt` Feature. `sensors` replaces the Sensor_Source when given. */
async function startSession(room, { window: windowOptions = {}, sensors = null } = {}) {
  const { win, doc } = createFakeWindow(windowOptions);
  const p = pageFor(win, doc);
  const screen = await host(server, room);
  const lens = await startLens({
    root: p.root, app: tiltApp, room, location: p.location, search: p.search,
    frameSource: blindCamera(doc),
    ...(sensors ? { sensors } : {}),
  });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.client.touchesAllowed(), 2000, 'the lens joins the room');
  const api = lens.features.tilt;
  const base = win.listenerCount; // the lens's own window listeners
  const find = (selector) => p.root.querySelector(selector);
  return {
    win, doc, p, screen, lens, api, base,
    button: () => find('button.loupe-permission-button'),
    calibrateButton: () => find('button.loupe-tilt-calibrate'),
    message: () => find('div.loupe-permission-message'),
    press() {
      this.button().click();
    },
    async close() {
      lens.stop();
      await screen.client.close();
    },
  };
}

async function startOn(room, options) {
  const fake = createFakeSensorSource();
  const s = await startSession(room, { sensors: fake, ...options });
  s.fake = fake;
  s.press();
  await until(() => s.api.state === 'on', 2000, 'the sensors turn on');
  return s;
}

const near = (got, want, why = '') => assert.ok(Math.abs(got - want) <= 1, `${why} ${got} is not within 1 of ${want}`);

test('tilt: the sensors are asked for only when the player presses the button, inside the press', async () => {
  const s = await startSession('tilt-page-press', { window: { motion: 'granted' } });
  try {
    assert.equal(s.api.state, 'off');
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(s.win.permissionRequests, [], 'nothing is asked on start');
    assert.equal(s.win.listenerCount, s.base, 'and no sensor is listened to');

    s.press();
    assert.ok(s.win.permissionRequests.some((r) => r.kind === 'motion'), 'the motion sensors are asked for');
    assert.ok(s.win.permissionRequests.every((r) => r.inGesture), 'inside the press');
    await until(() => s.api.state === 'on', 2000, 'the sensors turn on');

    s.win.fireMotion(reading(gravity(0, 0)));
    s.win.fireMotion(reading(gravity(25, 0)));
    near(s.api.roll, 25, 'roll through the window events');
  } finally {
    await s.close();
  }
});

test('tilt: every motion reading gives a Tilt_Reading, so 60 readings a second give at least 30 a second', async () => {
  const s = await startOn('tilt-page-rate');
  try {
    for (let i = 0; i < 120; i++) {
      s.fake.emitMotion({ ...reading(gravity(Math.sin(i / 10) * 40, 10)), interval: 16, time: 1000 + i * 16 });
    }
    assert.equal(seen.readings.length, 120, 'one Tilt_Reading for each reading, 120 in two seconds at 60 a second');
    for (const r of seen.readings) assert.ok(Math.abs(r.roll) <= 90 && Math.abs(r.pitch) <= 90);

    // Readings without gravity (a sensor that gives nothing) are skipped.
    s.fake.emitMotion({ accelerationIncludingGravity: null });
    s.fake.emitMotion({ accelerationIncludingGravity: { x: null, y: null, z: null } });
    assert.equal(seen.readings.length, 120);
  } finally {
    await s.close();
  }
});

test('tilt: the first reading is zero until the player calibrates, then the calibrate control sets zero', async () => {
  const s = await startOn('tilt-page-calibrate');
  try {
    assert.equal(s.api.calibrated, false);
    s.fake.emitMotion(reading(gravity(30, 20)));
    assert.deepEqual(s.api.reading, { roll: 0, pitch: 0 }, 'the first reading is the reference');
    s.fake.emitMotion(reading(gravity(50, 10)));
    near(s.api.roll, 20, 'roll');
    near(s.api.pitch, -10, 'pitch');
    assert.deepEqual(seen.readings[0], { roll: 0, pitch: 0 });

    assert.equal(s.calibrateButton().hidden, false, 'the calibrate control shows once the sensors run');
    s.calibrateButton().click();
    assert.equal(s.api.calibrated, true);
    assert.deepEqual(s.api.reading, { roll: 0, pitch: 0 }, 'calibrating sets zero at the current position');
    s.fake.emitMotion(reading(gravity(70, 40)));
    near(s.api.roll, 20, 'roll after calibrating');
    near(s.api.pitch, 30, 'pitch after calibrating');

    s.api.calibrate();
    s.fake.emitMotion(reading(gravity(0, 0)));
    near(s.api.roll, -70, 'a second calibration replaces the first');
    near(s.api.pitch, -40);
  } finally {
    await s.close();
  }
});

test('tilt: calibrating before any reading makes the next reading zero', async () => {
  const s = await startOn('tilt-page-calibrate-early');
  try {
    s.api.calibrate();
    s.fake.emitMotion(reading(gravity(-35, 15)));
    assert.deepEqual(s.api.reading, { roll: 0, pitch: 0 });
    s.fake.emitMotion(reading(gravity(-5, 15)));
    near(s.api.roll, 30);
  } finally {
    await s.close();
  }
});

test('tilt: the reading follows the screen orientation, portrait or landscape', async () => {
  const fake = createFakeSensorSource({ screenAngle: 90 });
  const s = await startSession('tilt-page-orientation', { sensors: fake });
  try {
    s.press();
    await until(() => s.api.state === 'on', 2000, 'the sensors turn on');
    assert.equal(s.api.orientation, 90, 'the Feature starts with the screen orientation');

    // Landscape: the phone's right side is the top of the picture, so the upright pose has gravity along +x.
    const landscape = (roll, pitch) => {
      const g = gravity(roll, pitch);
      return { x: g.y, y: -g.x, z: g.z };
    };
    fake.emitMotion(reading(landscape(0, 0)));
    fake.emitMotion(reading(landscape(35, -20)));
    near(s.api.roll, 35, 'landscape roll');
    near(s.api.pitch, -20, 'landscape pitch');

    // The player turns the phone to portrait; the reference stays the same phone position.
    fake.setScreenAngle(0);
    assert.equal(s.api.orientation, 0);
    const before = seen.readings.length;
    fake.emitMotion(reading(gravity(0, 0)));
    assert.equal(seen.readings.length, before + 1);
    assert.equal(Math.abs(s.api.roll) <= 90 && Math.abs(s.api.pitch) <= 90, true);

    s.api.calibrate();
    fake.emitMotion(reading(gravity(40, 15)));
    near(s.api.roll, 40, 'portrait roll after calibrating');
    near(s.api.pitch, 15, 'portrait pitch after calibrating');
  } finally {
    await s.close();
  }
});

test('tilt: refused or missing motion sensors give unavailable with a message, and the page keeps running', async () => {
  for (const motion of ['denied', 'missing']) {
    const s = await startSession(`tilt-page-${motion}`, { sensors: createFakeSensorSource({ motion }) });
    try {
      s.press();
      await until(() => s.api.state === 'unavailable', 2000, `${motion}: unavailable`);
      assert.match(s.message().textContent, /Motion sensors is not available/);
      assert.equal(s.message().hidden, false);
      assert.equal(s.calibrateButton().hidden, true);
      assert.equal(s.lens.ok, true);
    } finally {
      await s.close();
    }
  }

  // Through the window: a browser that has no motion events, and one that refuses.
  for (const motion of ['missing', 'denied']) {
    const s = await startSession(`tilt-page-window-${motion}`, { window: { motion } });
    try {
      s.press();
      await until(() => s.api.state === 'unavailable', 2000, `window ${motion}: unavailable`);
      assert.match(s.message().textContent, /Motion sensors is not available/);
      assert.equal(s.win.listenerCount, s.base, 'no sensor is left listened to');
    } finally {
      await s.close();
    }
  }
});

test('tilt: no Room message is sent for the readings', async () => {
  const s = await startOn('tilt-page-room');
  try {
    for (let i = 0; i < 30; i++) s.fake.emitMotion(reading(gravity(i, i / 2)));
    await s.screen.client.settle(100);
    const fromLens = s.screen.client.messages.filter((m) => m.t === 'up' || m.t === 'all' || m.t === 'to');
    assert.deepEqual(fromLens, []);
  } finally {
    await s.close();
  }
});

test('tilt: off() and stopping the page remove every sensor listener and the Feature elements', async () => {
  const s = await startOn('tilt-page-off');
  try {
    s.fake.emitMotion(reading(gravity(10, 10)));
    s.fake.emitMotion(reading(gravity(30, 10)));
    assert.ok(s.fake.listenerCount > 0);

    s.api.off();
    assert.equal(s.fake.listenerCount, 0, 'off() removes the listeners');
    assert.equal(s.api.state, 'off');
    assert.equal(s.api.calibrated, false);
    assert.deepEqual(s.api.reading, { roll: 0, pitch: 0 });
    assert.equal(s.calibrateButton().hidden, true);
    const count = seen.readings.length;
    s.fake.emitMotion(reading(gravity(60, 10)));
    assert.equal(seen.readings.length, count, 'no more readings after off()');

    // The player can turn it on again; the first reading is zero again.
    s.press();
    await until(() => s.api.state === 'on', 2000, 'the sensors turn on again');
    s.fake.emitMotion(reading(gravity(-20, 0)));
    assert.deepEqual(s.api.reading, { roll: 0, pitch: 0 });
  } finally {
    await s.close();
  }
  assert.equal(s.fake.listenerCount, 0, 'stopping the page removes the listeners');
  assert.equal(s.p.root.querySelector('div.loupe-tilt'), null, 'and the Feature elements');
});

test('tilt: leaving the page while the sensors are being asked for leaves no listener', async () => {
  const s = await startSession('tilt-page-late', { window: { motion: 'granted' } });
  s.press();
  assert.equal(s.api.state, 'asking');
  await s.close();
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(s.win.listenerCount <= s.base, 'no sensor listener is left');
});
