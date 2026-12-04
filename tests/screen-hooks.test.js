// The Screen_Page Feature hooks, through the page handle, the Feature_Context
// a Feature receives, the room's messages and what the page draws.
//
// The pattern for testing a screen Feature of your own: start the screen
// page with a fake window (tests/fake-dom.js), hand it your Feature module
// through `importFeature`, run animation frames by hand with win.runFrames,
// and join phones through the real relay (tests/helpers.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startScreen, buildWindowFrame, frameGeometry, featureChannel } from '../lib/index.js';
import featuresApp from './apps/features-app.js';
import { createProbeFeature } from './features/probe-feature.js';
import { startTestServer, join, until } from './helpers.js';
import { createFakeWindow } from './fake-dom.js';

const W = featuresApp.scene.width;
const H = featuresApp.scene.height;
const APP_FILL = '#1d2b3a'; // the colour features-app paints its scene with (and its screen.background, for the letterbox)
const PHONE = 'loupe:phone';

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// A fake page served by the test server, with an empty element to mount into.
function page() {
  const { win, doc } = createFakeWindow();
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

/**
 * Starts the screen with features-app (screen Features: clock, numbers).
 * `modules` maps a Feature_Name to the module the loader gets; by default one
 * probe stands in for both. Waits until the screen hosts its room.
 */
async function startWith(p, modules = {}) {
  const probe = createProbeFeature({ document: p.doc, window: p.win });
  const screen = await startScreen({
    root: p.root, app: featuresApp, location: p.location, search: p.search,
    importFeature: async (name) => modules[name] ?? probe,
  });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  return { screen, probe };
}

// The Feature_Context of the clock and the numbers Feature, in load order.
const contexts = (probe) => probe.runs.map((r) => r.context);

// Collects console.error calls during fn, so the test stays silent.
async function capturingErrors(fn) {
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args);
  try {
    await fn(logged);
  } finally {
    console.error = original;
  }
  return logged;
}

/** Follows setTransform, save and restore on a 2D context; returns the current matrix. */
function trackTransform(g) {
  let m = [1, 0, 0, 1, 0, 0];
  const stack = [];
  g.setTransform = (...args) => {
    m = args;
  };
  g.save = () => stack.push(m);
  g.restore = () => {
    if (stack.length) m = stack.pop();
  };
  return () => [...m];
}

/** The scene's place in the page canvas: { scale, offsetX, offsetY } in canvas px. */
function sceneInCanvas(canvas) {
  const [, , scale, offsetX, offsetY] = canvas.dataset.scene.split(' ').map(Number);
  return { scale, offsetX, offsetY };
}

const fills = (canvas, style) => canvas.ops.filter((o) => o.op === 'fillRect' && o.fillStyle === style);
// The App's own scene fill: the whole scene in scene units (the same colour also fills the letterbox, in canvas px).
const sceneFills = (canvas) => fills(canvas, APP_FILL).filter((o) => o.w === W && o.h === H);

function nothingLeft(p, probe) {
  assert.deepEqual(p.root.children, [], 'every element is removed');
  assert.equal(p.win.pendingFrames, 0, 'no animation frame is scheduled');
  assert.equal(p.win.listenerCount, 0, 'no window listener is left');
  assert.deepEqual(probe.live, { elements: 0, listeners: 0, timers: 0, subscriptions: 0, hooks: 0 }, 'the Features left nothing behind');
}

