// The `marker-size` Feature through the real Server: a real Screen_Page and
// several Lens_Pages in fake windows, a Simulated_Camera that sees the Marker
// frame, and a raw phone that watches the room. The real Feature module is
// loaded by the pages; nothing is replaced.
//
// The decisions are checked through what a person and the room can see: the
// reports on the wire, the size the screen announces and draws, and where each
// lens puts the screen while the size changes. Time is real (the Feature
// reports once a second and waits 2.5 s), so the tests take a few seconds.
//
// To test a Feature of your own the same way: start the screen and the lenses
// with startScreen and startLens on one room, give each lens a frame source
// of your own, and move the animation frames of each fake window by hand.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startScreen, startLens, loadFeatureLogic, DEFAULT_SCENE, solveHomography, mapPoint, drawMarker, renderFrame, DICTIONARY,
  frameGeometry, buildWindowFrame,
} from '../../lib/index.js';
import markerSizeApp from '../apps/marker-size-app.js';
import { startTestServer, host, join, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

const { markerLayout, markerSizeForScale } = await loadFeatureLogic('marker-size');

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const FRAME_MS = 33;
const CHANNEL = 'loupe:marker-size';
const PHONE = 'loupe:phone';
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
// Where the camera sees the scene's corners, in picture pixels (one picture pixel is one CSS pixel).
const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
const TRUE_H = solveHomography(CORNERS.map((from, i) => ({ from, to: QUAD[i] }))).H;
const BASE = markerSizeForScale(1, W, H); // 108: the Marker_Size of a frame laid along the scene's own edge (a screen with no window)

// The screen page of the main test is a 1600 x 700 window: the strip and the Markers along its edges,
// the scene inside. The camera is fixed: it sees the four window corners at WINDOW_QUAD, in picture pixels.
const WIN_W = 1600;
const WIN_H = 700;
const WINDOW_QUAD = [{ x: 40, y: 70 }, { x: 920, y: 60 }, { x: 930, y: 480 }, { x: 30, y: 470 }];
const WINDOW_CORNERS = [{ x: 0, y: 0 }, { x: WIN_W, y: 0 }, { x: WIN_W, y: WIN_H }, { x: 0, y: WIN_H }];
const WINDOW_H = solveHomography(WINDOW_CORNERS.map((from, i) => ({ from, to: WINDOW_QUAD[i] }))).H;
const geoOf = (scale) => frameGeometry({ sceneW: W, sceneH: H, winW: WIN_W, winH: WIN_H, scale });
const GROWN = geoOf(1.2).size; // the Marker_Size in scene units after the first grow step
/** Where the camera sees the scene's corners, in picture pixels, while the screen shows the frame of scale. */
function truthAt(scale) {
  const { fit } = geoOf(scale);
  return CORNERS.map((c) => mapPoint(WINDOW_H, { x: fit.offsetX + fit.scale * c.x, y: fit.offsetY + fit.scale * c.y }));
}
const windowPictures = new Map();
/** The camera picture of the screen window showing the frame of scale: strip, Markers and the scene in between. */
function windowPicture(block, scale) {
  const key = `${block}:${scale}`;
  if (!windowPictures.has(key)) {
    const { fit, stripPx, win, size } = geoOf(scale);
    const pixels = new Uint8Array(WIN_W * WIN_H).fill(170);
    for (let y = 0; y < WIN_H; y++) {
      for (let x = 0; x < WIN_W; x++) if (x < stripPx || y < stripPx || x >= WIN_W - stripPx || y >= WIN_H - stripPx) pixels[y * WIN_W + x] = 255;
    }
    for (const m of buildWindowFrame(win, block, size)) {
      drawMarker(pixels, WIN_W, WIN_H, fit.offsetX + fit.scale * m.x, fit.offsetY + fit.scale * m.y, fit.scale * m.size, DICTIONARY[m.id]);
    }
    windowPictures.set(key, renderFrame({ scenePixels: pixels, sceneW: WIN_W, sceneH: WIN_H, H: WINDOW_H, width: VIEW_W, height: VIEW_H, samples: 2 }).gray);
  }
  return windowPictures.get(key);
}

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// ---- what the camera sees ---------------------------------------------------

const BLANK = new Uint8Array(VIEW_W * VIEW_H).fill(90);
const pictures = new Map();
/** The camera picture of a scene whose frame lies along its own edge (no window), for a screen that sends no window. */
function markerPicture(block, size) {
  const key = `${block}:${size}`;
  if (!pictures.has(key)) {
    const pixels = new Uint8Array(W * H).fill(170);
    for (const m of markerLayout(W, H, block, size)) drawMarker(pixels, W, H, m.x, m.y, m.size, DICTIONARY[m.id]);
    pictures.set(key, renderFrame({ scenePixels: pixels, sceneW: W, sceneH: H, H: TRUE_H, width: VIEW_W, height: VIEW_H, samples: 2 }).gray);
  }
  return pictures.get(key);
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
    picture,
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

/** A phone: a Lens_Page with a Simulated_Camera, driven by hand. */
async function startPhone(room, { show = null } = {}) {
  const p = page();
  const camera = createCamera(p.doc);
  const lens = await startLens({ root: p.root, app: markerSizeApp, room, location: p.location, search: p.search, frameSource: camera });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block !== null && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
  const phone = {
    p, camera, lens,
    api: lens.features['marker-size'],
    clock: 0,
    error: [], // Tracking_Error of each frame, in px RMS; null when the screen was not found
    run() {
      p.win.runFrames(1, (phone.clock += FRAME_MS));
    },
    stop() {
      lens.stop();
    },
  };
  if (show) camera.show(show(lens.block));
  return phone;
}

/** RMS distance in CSS px between where the lens puts the scene corners and where the camera sees them (	ruth, four picture points); null when it has no Homography. */
function trackingError(lens, truth) {
  let sum = 0;
  for (let i = 0; i < CORNERS.length; i++) {
    const at = lens.sceneToCss(CORNERS[i]);
    if (!at) return null;
    sum += (at.x - truth[i].x) ** 2 + (at.y - truth[i].y) ** 2;
  }
  return Math.sqrt(sum / CORNERS.length);
}

/** Runs `step` every 30 ms until the returned stop() is called. */
function every(step, ms = 30) {
  const timer = setInterval(step, ms);
  return () => clearInterval(timer);
}

const reportsOf = (client) => client.messages.filter((m) => m.t === 'up' && m.channel === CHANNEL);
const sizeMessages = (client) => client.messages.filter((m) => m.t === 'all' && m.channel === PHONE && m.retain === 'marker-frame');
const darkSquares = (canvas) => canvas.ops.filter((o) => o.op === 'fillRect' && o.fillStyle === '#000');

let rooms = 0;
const nextRoom = () => `marker-size-${process.pid}-${++rooms}`;

// ---- reports ----------------------------------------------------------------

test('marker-size: a phone reports once a second on its own channel, with tracking, the median Marker side and the time since Markers', async () => {
  const room = nextRoom();
  const screen = await host(server, room);
  const stamps = [];
  screen.client.ws.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    if (m.t === 'up' && m.channel === CHANNEL) stamps.push(Date.now());
  });
  const phone = await startPhone(room, { show: (block) => markerPicture(block, BASE) });
  const stop = every(() => phone.run());
  try {
    await until(() => reportsOf(screen.client).length >= 3, 5000, 'three reports');
    stop();
    const reports = reportsOf(screen.client);
    for (const m of reports) {
      assert.deepEqual(Object.keys(m.body).sort(), ['medianPx', 'sinceMarkersMs', 'tracking']);
      assert.equal(m.body.tracking, true, 'the camera sees the screen');
      assert.ok(m.body.medianPx > 25 && m.body.medianPx < 70, `the median Marker side ${m.body.medianPx} px`);
      assert.ok(m.body.sinceMarkersMs < 500, `Markers seen ${m.body.sinceMarkersMs} ms ago`);
    }
    for (let i = 1; i < 3; i++) {
      const gap = stamps[i] - stamps[i - 1];
      assert.ok(gap >= 800 && gap <= 1300, `${gap} ms between reports`);
    }
    // The Feature_Api tells what the phone's own text shows.
    assert.equal(phone.api.tracking, true);
    assert.ok(phone.api.medianPx > 25 && phone.api.medianPx < 70, `the phone sees ${phone.api.medianPx} px`);
  } finally {
    stop();
    phone.stop();
    await screen.client.close();
  }
});

