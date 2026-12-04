// Several screens in one room, through the pages: a second and a third
// screen page join the room of the first with their own Marker blocks and the
// same join QR code; Q shows and hides that code; and the lens follows the
// screen whose Markers it sees, with the App, the Features and sendToHost
// following it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startScreen, startLens, DEFAULT_SCENE, solveHomography, mapPoint, buildMarkerFrame, markerSize, drawMarker, renderFrame,
  DICTIONARY, blockIndexForScreen,
} from '../lib/index.js';
import minimalApp from './apps/minimal-app.js';
import featuresApp from './apps/features-app.js';
import { createProbeFeature } from './features/probe-feature.js';
import { startTestServer, connect, host, until } from './helpers.js';
import { createFakeWindow } from './fake-dom.js';

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
// Where the camera sees the scene corners of whichever screen it points at, in picture pixels.
const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
const TRUE_H = solveHomography(CORNERS.map((from, i) => ({ from, to: QUAD[i] }))).H;
const FRAME_MS = 33;

let server;
let roomCounter = 0;
const newRoom = () => `screen-pages-${++roomCounter}`;

before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// A fake page served by the test server, with an empty element to mount into.
function page(search = new URLSearchParams()) {
  const { win, doc } = createFakeWindow();
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search };
}

/** Keeps the window's keydown listeners, so a test can press keys on the page. */
function keyboard(win) {
  const listeners = [];
  const add = win.addEventListener;
  win.addEventListener = (type, fn) => {
    if (type === 'keydown') listeners.push(fn);
    add(type, fn);
  };
  return {
    press(key, extra = {}) {
      for (const fn of [...listeners]) fn({ type: 'keydown', key, target: null, ...extra });
    },
  };
}

/** The camera picture of a scene showing the Marker_Frame of `block` (Marker_Size `size`). */
function markerPicture(block, size = markerSize(W, H)) {
  const pixels = new Uint8Array(W * H).fill(170);
  for (const m of buildMarkerFrame(W, H, block, size)) drawMarker(pixels, W, H, m.x, m.y, m.size, DICTIONARY[m.id]);
  return renderFrame({ scenePixels: pixels, sceneW: W, sceneH: H, H: TRUE_H, width: VIEW_W, height: VIEW_H, samples: 2 }).gray;
}

/** A frame source like the real camera: show(gray) sets what it sees from the next frame. */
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

/** The scene corners land where the camera sees them. */
function glued(toCss, label) {
  CORNERS.forEach((c, i) => {
    const p = toCss(c);
    assert.ok(p, `${label}, corner ${i}: got no point`);
    assert.ok(Math.hypot(p.x - QUAD[i].x, p.y - QUAD[i].y) <= 2, `${label}, corner ${i}: (${p.x.toFixed(1)}, ${p.y.toFixed(1)})`);
  });
}

/** Adds a raw screen to an existing room. Resolves to { client, number }. */
async function addScreen(room) {
  const client = await connect(server);
  client.send({ t: 'host', room, add: true });
  const screen = await client.next('screen');
  return { client, number: screen.number };
}