test('draw stages run in order, scene stages in scene coordinates under the frame, the page stage in CSS px above it', async () => {
  const p = page();
  const { screen, probe } = await startWith(p);
  const [clock, numbers] = contexts(probe);
  const g = screen.canvas.getContext('2d');
  const transform = trackTransform(g);
  const seen = [];
  const stage = (ctx, hook, style) =>
    ctx[hook]((gc, ...args) => {
      seen.push({ who: `${ctx.name}.${hook}`, m: transform(), args });
      gc.fillStyle = style;
      gc.fillRect(0, 0, 1, 1);
    });
  stage(clock, 'onDrawUnderScene', '#000001');
  stage(numbers, 'onDrawUnderScene', '#000002');
  stage(clock, 'onDrawOverScene', '#000003');
  stage(numbers, 'onDrawOverScene', '#000004');
  stage(clock, 'onDrawPage', '#000005');
  clock.markerFrame.setColors('#0000aa', '#ffffaa');

  screen.canvas.ops.length = 0;
  p.win.runFrames(1, 500);
  const order = screen.canvas.ops.filter((o) => o.op === 'fillRect').map((o) => (o.fillStyle === APP_FILL && !(o.w === W && o.h === H) ? 'background' : o.fillStyle));
  const at = (style) => order.indexOf(style);
  assert.ok(at('#000001') < at('#000002'), 'stages of one kind run in Feature load order');
  assert.ok(at('#000002') < at(APP_FILL), 'under-scene stages run before the App draws');
  assert.ok(at(APP_FILL) < at('#000003') && at('#000003') < at('#000004'), 'over-scene stages run after the App draws');
  assert.ok(at('#000004') < at('#0000aa'), 'the Marker_Frame is drawn over the scene stages');
  assert.ok(at('#0000aa') < at('#000005'), 'the page stage is drawn above the Marker_Frame');

  const { scale, offsetX, offsetY } = sceneInCanvas(screen.canvas);
  const sceneMatrix = [scale, 0, 0, scale, offsetX, offsetY];
  for (const s of seen.filter((x) => !x.who.endsWith('onDrawPage'))) {
    assert.deepEqual(s.m, sceneMatrix, `${s.who} draws in scene coordinates`);
    assert.equal(s.args[0], 500, `${s.who} gets the frame time`);
  }
  const pageStage = seen.find((x) => x.who === 'clock.onDrawPage');
  const dpr = p.win.devicePixelRatio;
  assert.deepEqual(pageStage.m, [dpr, 0, 0, dpr, 0, 0], 'the page stage draws in CSS px');
  const [, info] = pageStage.args;
  assert.equal(info.width, p.win.innerWidth);
  assert.equal(info.height, p.win.innerHeight);
  assert.ok(Math.abs(info.scene.width - W * (scale / dpr)) < 1e-9, 'the page stage is told where the scene is');
  assert.ok(Math.abs(info.scene.left - offsetX / dpr) < 1e-9);
  screen.stop();
});

