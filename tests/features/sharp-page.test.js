// The `sharp` Feature on real pages: a Screen_Page and Lens_Pages joined
// through the real Server, in fake windows, plus raw phones that read the
// room's messages. The Feature module is the real one.
//
// The fake page cannot paint or decode pictures, so this file adds two small
// browser doubles: canvases whose getImageData returns the colour of the last
// filled rectangle (so a change of the App's background changes the scene),
// and a createImageBitmap that keeps the bytes it was given. Screen time is
// driven by hand with runFrames(1, time); every other wait is on a message.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startScreen, startLens, DEFAULT_SCENE, solveHomography, buildMarkerFrame, drawMarker, renderFrame, DICTIONARY,
  FEATURE_REGISTRY, MESSAGE_LIMIT, byteLength, featureChannel,
} from '../../lib/index.js';
import sharpApp, { look } from '../apps/sharp-app.js';
import { startTestServer, join, until } from '../helpers.js';
import { createFakeWindow, createFakeStorage } from '../fake-dom.js';

const { width: W, height: H } = DEFAULT_SCENE;
const CHANNEL = featureChannel('sharp');
const APP_CHANNEL = sharpApp.id;
const GREEN = look.background;
const VIEW_W = 960;
const VIEW_H = 540;
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
const TRUE_H = solveHomography(CORNERS.map((from, i) => ({ from, to: QUAD[i] }))).H;
const FRAME_MS = 33;
const WAIT = 5000;
// JPEG sizes the fake encoder gives: 10 parts (more than 8) and 3 parts.
const BIG = 430000;
const SMALL = 100000;
const partsFor = (bytes) => Math.ceil(Math.ceil(bytes / 3) * 4 / 60000);

let server;
before(async () => {
  server = await startTestServer();
});
after(() => server.close());

// ---- browser doubles ----------------------------------------------------------

function rgbOf(color) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(String(color));
  return m ? m.slice(1).map((h) => parseInt(h, 16)) : [255, 255, 255];
}

/** Canvases that remember what was drawn, and report the last fill colour as their pixels. */
function paintingCanvases(doc) {
  const canvases = [];
  const create = doc.createElement;
  doc.createElement = (tag) => {
    const el = create.call(doc, tag);
    if (tag !== 'canvas') return el;
    canvases.push(el);
    el.getContext('2d').getImageData = (x, y, w, h) => {
      const fill = el.ops.filter((op) => op.op === 'fillRect').at(-1);
      const [r, g, b] = rgbOf(fill?.fillStyle);
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < data.length; i += 4) data.set([r, g, b, 255], i);
      return { data, width: w, height: h };
    };
    return el;
  };
  return canvases;
}

/** createImageBitmap that keeps the bytes; each bitmap records close(). */
function fakeDecoder(win) {
  const bitmaps = [];
  win.createImageBitmap = async (blob) => {
    const bitmap = { width: 1600, height: 900, bytes: new Uint8Array(await blob.arrayBuffer()), closed: false, close() { bitmap.closed = true; } };
    bitmaps.push(bitmap);
    return bitmap;
  };
  return bitmaps;
}

// ---- what the camera sees ---------------------------------------------------