test('a second and a third screen page join the room of the first, each with its own Marker block and the same join QR code', async () => {
  const pages = [page()];
  const first = await startScreen({ root: pages[0].root, app: minimalApp, location: pages[0].location, search: pages[0].search });
  assert.equal(first.ok, true, first.error);
  await until(() => first.client.state === 'connected', 2000, 'the first screen hosts its room');
  const others = [];
  try {
    for (const options of [{ search: new URLSearchParams({ room: first.roomId }) }, { room: first.roomId }]) {
      const p = page(options.search);
      pages.push(p);
      const screen = await startScreen({ root: p.root, app: minimalApp, location: p.location, search: p.search, room: options.room });
      assert.equal(screen.ok, true, screen.error);
      others.push(screen);
      await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen joins the room');
    }
    const all = [first, ...others];
    assert.deepEqual(all.map((s) => s.roomId), [first.roomId, first.roomId, first.roomId], 'one room');
    assert.equal(new Set(all.map((s) => s.screenNumber)).size, 3, 'three Screen_Numbers');
    assert.equal(new Set(all.map((s) => s.block)).size, 3, 'three Marker blocks');
    for (const s of all) assert.equal(s.block, blockIndexForScreen(s.screenNumber));
    for (const s of others) assert.equal(s.joinUrl, first.joinUrl, 'the join QR code of every screen leads to the same room');
    assert.equal(new URL(first.joinUrl).searchParams.get('room'), first.roomId);

    // A fourth screen page finds the room full and says so.
    const p = page(new URLSearchParams({ room: first.roomId }));
    pages.push(p);
    const fourth = await startScreen({ root: p.root, app: minimalApp, location: p.location, search: p.search });
    others.push(fourth);
    await until(() => fourth.client.state === 'stopped', 2000, 'the fourth screen stops');
    assert.equal(p.root.dataset.status, 'room-full');
  } finally {
    first.stop();
    for (const s of others) s.stop();
  }
  for (const p of pages) assert.equal(p.win.listenerCount, 0, 'no window listener is left');
});

test('Q on the screen page shows and hides the join QR code, unless a modifier is held or a text field has the key', async () => {
  const p = page();
  const keys = keyboard(p.win);
  const screen = await startScreen({ root: p.root, app: minimalApp, location: p.location, search: p.search });
  assert.equal(screen.ok, true, screen.error);
  try {
    const panel = p.root.querySelector('div.loupe-join');
    assert.equal(screen.joinShown, true, 'the code is shown at the start');
    keys.press('q');
    assert.equal(screen.joinShown, false);
    assert.equal(panel.hidden, true, 'the panel is hidden');
    keys.press('Q');
    assert.equal(screen.joinShown, true, 'a capital Q works too');
    keys.press('q', { ctrlKey: true });
    keys.press('q', { repeat: true });
    keys.press('q', { target: { tagName: 'INPUT' } });
    keys.press('w');
    assert.equal(screen.joinShown, true, 'other keys, held modifiers and text fields change nothing');
  } finally {
    screen.stop();
  }
  assert.equal(p.win.listenerCount, 0, 'the key listener is removed');
});