test('Marker_Frame scale, colours and shown setting apply from the next frame; a late phone gets the size and window', async () => {
  const p = page();
  const { screen, probe } = await startWith(p);
  const [clock] = contexts(probe);
  const { markerFrame } = clock;
  // The fake window is 400 x 800: the Marker side is 6.8% of the shorter side, in pixels, and at least 36.
  const geoAt = (scale) => frameGeometry({ sceneW: W, sceneH: H, winW: p.win.innerWidth, winH: p.win.innerHeight, scale });
  const base = geoAt(1);
  assert.equal(markerFrame.getScale(), 1);
  assert.equal(markerFrame.getSize(), base.size);
  assert.deepEqual(markerFrame.getColors(), { dark: '#000', light: '#ece6d8' });
  assert.equal(markerFrame.isShown(), true);

  screen.canvas.ops.length = 0;
  p.win.runFrames(1);
  assert.equal(fills(screen.canvas, '#000').length, 24, '24 Markers by default');

  // Colours: the frame keeps its old colours until the next frame.
  markerFrame.setColors('#203040', '#e0f0ff');
  assert.deepEqual(markerFrame.getColors(), { dark: '#203040', light: '#e0f0ff' });
  assert.equal(fills(screen.canvas, '#203040').length, 0, 'nothing is redrawn before the next frame');
  screen.canvas.ops.length = 0;
  p.win.runFrames(1);
  assert.equal(fills(screen.canvas, '#203040').length, 24, 'one dark square per Marker in the new colour');
  assert.ok(fills(screen.canvas, '#e0f0ff').length > 24, 'quiet zones and 0 bits in the new light colour');
  assert.equal(fills(screen.canvas, '#000').length, 0);

  // Scale: the layout is rebuilt with fewer, bigger Markers, a deeper strip and a smaller scene (no cap below 2.6).
  const grown = geoAt(2.6);
  const expected = buildWindowFrame(grown.win, screen.block, grown.size);
  assert.ok(expected.length < 24);
  assert.ok(grown.fit.scale < base.fit.scale && grown.stripPx > base.stripPx);
  markerFrame.setScale(2.6);
  assert.equal(markerFrame.getScale(), 2.6);
  assert.equal(markerFrame.getSize(), grown.size);
  screen.canvas.ops.length = 0;
  p.win.runFrames(1);
  const squares = fills(screen.canvas, '#203040');
  assert.equal(squares.length, expected.length, 'the frame has the new layout\'s Marker count');
  assert.deepEqual(squares.map((o) => [o.x, o.y, o.w]), expected.map((m) => [m.x, m.y, m.size]), 'each Marker at its new place and size');
  assert.equal(screen.metrics.entries().find((e) => e.name === 'marker size').value, grown.size, 'the Marker_Size metric follows');

  // Not a positive number: refused, nothing changes.
  assert.throws(() => markerFrame.setScale(0), TypeError);
  assert.throws(() => markerFrame.setScale('big'), TypeError);
  assert.equal(markerFrame.getScale(), 2.6);
  assert.equal(markerFrame.getSize(), grown.size);

  // Shown: hidden from the next frame on.
  markerFrame.setShown(false);
  assert.equal(markerFrame.isShown(), false);
  screen.canvas.ops.length = 0;
  p.win.runFrames(1);
  assert.equal(fills(screen.canvas, '#203040').length, 0, 'no Marker is drawn while hidden');
  assert.ok(sceneFills(screen.canvas).length >= 1, 'the scene is still drawn');
  markerFrame.setShown(true);
  screen.canvas.ops.length = 0;
  p.win.runFrames(1);
  assert.equal(fills(screen.canvas, '#203040').length, expected.length);

  // A phone that joins later gets the latest retained marker-frame message on "loupe:phone".
  const phone = await join(server, screen.roomId);
  const sizeMessage = await phone.client.waitFor((m) => m.t === 'all' && m.channel === PHONE && m.retain === 'marker-frame');
  assert.deepEqual(sizeMessage.body, { size: grown.size, seq: 2, win: grown.win }, 'size and window, after the first message made at start');
  screen.stop();
  await phone.client.close();
});

test('the scale is followed up to 2.6 and further, limited only by the 22% side limit, so the scene keeps room', async () => {
  const p = page();
  const { screen, probe } = await startWith(p);
  const [clock] = contexts(probe);
  const { markerFrame } = clock;
  const winW = p.win.innerWidth;
  const winH = p.win.innerHeight;
  markerFrame.setScale(2.6); // what the marker-size Feature reaches after its last grow step
  assert.equal(markerFrame.getScale(), 2.6, 'no cap below 2.6');
  assert.equal(markerFrame.getSize(), frameGeometry({ sceneW: W, sceneH: H, winW, winH, scale: 2.6 }).size);

  // A scale far beyond: the scale is kept, the side stops at floor(22% of the shorter side / 6) · 6 = 84 px.
  markerFrame.setScale(10);
  assert.equal(markerFrame.getScale(), 10);
  const geo = frameGeometry({ sceneW: W, sceneH: H, winW, winH, scale: 10 });
  assert.equal(geo.sizePx, Math.floor((Math.min(winW, winH) * 0.22) / 6) * 6);
  assert.equal(markerFrame.getSize(), geo.size);
  const { scale } = sceneInCanvas(screen.canvas);
  assert.ok(Math.abs(scale - geo.fit.scale) < 1e-12 && scale > 0, 'the scene is still drawn');
  p.win.runFrames(1);
  screen.stop();
});

