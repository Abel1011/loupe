// The Lens_Page Feature hooks, checked through the page handle, the room and
// what a person does: frames from a camera that sees rendered Markers, taps
// on the lens canvas, presses on tools and buttons. The probe Feature stands
// in for every Feature of the Feature Test_App; its first run is `clock`, the
// App's first lens Feature.
//
// To test your own Feature the same way: start the lens with a frame source
// (here `createCamera`) and `importFeature`, run animation frames by hand
// with the fake window, and look at what the Feature_Context gave you.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startLens, DEFAULT_SCENE, solveHomography, mapPoint, buildMarkerFrame, buildWindowFrame, frameGeometry, markerSize, drawMarker, renderFrame,
  DICTIONARY, blockIndexForScreen,
} from '../lib/index.js';
import featuresApp from './apps/features-app.js';
import { createProbeFeature } from './features/probe-feature.js';
import { startTestServer, host, until } from './helpers.js';
import { createFakeWindow, createFakeSensorSource } from './fake-dom.js';

const { width: W, height: H } = DEFAULT_SCENE;
// The camera picture, the detection picture and the lens view all have this
// size, so one picture pixel is one CSS pixel.
const VIEW_W = 960;
const VIEW_H = 540;
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
// Where the camera sees the screen's scene corners, in picture pixels.
const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
const TRUE_H = solveHomography(CORNERS.map((from, i) => ({ from, to: QUAD[i] }))).H;
const CENTER = { x: W / 2, y: H / 2 };
const FRAME_MS = 33;
const HOLD_FRAMES = 25; // > 600 ms of frames: the hold of the last Homography ends
const FEATURE_NAMES = ['clock', 'tilt', 'numbers']; // the Test_App's lens Features, in order

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// ---- what the camera sees ---------------------------------------------------

const BLANK = new Uint8Array(VIEW_W * VIEW_H).fill(90);
const pictures = new Map();
/** The camera picture of a scene showing the Marker_Frame of `block` (Marker_Size `size`). */
function markerPicture(block, size = markerSize(W, H)) {
  const key = `${block}:${size}`;
  if (!pictures.has(key)) {
    const pixels = new Uint8Array(W * H).fill(170);
    for (const m of buildMarkerFrame(W, H, block, size)) drawMarker(pixels, W, H, m.x, m.y, m.size, DICTIONARY[m.id]);
    pictures.set(key, renderFrame({ scenePixels: pixels, sceneW: W, sceneH: H, H: TRUE_H, width: VIEW_W, height: VIEW_H, samples: 2 }).gray);
  }
  return pictures.get(key);
}

// A screen window of 1600 x 700 px with the strip and the Markers along its edges and the scene inside.
// The camera sees the window's corners at WINDOW_QUAD; `frame.truth` is where it then sees the scene's corners.
const WINDOW = frameGeometry({ sceneW: W, sceneH: H, winW: 1600, winH: 700 });
const WINDOW_QUAD = [{ x: 40, y: 70 }, { x: 920, y: 60 }, { x: 930, y: 480 }, { x: 30, y: 470 }];
const WINDOW_TO_PICTURE = solveHomography([{ x: 0, y: 0 }, { x: 1600, y: 0 }, { x: 1600, y: 700 }, { x: 0, y: 700 }].map((from, i) => ({ from, to: WINDOW_QUAD[i] }))).H;
const WINDOW_TRUTH = CORNERS.map((c) => mapPoint(WINDOW_TO_PICTURE, { x: WINDOW.fit.offsetX + WINDOW.fit.scale * c.x, y: WINDOW.fit.offsetY + WINDOW.fit.scale * c.y }));