test('marker-size: a phone that cannot see the screen reports no tracking, no Markers and a growing time since Markers', async () => {
  const room = nextRoom();
  const screen = await host(server, room);
  const phone = await startPhone(room, { show: () => BLANK });
  const stop = every(() => phone.run());
  try {
    await until(() => reportsOf(screen.client).length >= 3, 5000, 'three reports');
    stop();
    const bodies = reportsOf(screen.client).map((m) => m.body);
    for (const b of bodies) {
      assert.equal(b.tracking, false);
      assert.equal(b.medianPx, 0);
    }
    bodies.slice(1).forEach((b, i) => assert.ok(b.sinceMarkersMs - bodies[i].sinceMarkersMs >= 800, 'the time since Markers keeps growing'));
    assert.ok(bodies[2].sinceMarkersMs >= 1800);
  } finally {
    stop();
    phone.stop();
    await screen.client.close();
  }
});

// ---- the decision, through the screen and several phones ----------------------

test('marker-size: a phone without Markers for 2.5 s grows the Marker_Scale by 1.2; the retained size reaches every phone before the new Markers are drawn, and every lens frame of the change tracks within 1.0 px', async () => {
  const sp = page({ wide: true });
  const screen = await startScreen({ root: sp.root, app: markerSizeApp, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  const feature = screen.features['marker-size'];
  assert.equal(screen.results[0].ok, true, screen.results[0].error);
  const sizeMetric = () => screen.metrics.entries().find((e) => e.name === 'marker size').value;

  // The screen shows the default frame, 24 Markers.
  const drawScreen = (time = 0) => {
    screen.canvas.ops.length = 0;
    sp.win.runFrames(1, time);
    const squares = darkSquares(screen.canvas);
    screen.canvas.ops.length = 0; // from here on, anything in ops was drawn later
    return squares;
  };
  const before = drawScreen();
  assert.equal(before.length, 24);
  assert.equal(before[0].w, geoOf(1).size);
  assert.equal(feature.scale, 1);
  assert.equal(feature.size, geoOf(1).size);

  // A watcher in the room, like a phone that only listens.
  const watcher = await join(server, screen.roomId);
  // Two phones that see the screen and one that sees nothing.
  const seeing = [await startPhone(screen.roomId), await startPhone(screen.roomId)];
  const blind = await startPhone(screen.roomId);
  const phones = [...seeing, blind];
  // Each seeing phone starts with the camera on the screen's first frame; 	ruth is where the camera sees the scene's corners now.
  const show = (ph, scale) => {
    ph.camera.show(windowPicture(ph.lens.block, scale));
    ph.truth = truthAt(scale);
  };
  for (const ph of seeing) show(ph, 1);
  blind.camera.show(BLANK);
  assert.equal(seeing[0].lens.block, screen.block);

  // What each seeing phone shows the lens during the change: the old Marker_Frame
  // until the screen draws the new one and the phone's own delay has passed.
  let screenShowsNew = false;
  const trace = seeing.map(() => ({ frames: 0, lost: 0, worst: 0, started: false, finished: false, sinceStart: 0 }));
  const delays = [2, 12]; // frames the phone still sees the old Markers after the screen drew the new ones
  let afterDraw = 0;
  const stop = every(() => {
    if (screenShowsNew) afterDraw++;
    phones.forEach((ph) => ph.run());
    seeing.forEach((ph, i) => {
      const t = trace[i];
      if (ph.api.changing) {
        t.started = true;
        t.sinceStart++;
      }
      if (t.started && !t.finished) {
        const error = trackingError(ph.lens, ph.truth);
        t.frames++;
        if (error === null) t.lost++;
        else t.worst = Math.max(t.worst, error);
        if (!ph.api.changing) t.finished = true;
      }
      if (screenShowsNew && afterDraw > delays[i]) show(ph, 1.2);
    });
  });
  try {
    // The blind phone's report after 2.5 s without Markers grows the scale, once.
    await until(() => feature.scale > 1, 8000, 'the Marker_Scale grows');
    assert.equal(feature.scale, 1.2);
    assert.equal(feature.size, GROWN);
    assert.equal(sizeMetric(), GROWN, 'the screen has its new Marker_Size');
    assert.equal(screen.canvas.ops.length, 0, 'the screen has drawn nothing since');

    // The retained size reaches the watcher while the screen still shows the old frame.
    const announced = await watcher.client.waitFor((m) => m.t === 'all' && m.channel === PHONE && m.retain === 'marker-frame' && m.body.seq === 2, 3000, 'the retained size');
    assert.deepEqual(announced.body, { size: GROWN, seq: 2, win: geoOf(1.2).win }, 'the size and the window of the grown frame');
    assert.equal(screen.canvas.ops.length, 0, 'the size is announced before any new Marker is drawn');
    for (const ph of seeing) await until(() => ph.api.changing, 2000, 'a phone hears of the new size');

    // Now the screen draws the new frame: no more Markers than before.
    const after = drawScreen();
    screenShowsNew = true;
    assert.ok(after.length <= before.length, `${after.length} Markers after, ${before.length} before`);
    assert.ok(after.length >= 4);
    assert.ok(after.every((o) => o.w === GROWN), 'every Marker has the new size');
    assert.deepEqual(after.map((o) => [o.x, o.y]), buildWindowFrame(geoOf(1.2).win, screen.block, GROWN).map((m) => [m.x, m.y]));

    // Every phone follows the change: the lens solves against both layouts, then the new one alone.
    for (const [i, ph] of seeing.entries()) {
      await until(() => trace[i].finished, 20000, `phone ${i} ends the change`);
      assert.equal(ph.api.changing, false);
      assert.equal(ph.api.size, GROWN);
      assert.ok(trace[i].frames >= 4, `${trace[i].frames} frames in the change`);
      assert.equal(trace[i].lost, 0, 'the lens never lost the screen during the change');
      assert.ok(trace[i].worst <= 1.0, `phone ${i}: Tracking_Error ${trace[i].worst.toFixed(3)} px RMS`);
    }
    assert.equal(feature.scale, 1.2, 'one change only');
    assert.deepEqual(sizeMessages(watcher.client).map((m) => m.body.seq), [1, 2], 'the frame was announced at the start and once for the change');

    // A phone that joins later is told the size at once.
    const late = await join(server, screen.roomId);
    const replay = await late.client.waitFor((m) => m.t === 'all' && m.channel === PHONE && m.retain === 'marker-frame');
    assert.deepEqual(replay.body, { size: GROWN, seq: 2, win: geoOf(1.2).win });
    await late.client.close();

    // A phone that sees nothing ends the change on its own after 2 s of camera time.
    // The 2 s are counted in camera frames, not wall time, so the frames are
    // driven by hand here instead of waiting on a timer that slows under load.
    stop();
    await until(() => blind.api.changing, 5000, 'the blind phone hears of the new size');
    for (let i = 0; i < 300 && blind.api.changing; i++) blind.run();
    assert.equal(blind.api.changing, false, 'the blind phone ends the change');
    assert.equal(blind.api.size, GROWN);
  } finally {
    stop();
    for (const ph of phones) ph.stop();
    screen.stop();
    await watcher.client.close();
  }
});

// ---- cleanup ------------------------------------------------------------------

test('marker-size: stopping the pages ends the reports and leaves nothing behind', async () => {
  const room = nextRoom();
  const screen = await host(server, room);
  const phone = await startPhone(room, { show: () => BLANK });
  await until(() => reportsOf(screen.client).length >= 1, 3000, 'a report');
  phone.stop();
  assert.equal(phone.p.win.pendingFrames, 0, 'no animation frame is scheduled');
  assert.equal(phone.p.win.listenerCount, 0, 'no window listener is left');
  assert.deepEqual(phone.p.root.children, [], 'every element is removed');
  await new Promise((r) => setTimeout(r, 100));
  const count = reportsOf(screen.client).length;
  await new Promise((r) => setTimeout(r, 1300));
  assert.equal(reportsOf(screen.client).length, count, 'no report after the page stopped');

  const sp = page({ wide: true });
  const shown = await startScreen({ root: sp.root, app: markerSizeApp, location: sp.location, search: sp.search });
  assert.equal(shown.ok, true, shown.error);
  await until(() => shown.client.state === 'connected', 2000, 'the screen hosts its room');
  shown.stop();
  assert.equal(sp.win.pendingFrames, 0);
  assert.equal(sp.win.listenerCount, 0);
  assert.deepEqual(sp.root.children, []);
  await screen.client.close();
});

test('marker-size: the screen Feature_Api lists the latest report of each phone, for the Test_App text', async () => {
  const sp = page({ wide: true });
  const screen = await startScreen({ root: sp.root, app: markerSizeApp, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  const feature = screen.features['marker-size'];
  assert.deepEqual(feature.reports, []);
  const phone = await startPhone(screen.roomId);
  phone.camera.show(windowPicture(phone.lens.block, 1));
  const stop = every(() => phone.run());
  try {
    await until(() => feature.reports.length === 1 && feature.reports[0].tracking, 5000, 'the phone report');
    const [report] = feature.reports;
    assert.equal(typeof report.phoneId, 'string');
    assert.ok(report.medianPx > 10 && report.medianPx < 90, `the screen was told ${report.medianPx} px`);
    assert.ok(report.sinceMarkersMs < 1000);
    assert.notEqual(feature.reports[0], report, 'a copy is returned');
    stop();
    phone.stop();
    await until(() => feature.reports.length === 0, 3000, 'the report is dropped when the phone leaves');
  } finally {
    stop();
    phone.stop();
    screen.stop();
  }
});