test('faint colours make the strip deeper and the phones are told: marker-frame carries faint: true', async () => {
  const p = page();
  const { screen, probe } = await startWith(p);
  const [clock] = contexts(probe);
  const { markerFrame } = clock;
  const winW = p.win.innerWidth;
  const winH = p.win.innerHeight;
  const plain = frameGeometry({ sceneW: W, sceneH: H, winW, winH });
  const faint = frameGeometry({ sceneW: W, sceneH: H, winW, winH, faint: true });
  assert.equal(markerFrame.isFaint(), false);
  assert.ok(Math.abs(faint.stripPx - plain.stripPx - 0.75 * plain.sizePx) < 1e-9);

  markerFrame.setFaint(true);
  assert.equal(markerFrame.isFaint(), true);
  assert.equal(markerFrame.getSize(), faint.size, 'the same side in pixels, a smaller scene');
  assert.ok(Math.abs(sceneInCanvas(screen.canvas).scale - faint.fit.scale) < 1e-12);
  const phone = await join(server, screen.roomId);
  const message = await phone.client.waitFor((m) => m.t === 'all' && m.channel === PHONE && m.retain === 'marker-frame');
  assert.deepEqual(message.body, { size: faint.size, seq: 2, win: faint.win, faint: true });

  markerFrame.setFaint(false);
  assert.equal(markerFrame.isFaint(), false);
  assert.equal(markerFrame.getSize(), plain.size);
  screen.stop();
  await phone.client.close();
});

test('the projector option (or the projector URL parameter) makes the Markers 10% of the shorter side', async () => {
  const winW = 400;
  const winH = 800;
  const expected = frameGeometry({ sceneW: W, sceneH: H, winW, winH, projector: true });
  const normal = frameGeometry({ sceneW: W, sceneH: H, winW, winH });
  assert.ok(expected.sizePx > normal.sizePx);
  assert.equal(expected.sizePx, 42, 'round(400 x 0.1 / 6) x 6');
  assert.equal(normal.sizePx, 36, 'the lower limit');
  for (const start of [() => ({ projector: true }), () => ({ search: new URLSearchParams('projector=1') }), () => ({ search: new URLSearchParams('projector=true') })]) {
    const p = page();
    const screen = await startScreen({ root: p.root, app: featuresApp, location: p.location, search: p.search, ...start(), importFeature: async () => createProbeFeature({ document: p.doc, window: p.win }) });
    assert.equal(screen.ok, true, screen.error);
    assert.equal(screen.frame.size, expected.size);
    screen.stop();
  }
  const p = page();
  const screen = await startScreen({ root: p.root, app: featuresApp, location: p.location, search: new URLSearchParams('projector=0'), importFeature: async () => createProbeFeature({ document: p.doc, window: p.win }) });
  assert.equal(screen.frame.size, normal.size, 'projector=0 is off');
  screen.stop();
});