const pictures = new Map();
function markerPicture(block) {
  if (!pictures.has(block)) {
    const pixels = new Uint8Array(W * H).fill(170);
    for (const m of buildMarkerFrame(W, H, block)) drawMarker(pixels, W, H, m.x, m.y, m.size, DICTIONARY[m.id]);
    pictures.set(block, renderFrame({ scenePixels: pixels, sceneW: W, sceneH: H, H: TRUE_H, width: VIEW_W, height: VIEW_H, samples: 2 }).gray);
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

function page(options) {
  const { win, doc } = createFakeWindow(options);
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  const canvases = paintingCanvases(doc);
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, canvases, location, search: new URLSearchParams() };
}

/** The copies a phone has seen on "loupe:sharp", by version, from raw messages. */
function copiesIn(messages) {
  const byVersion = new Map();
  for (const m of messages) {
    if (m.t !== 'all' || m.channel !== CHANNEL) continue;
    const { v, i, n } = m.body;
    if (!byVersion.has(v)) byVersion.set(v, { v, n, parts: new Map(), messages: [] });
    const copy = byVersion.get(v);
    copy.parts.set(i, m.body.data);
    copy.messages.push(m);
  }
  return [...byVersion.values()].map((c) => ({ ...c, complete: c.parts.size === c.n }));
}

async function startSession() {
  look.background = GREEN;
  const jpeg = { size: BIG };
  const sp = page({ blobSize: () => jpeg.size });
  sp.win.sessionStorage = createFakeStorage();
  const screen = await startScreen({ root: sp.root, app: sharpApp, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, WAIT, 'the screen hosts its room');
  const watcher = await join(server, screen.roomId);
  const phones = [];
  let markers = 0;
  const s = {
    sp, screen, jpeg, watcher, phones,
    api: screen.features.sharp,
    frame: (time) => sp.win.runFrames(1, time),
    encodes: () => sp.canvases.flatMap((c) => c.ops.filter((op) => op.op === 'toBlob').map((op) => ({ canvas: c, ...op }))),
    copies: () => copiesIn(watcher.client.messages),
    /** Waits until the watcher holds `count` complete copies; returns the last. */
    async copy(count) {
      await until(() => s.copies().filter((c) => c.complete).length >= count, WAIT, `copy ${count} at the watcher`);
      return s.copies().filter((c) => c.complete)[count - 1];
    },
    /** Sends an App message after everything the screen sent so far; resolves when `client` (raw) has it. */
    async barrier(client) {
      const body = `mark-${++markers}`;
      screen.client.sendToAll(body);
      await client.waitFor((m) => m.t === 'all' && m.channel === APP_CHANNEL && m.body === body, WAIT);
      return body;
    },
    async addPhone() {
      const p = page();
      const bitmaps = fakeDecoder(p.win);
      const camera = createCamera(p.doc);
      const lens = await startLens({ root: p.root, app: sharpApp, room: screen.roomId, location: p.location, search: p.search, frameSource: camera });
      assert.equal(lens.ok, true, lens.error);
      // What the phone receives on the Feature_Channel, read through its public room client.
      const received = [];
      lens.client.feature('sharp').on(({ body }) => received.push(body));
      const appMessages = [];
      lens.client.on('message', ({ body }) => appMessages.push(body));
      await until(() => lens.block === screen.block && lens.client.touchesAllowed(), WAIT, 'the lens joins the room');
      let clock = 0;
      const phone = {
        p, lens, camera, bitmaps, received, appMessages,
        api: lens.features.sharp,
        run(n = 1) {
          for (let i = 0; i < n; i++) p.win.runFrames(1, (clock += FRAME_MS));
        },
        tool: () => p.root.findAll('loupe-tool').find((t) => t.getAttribute('aria-label') === 'Sharp copy'),
        /** The bitmaps the lens drew this frame, with where they went. */
        drawn() {
          for (const c of p.canvases) c.ops.length = 0;
          phone.run(1);
          return p.canvases.flatMap((c) => c.ops.filter((op) => op.op === 'drawImage' && bitmaps.includes(op.source)));
        },
        /** Waits until every App message sent so far by the screen has reached this lens. */
        async barrier() {
          const body = `lens-mark-${++markers}`;
          screen.client.sendToAll(body);
          await until(() => appMessages.includes(body), WAIT, 'the lens gets the App message');
        },
      };
      camera.show(markerPicture(screen.block));
      phone.run(3);
      assert.equal(lens.status, 'tracking');
      phones.push(phone);
      return phone;
    },
    async close() {
      look.background = GREEN;
      for (const phone of phones) phone.lens.stop();
      screen.stop();
      await watcher.client.close();
    },
  };
  return s;
}

const decode = (copy) => Buffer.from([...copy.parts.keys()].sort((a, b) => a - b).map((i) => copy.parts.get(i)).join(''), 'base64');

// ---- tests ------------------------------------------------------------------

test('sharp is listed for both pages; a copy of the scene alone goes out at 1600 px and quality 0.82, in parts within the Message_Limit', async () => {
  assert.deepEqual(FEATURE_REGISTRY.sharp.pages, ['screen', 'lens']);
  const s = await startSession();
  try {
    assert.equal(s.api.latest(), null, 'nothing sent before the first frame');
    s.frame(0);
    const encodes = s.encodes();
    assert.equal(encodes.length, 1, 'one picture is encoded');
    const [{ canvas, type, quality }] = encodes;
    assert.deepEqual([canvas.width, canvas.height, type, quality], [1600, 900, 'image/jpeg', 0.82]);
    // Only the App's own scene: its background and no Marker_Frame (no dark Marker squares).
    const fills = canvas.ops.filter((op) => op.op === 'fillRect').map((op) => op.fillStyle);
    assert.ok(fills.includes(GREEN), 'the App scene is in the picture');
    assert.ok(!fills.includes('#000'), 'the Marker_Frame is not in the picture');

    const copy = await s.copy(1);
    assert.equal(copy.n, partsFor(BIG));
    assert.ok(copy.n > 8, `a large copy needs ${copy.n} parts`);
    for (const m of copy.messages) {
      const size = byteLength(JSON.stringify(m));
      assert.ok(size <= MESSAGE_LIMIT, `part ${m.body.i} is ${size} bytes`);
      assert.equal(m.retain, `sc:${m.body.i}`);
      assert.deepEqual([m.body.w, m.body.h], [1600, 900]);
    }
    const bytes = decode(copy);
    assert.equal(bytes.length, BIG, 'the parts join to the whole JPEG');
    assert.deepEqual([...bytes.subarray(0, 2), ...bytes.subarray(-2)], [0xff, 0xd8, 0xff, 0xd9]);
    assert.deepEqual(s.api.latest(), { v: copy.v, n: copy.n, width: 1600, height: 900 });
  } finally {
    await s.close();
  }
});

test('a copy goes out only when the scene changed, and at most once per second', async () => {
  const s = await startSession();
  try {
    s.jpeg.size = SMALL;
    s.frame(0);
    await s.copy(1);
    for (const t of [200, 400, 900]) s.frame(t);
    look.background = '#2060c0';
    s.frame(950);
    assert.equal(s.encodes().length, 1, 'no copy within a second of the last');
    s.frame(1000);
    assert.equal(s.encodes().length, 2, 'the changed scene is sent once the second is over');
    await s.copy(2);
    look.background = '#c04020';
    s.frame(1500);
    look.background = '#802090';
    s.frame(1900);
    assert.equal(s.encodes().length, 2, 'two changes within the second wait');
    s.frame(2000);
    assert.equal(s.encodes().length, 3, 'and make one copy');
    await s.copy(3);
    for (const t of [3000, 4000, 5000, 6500]) s.frame(t);
    assert.equal(s.encodes().length, 3, 'an unchanged scene sends nothing');
    await s.barrier(s.watcher.client);
    const versions = s.copies().map((c) => c.v);
    assert.equal(versions.length, 3);
    assert.equal(new Set(versions.map((v) => v.split('-')[0])).size, 1, 'one epoch per page');
    assert.deepEqual(versions.map((v) => Number(v.split('-')[1])), [1, 2, 3]);
  } finally {
    await s.close();
  }
});

test('sendNow sends a new copy at once, and encodes never overlap', async () => {
  const s = await startSession();
  try {
    s.jpeg.size = SMALL;
    s.frame(0);
    await s.copy(1);
    s.frame(1200); // unchanged: nothing
    assert.equal(s.encodes().length, 1);
    s.api.sendNow();
    assert.equal(s.encodes().length, 2, 'sendNow encodes without waiting for a frame or a change');
    s.api.sendNow();
    assert.equal(s.encodes().length, 2, 'a second sendNow waits for the encode under way');
    await s.copy(3);
    assert.equal(s.encodes().length, 3);
    assert.equal(s.api.latest().v, s.copies()[2].v);
  } finally {
    await s.close();
  }
});

test('after a smaller copy the relay keeps only its parts, and a joining or rejoining phone gets only those', async () => {
  const s = await startSession();
  let late = null;
  let back = null;
  try {
    s.frame(0);
    const first = await s.copy(1);
    assert.equal(first.n, partsFor(BIG));
    s.jpeg.size = SMALL;
    look.background = '#2060c0';
    s.frame(1000);
    const second = await s.copy(2);
    assert.equal(second.n, partsFor(SMALL));
    await s.barrier(s.watcher.client);

    const replayed = async (client) => {
      const mark = await s.barrier(client);
      const upTo = client.messages.slice(0, client.messages.findIndex((m) => m.body === mark));
      return upTo.filter((m) => m.t === 'all' && m.channel === CHANNEL);
    };
    late = await join(server, s.screen.roomId);
    const toLate = await replayed(late.client);
    assert.deepEqual(toLate.map((m) => m.retain).sort(), ['sc:0', 'sc:1', 'sc:2']);
    assert.ok(toLate.every((m) => m.body.v === second.v), 'no part of the earlier copy');

    await s.watcher.client.close();
    back = await join(server, s.screen.roomId, s.watcher.token);
    assert.equal(back.resumed, true);
    const toBack = await replayed(back.client);
    assert.deepEqual(toBack.map((m) => m.retain).sort(), ['sc:0', 'sc:1', 'sc:2']);
    assert.ok(toBack.every((m) => m.body.v === second.v));
  } finally {
    await back?.client.close();
    await late?.client.close();
    await s.close();
  }
});

test('a phone that joins later draws the latest copy under the App layer, and still after it rejoins', async () => {
  const s = await startSession();
  try {
    s.frame(0);
    await s.copy(1);
    s.jpeg.size = SMALL;
    look.background = '#2060c0';
    s.frame(1000);
    const second = await s.copy(2);
    await s.barrier(s.watcher.client); // the removals that follow the parts are handled too

    const phone = await s.addPhone();
    await until(() => phone.api.copy() !== null, WAIT, 'the lens decodes the copy');
    assert.deepEqual(phone.api.copy(), { v: second.v, width: 1600, height: 900 });
    assert.equal(phone.bitmaps.length, 1, 'one copy decoded');
    assert.deepEqual(Buffer.from(phone.bitmaps[0].bytes), decode(second), 'the bytes of the latest copy');
    assert.ok(phone.received.every((b) => b.v === second.v), 'no part of the earlier copy reached the phone');

    // Drawn in scene coordinates on the layer, which is warped onto the screen area.
    const drawn = phone.drawn();
    assert.equal(drawn.length, 1);
    assert.equal(drawn[0].source, phone.bitmaps[0]);
    assert.deepEqual(drawn[0].args, [0, 0, W, H]);

    // The phone loses its link and rejoins: the replay is the same copy, so nothing changes.
    const before = phone.received.length;
    let welcomed = false;
    phone.lens.client.on('welcome', () => {
      welcomed = true;
    });
    phone.lens.dropLink();
    await until(() => welcomed, WAIT, 'the lens rejoins');
    await phone.barrier();
    assert.ok(phone.received.length > before, 'the relay replayed the copy');
    assert.ok(phone.received.every((b) => b.v === second.v), 'only parts of the latest copy');
    assert.equal(phone.bitmaps.length, 1, 'a copy already drawn is not decoded again');
    assert.equal(phone.drawn()[0].source, phone.bitmaps[0]);
  } finally {
    await s.close();
  }
});

test('incomplete or mixed-version parts keep the last copy; a complete new version replaces it', async () => {
  const s = await startSession();
  try {
    s.jpeg.size = SMALL;
    s.frame(0);
    const first = await s.copy(1);
    const phone = await s.addPhone();
    await until(() => phone.api.copy()?.v === first.v, WAIT, 'the first copy');
    const host = s.screen.client.feature('sharp');
    const part = (v, i, n, data) => ({ v, i, n, w: 1600, h: 900, data });

    host.sendRetained('sc:0', part('other-1', 0, 2, '/9j/'), { parts: true }); // half of a copy
    host.sendRetained('sc:1', part('other-2', 1, 2, '2Q=='), { parts: true }); // half of another
    await phone.barrier();
    assert.equal(phone.api.copy().v, first.v, 'two halves of different versions do not make a copy');
    assert.equal(phone.bitmaps.length, 1);
    assert.equal(phone.drawn()[0].source, phone.bitmaps[0]);

    host.sendRetained('sc:0', part('other-2', 0, 2, '/9j/'), { parts: true });
    await until(() => phone.api.copy()?.v === 'other-2', WAIT, 'the complete new version');
    assert.deepEqual([...phone.bitmaps[1].bytes], [0xff, 0xd8, 0xff, 0xd9]);
    assert.equal(phone.bitmaps[0].closed, true, 'the old copy is released');
    assert.equal(phone.drawn()[0].source, phone.bitmaps[1]);
  } finally {
    await s.close();
  }
});

test('the Sharp copy tool turns the drawing off and on', async () => {
  const s = await startSession();
  try {
    s.jpeg.size = SMALL;
    s.frame(0);
    await s.copy(1);
    const phone = await s.addPhone();
    await until(() => phone.api.copy() !== null, WAIT, 'the copy');
    const tool = phone.tool();
    assert.ok(tool, 'the lens shows a Sharp copy tool');
    assert.equal(tool.getAttribute('aria-pressed'), 'true');
    assert.equal(phone.drawn().length, 1);
    tool.click();
    assert.equal(phone.api.isShown(), false);
    assert.equal(tool.getAttribute('aria-pressed'), 'false');
    assert.equal(phone.drawn().length, 0, 'nothing drawn with the tool off');
    tool.click();
    assert.equal(phone.drawn().length, 1, 'drawn again with the tool on');
    phone.api.setShown(false);
    assert.equal(phone.drawn().length, 0, 'the App can turn it off too');
    phone.api.setShown(true);

    // Without a Homography in use nothing is drawn, and the copy is kept.
    phone.camera.show(new Uint8Array(VIEW_W * VIEW_H).fill(90));
    phone.run(25);
    assert.equal(phone.lens.status, 'tracking-lost');
    assert.equal(phone.drawn().length, 0);
    phone.camera.show(markerPicture(s.screen.block));
    phone.run(3);
    assert.equal(phone.drawn().length, 1);
  } finally {
    await s.close();
  }
});

test('stop() removes the tool, the listeners and the frames of both pages, and nothing more is sent', async () => {
  const s = await startSession();
  s.jpeg.size = SMALL;
  s.frame(0);
  await s.copy(1);
  const phone = await s.addPhone();
  await until(() => phone.api.copy() !== null, WAIT, 'the copy');
  phone.lens.stop();
  assert.deepEqual(phone.p.root.children, [], 'the lens page is empty');
  assert.equal(phone.p.win.listenerCount, 0);
  assert.equal(phone.p.win.pendingFrames, 0);
  assert.equal(phone.bitmaps[0].closed, true, 'the copy is released');

  const api = s.api;
  s.screen.stop();
  assert.deepEqual(s.sp.root.children, [], 'the screen page is empty');
  assert.equal(s.sp.win.listenerCount, 0);
  assert.equal(s.sp.win.pendingFrames, 0);
  api.sendNow();
  assert.equal(s.encodes().length, 1, 'sendNow after stop() does nothing');
  look.background = GREEN;
  await s.watcher.client.close();
});
