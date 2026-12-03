// The `measure` Feature on real pages: a Screen_Page and a Lens_Page joined
// through the real Server, in fake windows, with a camera that sees the
// screen's Markers (or nothing). The guided run is driven by hand: camera
// frames and their times come from the test (win.runFrames), the Skip button
// is pressed like a person would, and every wait is on an event with a
// generous limit, so the tests do not depend on the machine's load.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startScreen, startLens, DEFAULT_SCENE, solveHomography, buildMarkerFrame, drawMarker, renderFrame, DICTIONARY,
  FEATURE_REGISTRY,
} from '../../lib/index.js';
import measureApp from '../apps/measure-app.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
const FRAME_MS = 33;
const CHANNEL = 'loupe:measure';
const STORAGE_KEY = 'loupe-measure-summaries';
const WAIT = 5000;

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

let rooms = 0;
const nextRoom = () => `measure-${process.pid}-${++rooms}`;

// ---- what the camera sees ---------------------------------------------------

const BLANK = new Uint8Array(VIEW_W * VIEW_H).fill(90);
const pictures = new Map();
function markerPicture(block) {
  if (!pictures.has(block)) {
    const pixels = new Uint8Array(W * H).fill(170);
    for (const m of buildMarkerFrame(W, H, block)) drawMarker(pixels, W, H, m.x, m.y, m.size, DICTIONARY[m.id]);
    const Ht = solveHomography(CORNERS.map((from, i) => ({ from, to: QUAD[i] }))).H;
    pictures.set(block, renderFrame({ scenePixels: pixels, sceneW: W, sceneH: H, H: Ht, width: VIEW_W, height: VIEW_H, samples: 2 }).gray);
  }
  return pictures.get(block);
}

function createCamera(doc) {
  const picture = doc.createElement('canvas');
  picture.width = VIEW_W;
  picture.height = VIEW_H;
  let gray = null;
  let index = 0;
  let time = 0;
  return {
    show(next) {
      gray = next;
    },
    grab() {
      if (!gray) return null;
      time += FRAME_MS;
      return { index: index++, time, picture, gray, width: VIEW_W, height: VIEW_H };
    },
  };
}

// ---- pages ------------------------------------------------------------------

function page({ wide = false } = {}) {
  const { win, doc } = createFakeWindow();
  win.innerWidth = wide ? 1600 : VIEW_W;
  win.innerHeight = wide ? 700 : VIEW_H;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  if (wide) {
    root.clientWidth = 1600;
    root.clientHeight = 700;
  }
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

const pointerEvent = (type, t) => ({ type, pointerId: 1, clientX: 0, clientY: 0, timeStamp: t, preventDefault() {}, stopPropagation() {} });
const buttonOf = (root, label) => root.findAll('loupe-button').find((b) => b.getAttribute('aria-label') === label) ?? null;
function press(root, label, t = 0) {
  const screenButton = root.findAll('loupe-screen-button').find((b) => b.getAttribute('aria-label') === label);
  if (screenButton) {
    screenButton.click();
    return;
  }
  const b = buttonOf(root, label);
  assert.ok(b, `a "${label}" button to press`);
  b.fire('pointerdown', pointerEvent('pointerdown', t));
  b.fire('pointerup', pointerEvent('pointerup', t + 80));
}

/** A phone: a Lens_Page with the camera, frames run by hand. */
async function startPhone(room) {
  const p = page();
  const camera = createCamera(p.doc);
  const lens = await startLens({ root: p.root, app: measureApp, room, location: p.location, search: p.search, frameSource: camera });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block !== null && lens.client.touchesAllowed(), WAIT, 'the lens joins the room');
  const phone = {
    p, lens, camera,
    api: lens.features.measure,
    clock: 0,
    run(n = 1) {
      for (let i = 0; i < n; i++) p.win.runFrames(1, (phone.clock += FRAME_MS));
    },
    runUntil(predicate, max, label) {
      for (let i = 0; i < max; i++) {
        if (predicate()) return;
        phone.run();
      }
      assert.ok(predicate(), `${label} within ${max} frames`);
    },
    text: (cls) => p.root.querySelector(`div.${cls}`)?.textContent ?? null,
    track() {
      camera.show(markerPicture(lens.block));
      phone.runUntil(() => lens.status === 'tracking', 10, 'tracking');
    },
  };
  return phone;
}