test('the page paints the whole canvas in the paper colour, the inside of the strip in the background colour, and the Markers in ink on paper', async () => {
  const p = page();
  // features-app with its own paper and background colours (the optional screen.paper and screen.background).
  const app = { ...featuresApp, screen: { ...featuresApp.screen, paper: '#f5f0e6', background: '#203040' } };
  const probe = createProbeFeature({ document: p.doc, window: p.win });
  const screen = await startScreen({
    root: p.root, app, location: p.location, search: p.search, importFeature: async () => probe,
  });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  const winW = p.win.innerWidth;
  const winH = p.win.innerHeight;
  const geo = frameGeometry({ sceneW: W, sceneH: H, winW, winH });
  const d = geo.stripPx;

  screen.canvas.ops.length = 0;
  p.win.runFrames(1);
  const ops = screen.canvas.ops.filter((o) => o.op === 'fillRect');
  const at = (pred) => ops.findIndex(pred);
  const near = (a, b) => Math.abs(a - b) < 1e-6;

  // The paper covers the whole canvas first.
  const paper = at((o) => o.fillStyle === '#f5f0e6');
  assert.equal(paper, 0, 'the paper is painted first');
  assert.ok(ops[paper].x === 0 && ops[paper].y === 0 && ops[paper].w >= winW && ops[paper].h >= winH, 'and covers the whole canvas');

  // The App's background fills the inner rectangle, one strip in from every edge.
  const inner = at((o) => o.fillStyle === '#203040');
  assert.ok(inner > paper, 'the background is painted over the paper');
  assert.ok(near(ops[inner].x, d) && near(ops[inner].y, d) && near(ops[inner].w, winW - 2 * d) && near(ops[inner].h, winH - 2 * d), 'inside the strip');
  assert.deepEqual(geo.inner, { x: d, y: d, w: winW - 2 * d, h: winH - 2 * d });

  // The scene sits inside the strip, with the room left over showing the background.
  const { scale, offsetX, offsetY } = sceneInCanvas(screen.canvas);
  assert.ok(offsetX >= d - 1e-6 && offsetY >= d - 1e-6 && offsetX + W * scale <= winW - d + 1e-6 && offsetY + H * scale <= winH - d + 1e-6, 'the scene is inside the strip');
  assert.ok(offsetY > d + 1, 'a letterbox is left above and below the scene');
  assert.ok(at((o) => o.fillStyle === APP_FILL && o.w === W && o.h === H) > inner, 'the scene is drawn after the background');

  // The Markers: ink squares on paper, inside the strip and not over the scene.
  const darkSquares = ops.filter((o) => o.fillStyle === '#000');
  assert.equal(darkSquares.length, 24);
  assert.ok(ops.some((o) => o.fillStyle === '#f5f0e6' && o.w < geo.size), 'quiet zones and 0 bits are in the paper colour');
  for (const o of darkSquares) {
    const x0 = offsetX + scale * o.x;
    const y0 = offsetY + scale * o.y;
    const x1 = x0 + scale * o.w;
    const y1 = y0 + scale * o.w;
    const overScene = x1 > offsetX + 1e-6 && x0 < offsetX + W * scale - 1e-6 && y1 > offsetY + 1e-6 && y0 < offsetY + H * scale - 1e-6;
    assert.equal(overScene, false, 'no Marker lies over the scene');
    const insideStrip = x0 >= -1e-6 && y0 >= -1e-6 && x1 <= winW + 1e-6 && y1 <= winH + 1e-6
      && !(x1 > d + 1e-6 && x0 < winW - d - 1e-6 && y1 > d + 1e-6 && y0 < winH - d - 1e-6);
    assert.ok(insideStrip, 'every Marker lies inside the strip');
  }
  assert.deepEqual(screen.canvas.dataset.scene.split(' ').slice(0, 2).map(Number), [W, H]);

  // The phones are told the Marker size and the window rectangle, in scene units (no `faint` key while the strip is regular).
  const phone = await join(server, screen.roomId);
  const message = await phone.client.waitFor((m) => m.t === 'all' && m.channel === PHONE && m.retain === 'marker-frame');
  assert.deepEqual(message.body, { size: geo.size, seq: 1, win: geo.win });
  assert.ok(geo.win[0] < 0 && geo.win[1] < 0 && geo.win[2] > W && geo.win[3] > H, 'the window reaches past the scene on every side');
  screen.stop();
  await phone.client.close();
});