/** The camera picture of the screen window holding the Marker_Frame of `block`. */
function windowPicture(block) {
  const { fit, stripPx, win, size } = WINDOW;
  const pixels = new Uint8Array(1600 * 700).fill(170);
  for (let y = 0; y < 700; y++) {
    for (let x = 0; x < 1600; x++) if (x < stripPx || y < stripPx || x >= 1600 - stripPx || y >= 700 - stripPx) pixels[y * 1600 + x] = 255;
  }
  for (const m of buildWindowFrame(win, block, size)) {
    drawMarker(pixels, 1600, 700, fit.offsetX + fit.scale * m.x, fit.offsetY + fit.scale * m.y, fit.scale * m.size, DICTIONARY[m.id]);
  }
  return renderFrame({ scenePixels: pixels, sceneW: 1600, sceneH: 700, H: WINDOW_TO_PICTURE, width: VIEW_W, height: VIEW_H, samples: 2 }).gray;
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

// ---- a person and the page ------------------------------------------------

/** A Test_App like the Feature Test_App that records what its lens code receives. */
function recordingApp() {
  const log = { api: null, touches: [], draws: [], order: null };
  const touch = (kind) => (event) => log.touches.push({ kind, event });
  const app = {
    ...featuresApp,
    lens: {
      ...featuresApp.lens,
      setup(api) {
        log.api = api;
      },
      draw(g, api) {
        log.draws.push(g);
        log.order?.push('app');
        featuresApp.lens.draw(g, api);
      },
      onTap: touch('tap'),
      onDrag: touch('drag'),
      onPinch: touch('pinch'),
      onTwist: touch('twist'),
    },
  };
  return { app, log };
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

/**
 * Hosts a room with a raw screen client and starts the lens on it with the
 * camera, the probe Feature and a recording Test_App. run(n) runs n animation
 * frames, 33 ms apart.
 */
async function startSession(room, { throwIn = null, sensors = null, camera: useCamera = true } = {}) {
  const p = page();
  const screen = await host(server, room);
  const block = blockIndexForScreen(screen.number);
  const camera = createCamera(p.doc);
  const probe = createProbeFeature({ document: p.doc, window: p.win, throwIn });
  const { app, log } = recordingApp();
  const lens = await startLens({
    root: p.root, app, room, location: p.location, search: p.search,
    ...(useCamera ? { frameSource: camera } : {}),
    ...(sensors ? { sensors } : {}),
    importFeature: async () => probe,
  });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block === block && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
  let clock = 0;
  return {
    p, screen, block, camera, probe, lens, log,
    ctx: probe.runs[0].context,
    run(n = 1) {
      for (let i = 0; i < n; i++) p.win.runFrames(1, (clock += FRAME_MS));
    },
    async close() {
      lens.stop();
      await screen.client.close();
    },
  };
}

function pointer(type, x, y, t, id = 1) {
  return { type, pointerId: id, clientX: x, clientY: y, timeStamp: t, preventDefault() {}, stopPropagation() {} };
}

let tapTime = 1000;
/** A person taps the lens canvas at a CSS point. */
function tap(canvas, { x, y }, id = 1) {
  tapTime += 1000;
  canvas.fire('pointerdown', pointer('pointerdown', x, y, tapTime, id));
  canvas.fire('pointerup', pointer('pointerup', x, y, tapTime + 50, id));
}

function near(actual, expected, tolerance, label) {
  assert.ok(actual, `${label}: got no point`);
  const d = Math.hypot(actual.x - expected.x, actual.y - expected.y);
  assert.ok(d <= tolerance, `${label}: (${actual.x.toFixed(2)}, ${actual.y.toFixed(2)}) is ${d.toFixed(2)} px from (${expected.x}, ${expected.y})`);
}

/** The scene corners land where the camera sees them, through `toCss`. */
function glued(toCss, label, tolerance = 2) {
  CORNERS.forEach((c, i) => near(toCss(c), QUAD[i], tolerance, `${label}, corner ${i}`));
}

function boxOf(el) {
  const { left, top, width, height } = el.style;
  return { left: parseFloat(left), top: parseFloat(top), width: parseFloat(width), height: parseFloat(height) };
}

function overlap(a, b) {
  return a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
}

async function capturingErrors(fn) {
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args);
  try {
    await fn();
  } finally {
    console.error = original;
  }
  return logged;
}

// ---- frames, Homography and tracking ---------------------------------------

test('lens: onFrame, onHomography and onTracking follow the camera through markers, the hold and the loss', async () => {
  const s = await startSession('lens-hooks-frames');
  try {
    const frames = [];
    const homographies = [];
    const states = [];
    s.ctx.onFrame((info) => frames.push(info));
    s.ctx.onHomography((h) => homographies.push(h));
    s.ctx.onTracking((on) => states.push(on));

    const seen = markerPicture(s.block);
    s.camera.show(seen);
    s.run(3);
    const frame = frames.at(-1);
    assert.equal(frame.gray, seen, 'onFrame gets the Detection_Picture');
    assert.equal(frame.width, VIEW_W);
    assert.equal(frame.height, VIEW_H);
    assert.equal(frame.time, 3 * FRAME_MS, 'and the frame time');
    assert.ok(frame.markers.length >= 4, `and the detected Markers (${frame.markers.length})`);
    assert.equal(frame.source, 'markers');
    glued((c) => mapPoint(frame.H, c), 'onFrame Homography');
    assert.deepEqual(states, [true], 'onTracking: tracking starts');
    assert.equal(s.lens.status, 'tracking');

    const h = homographies.at(-1);
    assert.equal(h.source, 'markers');
    glued((c) => mapPoint(h.Hdetection, c), 'onHomography in detection pixels');
    glued((c) => mapPoint(h.Hcss, c), 'onHomography in CSS pixels');
    glued(s.lens.sceneToCss, 'the lens');

    // The Markers vanish: the last Homography is held for a short while.
    s.camera.show(BLANK);
    s.run(2);
    assert.equal(frames.at(-1).markers.length, 0);
    assert.equal(frames.at(-1).source, 'held');
    assert.equal(homographies.at(-1).source, 'held');
    assert.deepEqual(states, [true], 'a held Homography still tracks');

    s.run(HOLD_FRAMES);
    assert.deepEqual(states, [true, false], 'onTracking: Tracking_Lost holds');
    assert.equal(frames.at(-1).H, null);
    assert.deepEqual([homographies.at(-1).Hdetection, homographies.at(-1).Hcss, homographies.at(-1).source], [null, null, null]);
    assert.equal(s.lens.status, 'tracking-lost');
  } finally {
    await s.close();
  }
});

test('lens: a tracking source supplies a Homography when the Markers give none, and Tracking_Lost does not hold', async () => {
  const s = await startSession('lens-hooks-source');
  try {
    const asked = [];
    const homographies = [];
    const states = [];
    s.ctx.onHomography((h) => homographies.push(h));
    s.ctx.onTracking((on) => states.push(on));
    const remove = s.ctx.addTrackingSource((frame) => {
      asked.push(frame);
      return { Hdetection: TRUE_H, source: 'picture' };
    });

    s.camera.show(BLANK);
    s.run(10);
    assert.equal(asked[0].gray, BLANK, 'the source gets the Detection_Picture');
    assert.equal(asked[0].markers.length, 0);
    assert.deepEqual(states, [true]);
    assert.equal(s.lens.status, 'tracking', 'Tracking_Lost does not hold');
    assert.equal(homographies.at(-1).source, 'picture');
    glued(s.lens.sceneToCss, 'the picture Homography', 1e-6);
    const metric = s.lens.metrics.entries().find((e) => e.name === 'trackingSource');
    assert.equal(metric.value, 'picture');

    // With Markers in view the source is not asked.
    s.camera.show(markerPicture(s.block));
    const count = asked.length;
    s.run(3);
    assert.equal(asked.length, count, 'Markers come first');
    assert.equal(homographies.at(-1).source, 'markers');

    remove();
    s.camera.show(BLANK);
    s.run(HOLD_FRAMES);
    assert.equal(asked.length, count, 'a removed source is not asked');
    assert.deepEqual(states, [true, false]);
  } finally {
    await s.close();
  }
});

// ---- drawing and elements ---------------------------------------------------

test('lens: draw stages run under and over the App layer, and added elements sit between the camera canvas and the tools', async () => {
  const s = await startSession('lens-hooks-draw');
  try {
    assert.equal(s.ctx.document, s.p.doc, 'the context gives the page document');
    assert.equal(s.ctx.window, s.p.win, 'the context gives the page window');
    assert.equal(s.ctx.root, s.p.root, 'the context gives the mount element');
    const order = [];
    const stages = { under: [], over: [] };
    s.ctx.onDrawUnderLayer((g) => {
      order.push('under');
      stages.under.push(g);
    });
    s.ctx.onDrawOverLayer((g) => {
      order.push('over');
      stages.over.push(g);
    });
    s.log.order = order;

    s.run(1);
    assert.deepEqual(order, ['over'], 'before the screen is seen only the over stage draws');
    s.camera.show(markerPicture(s.block));
    order.length = 0;
    s.run(1);
    assert.deepEqual(order, ['under', 'app', 'over']);
    assert.equal(stages.under.at(-1), s.log.draws.at(-1), 'the under stage draws on the App layer, in Scene_Coordinates');
    assert.equal(stages.over.at(-1), s.lens.canvas.getContext('2d'), 'the over stage draws on the lens canvas, in CSS pixels');

    const kids = () => s.p.root.children;
    const probeElement = s.probe.runs[0].element;
    assert.ok(kids().indexOf(s.lens.canvas) < kids().indexOf(probeElement), 'an added element is above the camera canvas');
    s.ctx.toolSlot({ label: 'Probe tool', icon: 'P' });
    const tools = s.p.root.querySelector('div.loupe-slots');
    const late = s.p.doc.createElement('div');
    const removeLate = s.ctx.addElement(late);
    assert.ok(kids().indexOf(probeElement) < kids().indexOf(late), 'elements keep their order');
    assert.ok(kids().indexOf(late) < kids().indexOf(tools), 'and stay below the Tool_Column');
    removeLate();
    assert.equal(kids().includes(late), false);
  } finally {
    await s.close();
  }
});

// ---- the view hook ------------------------------------------------------------

test('lens: the view hook zooms and freezes the picture, the App layer and the touches alike', async () => {
  const s = await startSession('lens-hooks-view');
  try {
    // What reaches the lens canvas: every picture drawn with its transform.
    const g = s.lens.canvas.getContext('2d');
    let transform = [1, 0, 0, 1, 0, 0];
    const drawn = [];
    g.setTransform = (...m) => {
      transform = m;
    };
    g.drawImage = (source) => drawn.push({ source, transform });
    const shownPicture = () => drawn.filter((d) => d.source.width === VIEW_W && d.source.height === VIEW_H).at(-1);
    const onPicture = ({ transform: [a, b, c, d, e, f] }, { x, y }) => ({ x: a * x + c * y + e, y: b * x + d * y + f });

    s.camera.show(markerPicture(s.block));
    s.run(3);
    const scenePoints = [CENTER, { x: 300, y: 200 }, { x: 1500, y: 900 }];

    const z = 2;
    const center = { x: 400, y: 300 };
    const zoomed = ({ x, y }) => ({ x: center.x + z * (x - center.x), y: center.y + z * (y - center.y) });
    assert.deepEqual(s.ctx.view.set({ zoom: z, center }), { zoom: z, center, frozen: false, frozenTracked: false });
    s.run(1);
    const picture = shownPicture();
    assert.equal(picture.source, s.camera.picture);
    for (const P of scenePoints) {
      const inPicture = mapPoint(TRUE_H, P);
      near(onPicture(picture, inPicture), zoomed(inPicture), 1e-9, 'the picture is magnified about the centre');
      near(s.lens.sceneToCss(P), onPicture(picture, inPicture), 4, 'the App layer stays on the magnified picture');
      s.log.touches.length = 0;
      tap(s.lens.canvas, s.lens.sceneToCss(P));
      assert.equal(s.log.touches.length, 1);
      near(s.log.touches[0].event, P, 1e-6, 'a touch maps to the scene point drawn under the finger');
    }
    assert.equal(s.ctx.view.set({ zoom: 10 }).zoom, 6, 'the Zoom_Factor stays within 1 to 6');

    // Freeze: the shown frame and its Homography stay while the camera loses the screen.
    assert.deepEqual(s.ctx.view.set({ zoom: 1, center: null, frozen: true }), { zoom: 1, center: null, frozen: true, frozenTracked: true });
    s.camera.show(BLANK);
    s.run(HOLD_FRAMES);
    assert.equal(s.lens.status, 'tracking-lost', 'the live camera lost the screen');
    const frozen = shownPicture();
    assert.notEqual(frozen.source, s.camera.picture, 'a copy of the frozen frame is shown');
    glued(s.lens.sceneToCss, 'the frozen layer');
    s.log.touches.length = 0;
    tap(s.lens.canvas, s.lens.sceneToCss(CENTER));
    near(s.log.touches[0]?.event, CENTER, 1e-6, 'touches map through the frozen Homography');

    s.ctx.view.clear();
    s.run(1);
    assert.equal(shownPicture().source, s.camera.picture, 'clear() returns to the live picture');
    assert.equal(s.lens.sceneToCss(CENTER), null, 'which has no Homography');
  } finally {
    await s.close();
  }
});

// ---- input ------------------------------------------------------------------

test('lens: an input claim takes touches before the App, and deliverGesture reaches the App marked with the Feature', async () => {
  const s = await startSession('lens-hooks-input');
  try {
    s.camera.show(markerPicture(s.block));
    s.run(3);
    const left = { x: 400, y: 540 };
    const right = { x: 1500, y: 540 };
    const claimed = [];
    const release = s.ctx.inputClaim.grab({
      predicate: (point) => point.css.x < VIEW_W / 2,
      onDown: (point) => claimed.push(point),
    });

    tap(s.lens.canvas, s.lens.sceneToCss(left));
    assert.deepEqual(s.log.touches, [], 'the App sees no claimed touch');
    assert.equal(claimed.length, 1);
    near(claimed[0].css, s.lens.sceneToCss(left), 1e-9, 'the claim gets the point in CSS pixels');
    near(claimed[0].scene, left, 1e-6, 'and in Scene_Coordinates');

    tap(s.lens.canvas, s.lens.sceneToCss(right));
    assert.deepEqual(s.log.touches.map((t) => t.kind), ['tap'], 'touches the claim refuses reach the App');

    release();
    tap(s.lens.canvas, s.lens.sceneToCss(left));
    assert.deepEqual(s.log.touches.map((t) => t.kind), ['tap', 'tap'], 'a released claim gives touches back');
    assert.equal(claimed.length, 1);

    s.log.touches.length = 0;
    s.ctx.deliverGesture('tap', { x: 100, y: 200 });
    s.ctx.deliverGesture('drag', { x: 110, y: 210 });
    s.ctx.deliverGesture('pinch', { scale: 2, cx: 960, cy: 540 });
    s.ctx.deliverGesture('twist', { rotation: 0.5, cx: 960, cy: 540 });
    assert.deepEqual(s.log.touches, [
      { kind: 'tap', event: { x: 100, y: 200, type: 'tap', source: 'clock' } },
      { kind: 'drag', event: { x: 110, y: 210, type: 'dragmove', source: 'clock' } },
      { kind: 'pinch', event: { scale: 2, cx: 960, cy: 540, type: 'pinch', source: 'clock' } },
      { kind: 'twist', event: { rotation: 0.5, cx: 960, cy: 540, type: 'twist', source: 'clock' } },
    ]);
    assert.throws(() => s.ctx.deliverGesture('swipe', {}), TypeError);
  } finally {
    await s.close();
  }
});

// ---- camera track and Sensor_Source -------------------------------------------

test('lens: cameraTrack() is null with a frame source and the camera track when the lens opened the camera', async () => {
  const s = await startSession('lens-hooks-track');
  try {
    assert.equal(s.ctx.cameraTrack(), null);
  } finally {
    await s.close();
  }
  const c = await startSession('lens-hooks-camera', { camera: false });
  try {
    assert.equal(c.p.win.tracks.length, 1);
    assert.equal(c.ctx.cameraTrack(), c.p.win.tracks[0]);
  } finally {
    await c.close();
  }
  assert.equal(c.p.win.tracks[0].stopped, true, 'stop() closes it');
});

test('lens: a Sensor_Source from the start options replaces the phone sensors for every Feature', async () => {
  const sensors = createFakeSensorSource();
  const s = await startSession('lens-hooks-sensors', { sensors });
  try {
    for (const run of s.probe.runs) assert.equal(run.context.sensors, sensors);
    assert.equal(await s.ctx.sensors.requestMotion(), 'granted');
    const readings = [];
    const off = s.ctx.sensors.onOrientation((r) => readings.push(r.beta));
    sensors.emitOrientation({ beta: 12 });
    off();
    sensors.emitOrientation({ beta: 30 });
    assert.deepEqual(readings, [12]);
  } finally {
    await s.close();
  }
  const own = await startSession('lens-hooks-own-sensors');
  try {
    const source = own.ctx.sensors;
    for (const fn of ['requestMotion', 'onOrientation', 'onMotion', 'screenAngle', 'onScreenAngle', 'openMicrophone']) {
      assert.equal(typeof source[fn], 'function', `the phone's own Sensor_Source has ${fn}`);
    }
    const readings = [];
    source.onOrientation((r) => readings.push(r.gamma));
    own.p.win.fireOrientation({ gamma: 5 });
    assert.deepEqual(readings, [5]);
  } finally {
    await own.close();
  }
});

// ---- Marker layout and Detector options -------------------------------------

test('lens: the Marker layout hook and the screen Marker_Frame message set the Marker_Size the lens matches against', async () => {
  const s = await startSession('lens-hooks-layout');
  try {
    const size = markerSize(W, H, { scale: 2.6 });
    const big = buildMarkerFrame(W, H, s.block, size);
    const normal = buildMarkerFrame(W, H, s.block);
    assert.ok(big.length < normal.length, 'larger Markers, fewer of them');

    s.camera.show(markerPicture(s.block, size));
    s.ctx.markerLayout.set(big);
    assert.deepEqual(s.ctx.markerLayout.get(), [big]);
    s.run(3);
    glued(s.lens.sceneToCss, `Marker_Size ${size}`);

    // During a Marker_Size change: both layouts, the best fit wins.
    s.ctx.markerLayout.set([normal, big]);
    s.run(3);
    glued(s.lens.sceneToCss, 'two layouts, large Markers');
    s.camera.show(markerPicture(s.block));
    s.run(3);
    glued(s.lens.sceneToCss, 'two layouts, default Markers');
    s.ctx.markerLayout.set(null);

    // The screen announces a new Marker_Size: the Feature hears it and the lens uses it.
    const announced = [];
    s.ctx.markerLayout.onFrame((m) => announced.push(m));
    s.screen.client.send({ t: 'all', channel: 'loupe:phone', retain: 'marker-frame', body: { size, seq: 1 } });
    await until(() => announced.length === 1, 2000, 'the Marker_Frame message');
    assert.deepEqual(announced, [{ size, seq: 1, win: null, faint: false, layout: big }], 'without a window the frame lies along the scene edge');
    assert.deepEqual(s.ctx.markerLayout.get(), [big]);
    s.camera.show(markerPicture(s.block, size));
    s.run(3);
    glued(s.lens.sceneToCss, 'the announced Marker_Size');

    // With a window rectangle the Markers lie in a strip around the scene, outside it, and the
    // lens still maps the scene exactly.
    const { win, size: winSize } = WINDOW;
    s.screen.client.send({ t: 'all', channel: 'loupe:phone', retain: 'marker-frame', body: { size: winSize, seq: 2, win } });
    await until(() => announced.length === 2, 2000, 'the Marker_Frame message with a window');
    const framed = buildWindowFrame(win, s.block, winSize);
    assert.deepEqual(announced[1], { size: winSize, seq: 2, win, faint: false, layout: framed });
    assert.deepEqual(s.ctx.markerLayout.get(), [framed]);
    assert.ok(framed.every((m) => m.x < 0 || m.y < 0 || m.x + m.size > W || m.y + m.size > H), 'the Markers lie outside the scene');
    s.camera.show(windowPicture(s.block));
    s.run(3);
    CORNERS.forEach((c, i) => near(s.lens.sceneToCss(c), WINDOW_TRUTH[i], 2, `the announced window, corner ${i}`));
  } finally {
    await s.close();
  }
});

test('lens: the Detector options hook changes detection from the next frame on', async () => {
  const s = await startSession('lens-hooks-detector');
  try {
    const frames = [];
    s.ctx.onFrame((info) => frames.push(info));
    s.camera.show(markerPicture(s.block));
    s.run(1);
    assert.ok(frames.at(-1).markers.length >= 4);
    s.ctx.detectorOptions.set({ minContrast: 1000 }); // no Marker has that much contrast
    s.run(1);
    assert.equal(frames.at(-1).markers.length, 0, 'the next frame uses the new options');
    s.ctx.detectorOptions.set(null);
    s.run(1);
    assert.ok(frames.at(-1).markers.length >= 4, 'null returns to the defaults');
  } finally {
    await s.close();
  }
});

// ---- tools and buttons ---------------------------------------------------------

test('lens: tool and button slots place large, separate controls whose press reaches only their handler', async () => {
  const s = await startSession('lens-hooks-slots');
  try {
    const presses = [];
    const removeFreeze = s.ctx.toolSlot({ label: 'Freeze', icon: 'F', on: false, onPress: () => presses.push('freeze') });
    s.probe.runs[1].context.toolSlot({ label: 'Zoom', icon: 'Z', onPress: () => presses.push('zoom') });
    s.ctx.buttonSlot({ label: 'Fire', size: 'big', onPress: () => presses.push('fire') });
    s.log.api.buttonSlot({ label: 'Jump', size: 'small', onPress: () => presses.push('jump') });

    const tools = s.p.root.findAll('loupe-tool');
    const buttons = s.p.root.findAll('loupe-button');
    assert.deepEqual(tools.map((t) => t.getAttribute('aria-label')), ['Freeze', 'Zoom']);
    assert.deepEqual(buttons.map((b) => b.textContent), ['Fire', 'Jump'], 'the App adds buttons through api.buttonSlot');
    const boxes = [...tools, ...buttons].map(boxOf);
    for (const box of boxes) assert.ok(box.width >= 48 && box.height >= 48, `at least 48 x 48: ${JSON.stringify(box)}`);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) assert.equal(overlap(boxes[i], boxes[j]), false, `controls ${i} and ${j} do not overlap`);
    }
    // Default placement: tools in a column at the right edge, buttons in a row at the bottom edge.
    const [freeze, zoom, fire, jump] = boxes;
    for (const t of [freeze, zoom]) assert.ok(VIEW_W - (t.left + t.width) <= 16, 'a tool at the right edge');
    assert.equal(freeze.left, zoom.left);
    assert.ok(zoom.top > freeze.top);
    for (const b of [fire, jump]) assert.ok(VIEW_H - (b.top + b.height) <= 24, 'a button at the bottom edge');
    assert.ok(jump.left > fire.left);

    tools[0].click();
    buttons[0].fire('pointerdown', pointer('pointerdown', 0, 0, 10));
    buttons[0].fire('pointerup', pointer('pointerup', 0, 0, 60));
    buttons[1].fire('pointerdown', pointer('pointerdown', 0, 0, 100));
    buttons[1].fire('pointerup', pointer('pointerup', 0, 0, 150));
    assert.deepEqual(presses, ['freeze', 'fire', 'jump'], 'each press calls its handler once');
    assert.deepEqual(s.log.touches, [], 'and no App touch handler');

    // One Feature replaces the placement; clearing it brings the default back.
    const clear = s.ctx.slots.setLayout(({ tools: t, buttons: b }) => ({
      tools: t.map((_, i) => ({ left: 10, top: 10 + i * 60, width: 50, height: 50 })),
      buttons: b.map((_, i) => ({ left: 100 + i * 80, top: 200, width: 40, height: 40 })),
    }));
    assert.deepEqual(tools.map(boxOf), [{ left: 10, top: 10, width: 50, height: 50 }, { left: 10, top: 70, width: 50, height: 50 }]);
    assert.deepEqual(boxOf(buttons[0]), { left: 96, top: 196, width: 48, height: 48 }, 'a small box grows to 48 x 48 about its centre');
    clear();
    assert.deepEqual(tools.map(boxOf), [freeze, zoom]);
    assert.deepEqual(buttons.map(boxOf), [fire, jump]);

    removeFreeze();
    assert.deepEqual(s.p.root.findAll('loupe-tool').map((t) => t.getAttribute('aria-label')), ['Zoom']);
  } finally {
    await s.close();
  }
});