test('the lens follows the screen whose Markers it sees: tracking, Marker_Frame, Phone_Colour, hooks and sendToHost all switch with it', async () => {
  const room = newRoom();
  const first = await host(server, room);
  const second = await addScreen(room);
  // The second screen shows larger Markers; the first keeps the default.
  const bigSize = markerSize(W, H) + 12;
  second.client.send({ t: 'all', channel: 'loupe:phone', body: { size: bigSize, seq: 1 }, retain: 'marker-frame' });

  const p = page();
  const camera = createCamera(p.doc);
  const probe = createProbeFeature({ document: p.doc, window: p.win });
  const appChanges = [];
  const app = { ...featuresApp, lens: { ...featuresApp.lens, onScreenChange: (change) => appChanges.push(change) } };
  let api = null;
  app.lens.setup = (a) => {
    api = a;
  };
  const lens = await startLens({
    root: p.root, app, room, location: p.location, search: p.search, frameSource: camera, importFeature: async () => probe,
  });
  assert.equal(lens.ok, true, lens.error);
  let clock = 0;
  const run = (n) => {
    for (let i = 0; i < n; i++) p.win.runFrames(1, (clock += FRAME_MS));
  };
  try {
    await until(() => lens.screens.length === 2 && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
    const ctx = probe.runs[0].context;
    const featureChanges = [];
    const frames = [];
    ctx.onScreenChange((change) => featureChanges.push(change));
    ctx.markerLayout.onFrame((info) => frames.push(info));
    assert.deepEqual(lens.screens, [first.number, second.number]);
    assert.equal(lens.screenNumber, first.number, 'the lens starts at the room\'s first screen');
    assert.deepEqual(appChanges, [{ screen: first.number, previous: null }], 'the App heard the first screen');

    // Each screen gives the phone its own colour.
    const phoneId = lens.phoneId;
    first.client.send({ t: 'to', phoneId, channel: 'loupe:phone', body: { color: '#e44' } });
    second.client.send({ t: 'to', phoneId, channel: 'loupe:phone', body: { color: '#4e4' } });
    await until(() => ctx.phoneColor() === '#e44', 2000, 'the colour of the first screen');

    camera.show(markerPicture(blockIndexForScreen(first.number)));
    run(3);
    assert.equal(lens.status, 'tracking');
    glued(lens.sceneToCss, 'the first screen');
    assert.equal(ctx.markerLayout.get()[0][0].size, markerSize(W, H));

    // The phone turns to the second screen.
    camera.show(markerPicture(blockIndexForScreen(second.number), bigSize));
    run(3);
    assert.equal(lens.screenNumber, second.number);
    assert.equal(api.screenNumber(), second.number, 'the App api names the screen in view');
    assert.equal(ctx.screenNumber(), second.number, 'and so does the Feature_Context');
    assert.equal(lens.block, blockIndexForScreen(second.number));
    assert.equal(lens.status, 'tracking');
    glued(lens.sceneToCss, 'the second screen, with its own Marker_Size');
    assert.equal(ctx.markerLayout.get()[0][0].size, bigSize, 'the layout is the second screen\'s');
    assert.equal(frames.at(-1).size, bigSize, 'the Features heard the second screen\'s Marker_Frame');
    assert.equal(frames.at(-1).screen, second.number);
    // The second screen's colour message may still be on its way under load: wait for it rather than race it.
    await until(() => ctx.phoneColor() === '#4e4', 2000, 'the Phone_Colour of the second screen');
    const change = { screen: second.number, previous: first.number };
    assert.deepEqual(featureChanges, [change]);
    assert.deepEqual(appChanges.at(-1), change);

    // Messages go to the screen in view, from the App and from a Feature.
    api.sendToHost({ hello: 2 });
    ctx.room.sendToHost({ feature: 2 });
    assert.deepEqual((await second.client.next('up')).body, { hello: 2 });
    assert.deepEqual((await second.client.next('up')).body, { feature: 2 });

    // And back to the first.
    camera.show(markerPicture(blockIndexForScreen(first.number)));
    run(3);
    assert.equal(lens.screenNumber, first.number);
    glued(lens.sceneToCss, 'the first screen again');
    api.sendToHost({ hello: 1 });
    assert.deepEqual((await first.client.next('up')).body, { hello: 1 });
    assert.equal(second.client.messages.filter((m) => m.t === 'up').length, 2, 'the second screen got only its own messages');
    assert.deepEqual(featureChanges.at(-1), { screen: first.number, previous: second.number });
  } finally {
    lens.stop();
    await Promise.all([first.client.close(), second.client.close()]);
  }
});

test('a lens in a room with one screen sees no change: one screen, no tags, and its messages go to that screen', async () => {
  const room = newRoom();
  const only = await host(server, room);
  const p = page();
  const camera = createCamera(p.doc);
  const received = [];
  let api = null;
  const app = {
    ...minimalApp,
    lens: {
      ...minimalApp.lens,
      setup(a) {
        api = a;
      },
      onMessage: (body, info) => received.push(info),
    },
  };
  const lens = await startLens({ root: p.root, app, room, location: p.location, search: p.search, frameSource: camera });
  assert.equal(lens.ok, true, lens.error);
  try {
    // The screen list comes in its own message after the welcome, so wait for it too.
    await until(() => lens.client.touchesAllowed() && lens.screens.length === 1, 2000, 'the lens joins the room and hears its screen');
    assert.deepEqual(lens.screens, [only.number]);
    assert.equal(api.screenNumber(), only.number);
    only.client.send({ t: 'all', channel: minimalApp.id, body: 1 });
    await until(() => received.length === 1, 2000, 'the App message');
    assert.deepEqual(received[0], { from: null, retained: null }, 'no screen tag in a room with one screen');
    api.sendToHost('hi');
    assert.deepEqual(await only.client.next('up'), { t: 'up', channel: minimalApp.id, body: 'hi', from: lens.phoneId });
  } finally {
    lens.stop();
    await only.client.close();
  }
});