async function startSession() {
  const sp = page({ wide: true });
  const screen = await startScreen({ root: sp.root, app: measureApp, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, WAIT, 'the screen hosts its room');
  const phones = [];
  return {
    sp, screen, phones,
    api: screen.features.measure,
    async addPhone() {
      const phone = await startPhone(screen.roomId);
      phones.push(phone);
      phone.track();
      return phone;
    },
    close() {
      for (const phone of phones) phone.lens.stop();
      screen.stop();
    },
  };
}

// ---- tests ------------------------------------------------------------------

test('measure: the five steps advance with the camera and the Skip button, then one summary reaches the screen', async () => {
  assert.deepEqual(FEATURE_REGISTRY.measure.pages, ['screen', 'lens']);
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    assert.equal(phone.api.running, false);
    assert.equal(phone.api.start(), true);
    assert.equal(phone.api.start(), false, 'one run at a time');
    assert.equal(phone.api.step, 'still');
    assert.match(phone.text('loupe-measure-step'), /Step 1 of 5/);
    assert.equal(phone.text('loupe-measure-text'), 'Hold the phone still');

    // Hold still: the bar fills with camera time and the step ends after 5 s.
    phone.run(20);
    assert.ok(phone.api.progress > 0 && phone.api.progress < 1, `progress ${phone.api.progress}`);
    phone.runUntil(() => phone.api.step === 'move', 300, 'the second step');
    assert.match(phone.text('loupe-measure-step'), /Step 2 of 5/);

    // Move: the Skip button ends it early.
    phone.run(3);
    press(phone.p.root, 'Skip');
    assert.equal(phone.api.step, 'closer');
    assert.match(phone.text('loupe-measure-step'), /Step 3 of 5/);

    // Come closer: ends on the first lost frame after tracked ones.
    phone.run(3);
    assert.equal(phone.api.step, 'closer');
    phone.camera.show(BLANK);
    phone.runUntil(() => phone.api.step === 'back', 60, 'tracking lost ends "come closer"');

    // Step back: skip. Turn: skip, and the run ends.
    phone.camera.show(markerPicture(phone.lens.block));
    phone.run(3);
    press(phone.p.root, 'Skip');
    assert.equal(phone.api.step, 'turn');
    phone.run(3);
    press(phone.p.root, 'Skip');
    assert.equal(phone.api.running, false);
    assert.equal(phone.api.step, null);
    assert.equal(buttonOf(phone.p.root, 'Skip'), null, 'the Skip button is gone');
    assert.equal(phone.text('loupe-measure-text'), 'Summary sent to the screen');

    await until(() => s.api.latest() !== null, WAIT, 'the summary on the screen');
    const sent = phone.api.summary();
    assert.ok(sent.frames > 150, `${sent.frames} frames sampled`);
    assert.deepEqual(sent.skipped, ['move', 'back', 'turn']);
    assert.ok(sent.detMedianMs !== null && sent.fps !== null && sent.cameraW === VIEW_W);
    assert.ok(sent.steepestAngleDeg !== null && sent.steepestAngleDeg >= 0 && sent.steepestAngleDeg < 90);
    assert.ok(sent.jitterRmsPx !== null && sent.jitterRmsPx < 5, `still jitter ${sent.jitterRmsPx}`);
    assert.equal(s.api.summaries().length, 1);
  } finally {
    s.close();
  }
});

test('measure: one summary of at most 4 KB, numbers and short labels only, and no frame data on the wire', async () => {
  const room = nextRoom();
  const screen = await host(server, room);
  const phone = await startPhone(room);
  try {
    phone.track();
    phone.api.start();
    for (let i = 0; i < 5; i++) {
      phone.run(4);
      phone.api.skip();
    }
    assert.equal(phone.api.running, false);
    const message = await screen.client.waitFor((m) => m.t === 'up' && m.channel === CHANNEL, WAIT, 'the summary');
    await screen.client.settle(150);
    assert.equal(screen.client.messages.filter((m) => m.t === 'up' && m.channel === CHANNEL).length, 1, 'one summary message');

    const body = message.body;
    assert.ok(Buffer.byteLength(JSON.stringify(body)) <= 4096);
    for (const [key, value] of Object.entries(body)) {
      if (key === 'skipped') assert.ok(Array.isArray(value) && value.every((id) => typeof id === 'string' && id.length <= 8));
      else assert.ok(value === null || (typeof value === 'number' && Number.isFinite(value)), `${key} is a number or null`);
    }
    assert.equal(body.frames, 20);
    for (const m of screen.client.messages.filter((x) => x.t === 'up')) {
      assert.ok(Buffer.byteLength(JSON.stringify(m)) <= 4096, 'every message from the phone is small');
    }
  } finally {
    phone.lens.stop();
    await screen.client.close();
  }
});