// ---- metrics and Phone_Colour --------------------------------------------------

test('lens: the baseline metrics are written to the Metrics_Store every Feature shares', async () => {
  const s = await startSession('lens-hooks-metrics');
  try {
    s.camera.show(markerPicture(s.block));
    s.run(10);
    const byName = Object.fromEntries(s.lens.metrics.entries().map((e) => [e.name, e]));
    const units = { fps: 'fps', detectMs: 'ms', markers: '', reprojectionPx: 'px', markerSidePx: 'px', trackingSource: '', link: '' };
    for (const [name, unit] of Object.entries(units)) assert.equal(byName[name]?.unit, unit, `${name} is written with its unit`);
    assert.ok(byName.fps.value > 0);
    assert.ok(byName.markers.value >= 4);
    assert.ok(byName.markerSidePx.value > 10);
    assert.ok(byName.reprojectionPx.value < 1.5);
    assert.equal(byName.trackingSource.value, 'markers');
    assert.equal(byName.link.value, 'connected');

    for (const run of s.probe.runs) assert.equal(run.context.metrics, s.lens.metrics);
    s.ctx.metrics.set('probeCount', 3, 'n');
    assert.deepEqual(s.lens.metrics.entries().at(-1), { name: 'probeCount', value: 3, unit: 'n' });
  } finally {
    await s.close();
  }
});