test('without screen.paper and screen.background the paper is white and the background dark (#10141c)', async () => {
  const p = page();
  const bare = { ...featuresApp, screen: { ...featuresApp.screen, background: undefined } }; // the Test_Apps set their own background
  const probe = createProbeFeature({ document: p.doc, window: p.win });
  const screen = await startScreen({ root: p.root, app: bare, location: p.location, search: p.search, importFeature: async () => probe });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  p.win.runFrames(1);
  const ops = screen.canvas.ops.filter((o) => o.op === 'fillRect');
  assert.equal(ops[0].fillStyle, '#ece6d8', 'the default paper is a soft cream');
  assert.ok(ops[0].x === 0 && ops[0].y === 0 && ops[0].w >= p.win.innerWidth, 'over the whole canvas');
  assert.ok(ops.some((o) => o.fillStyle === '#10141c'), 'the default background is dark');
  assert.equal(ops.filter((o) => o.fillStyle === '#000').length, 24);
  screen.stop();
});
test('renderScene draws the App\'s scene and the scene stages at the asked size, with or without the frame', async () => {
  const p = page();
  const { screen, probe } = await startWith(p);
  const [clock] = contexts(probe);
  clock.markerFrame.setColors('#405060', '#f0f0f0');
  let stageCalls = 0;
  clock.onDrawOverScene((gc) => {
    stageCalls++;
    gc.fillStyle = '#000007';
    gc.fillRect(0, 0, 1, 1);
  });

  const plain = clock.renderScene({ width: 480, height: 270 });
  assert.equal(plain.tagName, 'CANVAS');
  assert.equal(plain.width, 480);
  assert.equal(plain.height, 270);
  assert.ok(fills(plain, APP_FILL).some((o) => o.w === W && o.h === H), 'the App draws its whole scene in scene units');
  assert.equal(fills(plain, '#000007').length, 1, 'the scene stages are drawn too');
  assert.equal(fills(plain, '#405060').length, 0, 'no Marker_Frame unless asked');

  const framed = clock.renderScene({ width: 960, height: 540, withFrame: true });
  assert.equal(framed.width, 960);
  assert.equal(fills(framed, '#405060').length, 24, 'the Marker_Frame as shown on the page');
  assert.equal(stageCalls, 2);

  assert.throws(() => clock.renderScene({ width: 0, height: 10 }), TypeError);
  screen.stop();
});

test('phones: join and leave reach every Feature, each phone gets a Phone_Colour that it keeps across resume', async () => {
  const p = page();
  const { screen, probe } = await startWith(p);
  const [clock, numbers] = contexts(probe);
  const [clockRun, numbersRun] = probe.runs;

  const a = await join(server, screen.roomId);
  await until(() => clockRun.calls.onPhoneJoin === 1 && numbersRun.calls.onPhoneJoin === 1, 2000, 'both Features hear of the join');
  const [joinedId, { color }] = clockRun.last.onPhoneJoin;
  assert.equal(joinedId, a.phoneId);
  assert.equal(typeof color, 'string');
  assert.ok(color.length > 0);
  assert.equal(clock.phoneColor(a.phoneId), color, 'every Feature_Context knows the colour');
  assert.equal(numbers.phoneColor(a.phoneId), color);
  assert.deepEqual(clock.phones(), [a.phoneId]);

  const sent = await a.client.waitFor((m) => m.t === 'to' && m.channel === PHONE);
  assert.deepEqual(sent.body, { color }, 'the phone is sent its colour on "loupe:phone"');

  const b = await join(server, screen.roomId);
  await until(() => clockRun.calls.onPhoneJoin === 2, 2000, 'the second join');
  const colorB = clock.phoneColor(b.phoneId);
  assert.notEqual(colorB, color, 'two phones get two colours');
  assert.deepEqual((await b.client.waitFor((m) => m.t === 'to' && m.channel === PHONE)).body, { color: colorB });

  // The phone drops and comes back with its token: same id, same colour,
  // and the Features see neither a leave nor a join.
  await a.client.close();
  const back = await join(server, screen.roomId, a.token);
  assert.equal(back.resumed, true);
  assert.equal(back.phoneId, a.phoneId);
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(clockRun.calls.onPhoneLeave, 0);
  assert.equal(clockRun.calls.onPhoneJoin, 2);
  assert.equal(clock.phoneColor(a.phoneId), color, 'the colour is kept across the phone\'s resume');

  // The screen drops its link and comes back: each phone is sent its colour again.
  screen.dropLink();
  const again = await back.client.waitFor((m) => m.t === 'to' && m.channel === PHONE, 4000);
  assert.deepEqual(again.body, { color }, 'the same colour is sent again after the screen resumes');
  const againB = await b.client.waitFor((m) => m.t === 'to' && m.channel === PHONE, 4000);
  assert.deepEqual(againB.body, { color: colorB });

  // A phone that leaves for good is announced with its colour.
  await b.client.close();
  await until(() => clockRun.calls.onPhoneLeave === 1 && numbersRun.calls.onPhoneLeave === 1, 2000, 'both Features hear of the leave');
  assert.deepEqual(clockRun.last.onPhoneLeave, [b.phoneId, { color: colorB }]);
  assert.equal(clock.phoneColor(b.phoneId), null);
  assert.deepEqual(clock.phones(), [a.phoneId]);
  screen.stop();
  await back.client.close();
});