test('measure: the screen shows the summary with the Phone id, stores it in localStorage and offers a JSON download', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    phone.api.start();
    for (let i = 0; i < 5; i++) {
      phone.run(4);
      phone.api.skip();
    }
    await until(() => s.api.latest() !== null, WAIT, 'the summary on the screen');
    const latest = s.api.latest();
    assert.equal(latest.phone, phone.lens.phoneId);
    const panel = s.sp.root.querySelector('div.loupe-measure-summary');
    assert.equal(panel.hidden, false);
    assert.ok(panel.textContent.includes(`phone ${phone.lens.phoneId}`), 'the panel names the Phone');

    const stored = JSON.parse(s.sp.win.localStorage.getItem(STORAGE_KEY));
    assert.equal(stored.length, 1);
    assert.deepEqual(stored[0], latest);

    // A second run adds to the stored list; the download holds both.
    phone.api.start();
    for (let i = 0; i < 5; i++) {
      phone.run(2);
      phone.api.skip();
    }
    await until(() => s.api.summaries().length === 2, WAIT, 'the second summary');
    press(s.sp.root, 'JSON');
    assert.equal(s.sp.win.downloads.length, 1);
    const [download] = s.sp.win.downloads;
    assert.equal(download.name, 'loupe-measurements.json');
    const file = JSON.parse(await download.blob.text());
    assert.deepEqual(file, s.api.summaries());
    assert.equal(file.length, 2);
  } finally {
    s.close();
  }
});

test('measure: a message that is not a Measurement_Summary is ignored by the screen', async () => {
  const s = await startSession();
  try {
    const intruder = await startPhone(s.screen.roomId);
    s.phones.push(intruder);
    const room = intruder.lens.client.feature('measure');
    room.sendToHost({ v: 1, frame: [1, 2, 3] });
    room.sendToHost({ v: 1, fps: 'fast' });
    // Messages of one phone arrive in order: a real summary is the barrier.
    intruder.track();
    intruder.api.start();
    for (let i = 0; i < 5; i++) intruder.api.skip();
    await until(() => s.api.latest() !== null, WAIT, 'the real summary');
    assert.equal(s.api.summaries().length, 1);
  } finally {
    s.close();
  }
});

test('measure: cancel() sends nothing, an option is refused by name', async () => {
  const room = nextRoom();
  const screen = await host(server, room);
  const phone = await startPhone(room);
  try {
    phone.track();
    phone.api.start();
    phone.run(5);
    assert.equal(phone.api.cancel(), true);
    assert.equal(phone.api.running, false);
    assert.equal(phone.api.cancel(), false);
    phone.run(3);
    await screen.client.settle(150);
    assert.equal(screen.client.messages.filter((m) => m.channel === CHANNEL).length, 0);
    assert.equal(phone.api.summary(), null);
  } finally {
    phone.lens.stop();
    await screen.client.close();
  }

  const sp = page();
  const app = { ...measureApp, features: [{ name: 'measure', options: { fast: true } }] };
  const refused = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  try {
    assert.deepEqual(refused.results.map((r) => [r.name, r.ok]), [['measure', false]]);
    assert.match(refused.results[0].error, /measure.*no options/);
  } finally {
    refused.stop();
  }
});

test('measure: stop() removes the panel, buttons and listeners of both pages, even in the middle of a run', async () => {
  const s = await startSession();
  const phone = await s.addPhone();
  phone.api.start();
  phone.run(5);
  phone.lens.stop();
  assert.deepEqual(phone.p.root.children, [], 'the lens page is empty');
  assert.equal(phone.p.win.listenerCount, 0);
  assert.equal(phone.p.win.pendingFrames, 0);
  s.screen.stop();
  assert.deepEqual(s.sp.root.children, [], 'the screen page is empty');
  assert.equal(s.sp.win.listenerCount, 0);
  assert.equal(s.sp.win.pendingFrames, 0);
});