test('lens: every Feature_Context gets the Phone_Colour the screen sends', async () => {
  const s = await startSession('lens-hooks-colour');
  try {
    assert.equal(s.ctx.phoneColor(), null, 'no colour before the screen sends one');
    s.screen.client.send({ t: 'to', phoneId: s.lens.phoneId, channel: 'loupe:phone', body: { color: '#3cb44b' } });
    await until(() => s.ctx.phoneColor() !== null, 2000, 'the Phone_Colour');
    for (const run of s.probe.runs) assert.equal(run.context.phoneColor(), '#3cb44b');
  } finally {
    await s.close();
  }
});

// ---- guard and cleanup ---------------------------------------------------------

for (const where of ['draw', 'hook']) {
  test(`lens: Features that throw in every ${where} callback are logged by name, the lens keeps drawing, and stop() cleans up`, async () => {
    const s = await startSession(`lens-hooks-guard-${where}`, { throwIn: where });
    try {
      s.camera.show(markerPicture(s.block));
      const logged = await capturingErrors(() => s.run(3));
      for (const name of FEATURE_NAMES) {
        assert.ok(logged.some(([text]) => String(text).includes(`"${name}"`)), `an error names ${name}`);
      }
      assert.ok(logged.every(([, error]) => error?.message?.startsWith('probe: thrown in')), 'only the probe errors are logged');
      assert.equal(s.log.draws.length, 3, 'the App layer is drawn every frame');
      assert.equal(s.lens.status, 'tracking');
      assert.equal(s.p.win.pendingFrames, 1, 'the lens keeps drawing');
    } finally {
      await s.close();
    }
    assert.equal(s.probe.stops, FEATURE_NAMES.length, 'every Feature is stopped');
    assert.deepEqual(s.probe.live, { elements: 0, listeners: 0, timers: 0, subscriptions: 0, hooks: 0 });
    assert.deepEqual(s.p.root.children, [], 'every element is removed');
    assert.equal(s.p.win.listenerCount, 0, 'no window listener is left');
    assert.equal(s.p.win.pendingFrames, 0, 'no animation frame is scheduled');
  });
}