test('room.removeRetained drops one retained Feature message for phones that join afterwards', async () => {
  const p = page();
  const { screen, probe } = await startWith(p);
  const [clock] = contexts(probe);
  const channel = featureChannel('clock');
  assert.equal(clock.room.channel, channel);

  const early = await join(server, screen.roomId);
  clock.room.sendRetained('a', { n: 1 });
  clock.room.sendRetained('b', { n: 2 });
  clock.room.removeRetained('a');
  clock.room.sendRetained('c', { n: 3 });
  // Once the early phone has "c", the relay has handled the removal before it.
  await early.client.waitFor((m) => m.t === 'all' && m.channel === channel && m.retain === 'c');

  const late = await join(server, screen.roomId);
  await late.client.settle(100);
  const replayed = late.client.messages.filter((m) => m.t === 'all' && m.channel === channel).map((m) => [m.retain, m.body.n]);
  assert.deepEqual(replayed, [['b', 2], ['c', 3]], 'the removed key is not replayed, the others are');
  screen.stop();
  await early.client.close();
  await late.client.close();
});

test('a screen button sits outside the scene, at least 32×32 CSS px, and calls its handler once per press', async () => {
  const p = page();
  const { screen, probe } = await startWith(p);
  const [clock] = contexts(probe);
  let presses = 0;
  const remove = clock.buttonSlot({ label: 'Clear', onPress: () => presses++ });
  const [button] = p.root.findAll('loupe-screen-button');
  assert.ok(button, 'the button is on the page');
  assert.equal(button.textContent, 'Clear');
  const box = Object.fromEntries(['left', 'top', 'width', 'height'].map((k) => [k, parseFloat(button.style[k])]));
  assert.ok(box.width >= 32 && box.height >= 32, `big enough: ${JSON.stringify(box)}`);

  const dpr = p.win.devicePixelRatio;
  const { scale, offsetX, offsetY } = sceneInCanvas(screen.canvas);
  const scene = { left: offsetX / dpr, top: offsetY / dpr, width: (W * scale) / dpr, height: (H * scale) / dpr };
  const overlaps = box.left < scene.left + scene.width && scene.left < box.left + box.width
    && box.top < scene.top + scene.height && scene.top < box.top + box.height;
  assert.equal(overlaps, false, 'the button is outside the scene area');
  // The frame leaves a column at the right edge for the button, so no Marker is under it.
  const reduced = frameGeometry({ sceneW: W, sceneH: H, winW: p.win.innerWidth - 44, winH: p.win.innerHeight });
  assert.ok(box.left >= p.win.innerWidth - 44 - 1e-6, 'the button is in the column outside the frame');
  assert.equal(screen.metrics.entries().find((e) => e.name === 'marker size').value, reduced.size, 'the frame follows the narrower window');

  button.click();
  assert.equal(presses, 1);
  button.click();
  assert.equal(presses, 2);

  remove();
  assert.equal(p.root.findAll('loupe-screen-button').length, 0, 'remove() takes the button away');
  screen.stop();
});

test('the screen writes its baseline metrics', async () => {
  const p = page();
  const { screen, probe } = await startWith(p);
  const [clock] = contexts(probe);
  assert.equal(clock.metrics, screen.metrics, 'Features write to the page\'s Metrics_Store');
  const names = screen.metrics.entries().map((e) => e.name);
  for (const name of ['fps', 'phones', 'marker size', 'room messages']) assert.ok(names.includes(name), `metric "${name}"`);

  const phone = await join(server, screen.roomId);
  await until(() => clock.phones().length === 1, 2000, 'the phone joins');
  p.win.runFrames(70); // 70 frames 16 ms apart: one full one-second window
  const value = (name) => screen.metrics.entries().find((e) => e.name === name);
  assert.ok(Math.abs(value('fps').value - 63.5) < 1, `drawn frames per second: ${value('fps').value}`);
  assert.equal(value('fps').unit, 'frames/s');
  assert.equal(value('phones').value, 1);
  assert.equal(value('marker size').value, frameGeometry({ sceneW: W, sceneH: H, winW: p.win.innerWidth, winH: p.win.innerHeight }).size);
  assert.ok(value('room messages').value > 0, 'the join and the colour were counted');
  screen.stop();
  await phone.client.close();
});

test('a Feature that throws in start is reported by name; the others and the page keep running', async () => {
  const p = page();
  const broken = createProbeFeature({ throwIn: 'start', document: p.doc, window: p.win });
  const { screen, probe } = await startWith(p, { clock: broken });
  assert.deepEqual(screen.results.map((r) => [r.name, r.ok]), [['clock', false], ['numbers', true]]);
  assert.match(screen.results[0].error, /clock/);
  assert.equal(screen.features.clock.state, 'unavailable');
  const [message] = p.root.findAll('loupe-error');
  assert.ok(message && message.textContent.includes('clock'), 'the page shows a message naming the Feature');

  screen.canvas.ops.length = 0;
  p.win.runFrames(2);
  assert.equal(sceneFills(screen.canvas).length, 2, 'the App keeps drawing');
  assert.equal(probe.runs[0].calls.onDrawOverScene, 2, 'the other Feature keeps drawing');
  screen.stop();
  assert.equal(p.root.findAll('loupe-error').length, 0, 'stop() removes the message');
  nothingLeft(p, probe);
});

test('a Feature that throws while drawing is logged by name and the page keeps drawing', async () => {
  const p = page();
  const broken = createProbeFeature({ throwIn: 'draw', document: p.doc, window: p.win });
  const { screen, probe } = await startWith(p, { clock: broken });
  screen.canvas.ops.length = 0;
  const logged = await capturingErrors(() => p.win.runFrames(3));
  assert.equal(logged.length, 9, 'each of the three draw stages fails once per frame');
  assert.ok(logged.every(([text]) => String(text).includes('clock')), 'every log names the Feature');
  assert.ok(logged.every(([, error]) => error.message.startsWith('probe: thrown in onDraw')));
  assert.equal(p.win.pendingFrames, 1, 'the page keeps drawing');
  assert.equal(sceneFills(screen.canvas).length, 3, 'the App draws every frame');
  assert.equal(fills(screen.canvas, '#000').length, 3 * 24, 'the Marker_Frame is drawn every frame');
  assert.equal(probe.runs[0].calls.onDrawPage, 3, 'the Feature after it still draws');
  screen.stop();
  nothingLeft(p, broken);
});

test('stop() stops the Features in reverse order and removes everything they and the page added', async () => {
  const p = page();
  const order = [];
  const probe = createProbeFeature({ document: p.doc, window: p.win });
  const tracked = (name) => ({
    start(context, options) {
      const { api, stop } = probe.start(context, options);
      return { api, stop: () => { order.push(name); stop(); } };
    },
  });
  const { screen } = await startWith(p, { clock: tracked('clock'), numbers: tracked('numbers') });
  const [clock] = contexts(probe);
  assert.deepEqual(Object.keys(screen.features), ['clock', 'numbers']);
  clock.buttonSlot({ label: 'Go', onPress() {} });
  const phone = await join(server, screen.roomId);
  await until(() => probe.runs[0].calls.onPhoneJoin === 1, 2000, 'the phone joins');
  p.win.runFrames(2);
  assert.equal(probe.live.timers, 2, 'both Features added their things');
  assert.equal(probe.live.subscriptions, 2);

  screen.stop();
  assert.deepEqual(order, ['numbers', 'clock'], 'reverse start order');
  nothingLeft(p, probe);
  await phone.client.next('host-left', 2000);
  const before = { ...probe.runs[0].calls };
  p.win.runFrames(2);
  assert.deepEqual(probe.runs[0].calls, before, 'no hook runs after stop()');
  screen.stop(); // a second stop does nothing
  assert.deepEqual(order, ['numbers', 'clock']);
  await phone.client.close();
});
