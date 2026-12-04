// The `wand` Feature on real pages: a Screen_Page and Lens_Pages joined
// through the real Server, in fake windows, with a camera that sees the
// screen's Markers and fake motion sensors. A person is simulated with clicks
// on the tools, pointer events on the lens canvas and sensor readings. The
// Feature module is the real one, so this also shows how to test a Feature
// of your own end to end.
//
// Animation frames and their times are run by hand (win.runFrames), so the
// one-second Touchpad timer, the send slots and the 500 ms Trail follow the
// test's clock and not the machine's load.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startScreen, startLens, DEFAULT_SCENE, solveHomography, buildMarkerFrame, drawMarker, renderFrame, DICTIONARY,
  FEATURE_REGISTRY,
} from '../../lib/index.js';
import wandApp, { seen } from '../apps/wand-app.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow, createFakeSensorSource } from '../fake-dom.js';

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const CENTRE = { x: VIEW_W / 2, y: VIEW_H / 2 };
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
// Where the camera sees the scene's corners, in picture pixels (one picture pixel is one CSS pixel).
const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
const FRAME_MS = 33;
const CHANNEL = 'loupe:wand';

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

let rooms = 0;
const nextRoom = () => `wand-${process.pid}-${++rooms}`;

// ---- what the camera sees ---------------------------------------------------

const BLANK = new Uint8Array(VIEW_W * VIEW_H).fill(90);

/** QUAD scaled by `scale`, turned by `degrees` (clockwise on the view) and moved by `dx` about the view centre. */
function view({ scale = 1, degrees = 0, dx = 0 } = {}) {
  const a = (degrees * Math.PI) / 180;
  return QUAD.map((p) => {
    const x = (p.x - CENTRE.x) * scale;
    const y = (p.y - CENTRE.y) * scale;
    return { x: CENTRE.x + dx + x * Math.cos(a) - y * Math.sin(a), y: CENTRE.y + x * Math.sin(a) + y * Math.cos(a) };
  });
}

const pictures = new Map();
/** The camera picture of the screen's Marker_Frame for `block`, seen as `quad`. */
function markerPicture(block, quad = QUAD) {
  const key = `${block}:${JSON.stringify(quad)}`;
  if (!pictures.has(key)) {
    const pixels = new Uint8Array(W * H).fill(170);
    for (const m of buildMarkerFrame(W, H, block)) drawMarker(pixels, W, H, m.x, m.y, m.size, DICTIONARY[m.id]);
    const Ht = solveHomography(CORNERS.map((from, i) => ({ from, to: quad[i] }))).H;
    pictures.set(key, renderFrame({ scenePixels: pixels, sceneW: W, sceneH: H, H: Ht, width: VIEW_W, height: VIEW_H, samples: 2 }).gray);
  }
  return pictures.get(key);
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
 * Records what a 2D context draws: filled arcs with their colour, stroked
 * lines, filled shapes (paths without arcs) and every stroked path.
 */
function spy(g) {
  const log = { dots: [], lines: [], shapes: [], strokes: [] };
  let path = [];
  g.beginPath = () => {
    path = [];
  };
  g.closePath = () => {};
  g.moveTo = (x, y) => path.push({ x, y, move: true });
  g.lineTo = (x, y) => path.push({ x, y });
  g.arc = (x, y, r) => path.push({ x, y, r, arc: true });
  g.fill = () => {
    for (const p of path) if (p.arc) log.dots.push({ x: p.x, y: p.y, color: g.fillStyle });
    if (path.length >= 3 && !path.some((p) => p.arc)) log.shapes.push({ color: g.fillStyle, points: path.slice() });
  };
  g.stroke = () => {
    if (path.length >= 2 && !path.some((p) => p.arc)) log.lines.push({ color: g.strokeStyle, points: path.slice() });
    log.strokes.push({ color: g.strokeStyle, path: path.slice() });
  };
  return log;
}

/** A phone: a Lens_Page with the camera and fake motion sensors, frames run by hand. */
async function startPhone(room, { motion = 'granted' } = {}) {
  const p = page();
  const camera = createCamera(p.doc);
  const sensors = createFakeSensorSource({ motion });
  const lens = await startLens({ root: p.root, app: wandApp, room, location: p.location, search: p.search, frameSource: camera, sensors });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block !== null && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
  const phone = {
    p, lens, camera, sensors,
    api: lens.features.wand,
    clock: 0,
    run(n = 1, step = FRAME_MS) {
      for (let i = 0; i < n; i++) p.win.runFrames(1, (phone.clock += step));
    },
    /** Runs frames until `predicate()` holds, at most `max` frames; returns how many ran. */
    runUntil(predicate, max, label) {
      for (let i = 0; i < max; i++) {
        if (predicate()) return i;
        phone.run();
      }
      assert.fail(`${label} within ${max} frames`);
    },
    tool: (label) => p.root.findAll('loupe-tool').find((t) => t.getAttribute('aria-label') === label),
    find: (selector) => p.root.querySelector(selector),
    /** The scene point the view centre aims at. */
    aim: () => lens.cssToScene(CENTRE),
    pointer(type, css, t, id = 1) {
      lens.canvas.fire(type, { type, pointerId: id, clientX: css.x, clientY: css.y, timeStamp: t, preventDefault() {}, stopPropagation() {} });
    },
    show(quad) {
      camera.show(markerPicture(lens.block, quad));
    },
    async wandOn() {
      phone.tool('Wand').click();
      assert.equal(phone.api.wandOn(), true);
      await until(() => phone.api.shakeState === 'on' || phone.api.shakeState === 'unavailable', 2000, 'the motion answer');
    },
  };
  return phone;
}

async function startSession() {
  const sp = page();
  const screen = await startScreen({ root: sp.root, app: wandApp, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  const phones = [];
  return {
    sp, screen, phones,
    api: screen.features.wand,
    log: spy(screen.canvas.getContext('2d')),
    runScreen: (time) => sp.win.runFrames(1, time),
    async addPhone(options) {
      const phone = await startPhone(screen.roomId, options);
      phone.show(QUAD);
      phone.run(3);
      assert.equal(phone.lens.status, 'tracking');
      phones.push(phone);
      return phone;
    },
    close() {
      for (const phone of phones) phone.lens.stop();
      screen.stop();
    },
  };
}

function near(actual, expected, tolerance, label) {
  assert.ok(actual, `${label}: got no point`);
  const d = Math.hypot(actual.x - expected.x, actual.y - expected.y);
  assert.ok(d <= tolerance, `${label}: (${actual.x.toFixed(2)}, ${actual.y.toFixed(2)}) is ${d.toFixed(2)} from (${expected.x.toFixed(2)}, ${expected.y.toFixed(2)})`);
}

const wandMessages = (client) => client.messages.filter((m) => m.t === 'up' && m.channel === CHANNEL);

// ---- tests ------------------------------------------------------------------

test('wand: listed for both pages; the wand and pad tools; the phone shows its own colour', async () => {
  assert.deepEqual(FEATURE_REGISTRY.wand.pages, ['screen', 'lens']);
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    assert.ok(phone.tool('Wand'), 'a Wand tool');
    assert.ok(phone.tool('Pad'), 'a Pad tool');
    const badge = phone.find('div.loupe-wand-color');
    assert.equal(badge.hidden, true, 'no colour while the wand is off');
    await phone.wandOn();
    phone.run(1);
    assert.equal(badge.hidden, false);
    assert.match(phone.api.myColor(), /^#[0-9a-f]{6}$/i);
    assert.equal(badge.getAttribute('data-color'), phone.api.myColor(), 'the badge shows the phone\'s own colour');
    assert.equal(phone.tool('Wand').getAttribute('aria-pressed'), 'true');
    phone.tool('Wand').click();
    assert.equal(phone.api.wandOn(), false);
    assert.equal(badge.hidden, true);
  } finally {
    s.close();
  }
});

test('wand: the Aim_Point goes to the host at up to 30 messages per second, and stops with the wand', async () => {
  const room = nextRoom();
  const screen = await host(server, room);
  const phone = await startPhone(room);
  try {
    phone.show(QUAD);
    phone.run(3);
    assert.equal(phone.lens.status, 'tracking');
    await phone.wandOn();
    // One second of a 60 Hz display.
    phone.run(60, 1000 / 60);
    await screen.client.settle(150);
    const sent = wandMessages(screen.client);
    assert.ok(sent.length <= 30, `${sent.length} messages in one second`);
    assert.ok(sent.length >= 25, `only ${sent.length} messages in one second`);
    const aim = phone.aim();
    for (const m of sent) near({ x: m.body.p[0], y: m.body.p[1] }, aim, 0.1, 'the Aim_Point');

    // The frames above ran faster than real time; the phone never sends more
    // than the room's cap of 30 in one real second either, so wait that out.
    await new Promise((r) => setTimeout(r, 1000));
    phone.tool('Wand').click();
    phone.run(3);
    await screen.client.settle(150);
    const after = wandMessages(screen.client).slice(sent.length);
    assert.deepEqual(after.map((m) => m.body), [{ p: null }], 'once the wand is off the phone points at nothing');
    phone.run(30);
    await screen.client.settle(100);
    assert.equal(wandMessages(screen.client).length, sent.length + 1, 'and sends nothing more');
  } finally {
    phone.lens.stop();
    await screen.client.close();
  }
});

test('wand: each phone\'s Wand_Pointer is drawn on the screen in its colour, with a Trail of the last 500 ms', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const b = await s.addPhone();
    await a.wandOn();
    await b.wandOn();
    await until(() => a.api.myColor() !== b.api.myColor(), 2000, 'two colours');
    s.runScreen(1000);
    a.run(4);
    b.run(4);
    await until(() => s.api.pointers().length === 2 && s.api.pointers().every((p) => p.trail.length >= 2), 3000, 'both pointers with a Trail');
    for (const phone of [a, b]) {
      const pointer = s.api.pointers().find((p) => p.phoneId === phone.lens.phoneId);
      assert.ok(pointer, 'a pointer for the phone');
      assert.equal(pointer.color, phone.api.myColor(), 'in the phone\'s colour');
      near(pointer, phone.aim(), 0.1, 'at the phone\'s Aim_Point');
      assert.ok(pointer.trail.every((t) => t.t === 1000), 'stamped with the screen\'s frame time');
    }

    s.log.dots.length = 0;
    s.log.lines.length = 0;
    s.runScreen(1400);
    for (const phone of [a, b]) {
      const color = phone.api.myColor();
      assert.ok(s.log.dots.some((d) => d.color === color && Math.hypot(d.x - phone.aim().x, d.y - phone.aim().y) < 0.1), `the pointer drawn in ${color}`);
      assert.ok(s.log.lines.some((l) => l.color === color), `the Trail drawn in ${color}`);
    }

    // 600 ms after the last position the Trail is gone; the pointer stays.
    s.log.lines.length = 0;
    s.runScreen(1600);
    assert.ok(s.api.pointers().every((p) => p.trail.length === 0), 'no Trail older than 500 ms');
    assert.equal(s.log.lines.length, 0, 'no Trail drawn');
    assert.equal(s.api.pointers().length, 2);

    // A phone that turns its wand off leaves the screen.
    a.api.setWand(false);
    a.run(2);
    await until(() => s.api.pointers().length === 1, 2000, 'one pointer left');
    assert.equal(s.api.pointers()[0].phoneId, b.lens.phoneId);
  } finally {
    s.close();
  }
});

test('wand: Shake and Wand_Twist from the motion sensor reach the App on the phone and, with the phone id and pointer, on the screen', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    await phone.wandOn();
    assert.equal(phone.api.shakeState, 'on');
    phone.run(2);
    const at = phone.api.pointer();
    near(at, phone.aim(), 1e-9, 'the pointer is the Aim_Point');

    // Four strong pushes back and forth, 100 ms apart.
    [15, -15, 15, -15].forEach((x, i) => phone.sensors.emitMotion({ time: 1000 + i * 100, acceleration: { x, y: 0, z: 0 } }));
    // A quick turn counter-clockwise: 300 degrees per second for 200 ms.
    for (let i = 0; i <= 5; i++) phone.sensors.emitMotion({ time: 2000 + i * 40, rotationRate: { alpha: 300, beta: 0, gamma: 0 } });
    assert.deepEqual(seen.lens.map((e) => e.kind), ['shake', 'twist']);
    assert.equal(seen.lens[1].direction, 'ccw');
    for (const e of seen.lens) near(e, at, 1e-9, `${e.kind} at the pointer`);

    phone.run(2);
    await until(() => seen.screen.length === 2, 3000, 'the gestures on the screen');
    assert.deepEqual(seen.screen.map((e) => [e.kind, e.direction]), [['shake', undefined], ['twist', 'ccw']]);
    for (const e of seen.screen) {
      assert.equal(e.phoneId, phone.lens.phoneId);
      assert.equal(e.color, phone.api.myColor());
      near(e, at, 0.1, `${e.kind} at the Wand_Pointer`);
    }
  } finally {
    s.close();
  }
});

test('wand: a fast swing of the aim is a Flick in its direction on both pages', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    phone.show(view({ scale: 0.7 }));
    phone.run(5);
    await phone.wandOn();
    phone.run(5);
    assert.deepEqual(seen.lens, []);
    const before = phone.aim();
    // The phone swings left: the screen moves right in the view.
    phone.show(view({ scale: 0.7, dx: 180 }));
    phone.runUntil(() => seen.lens.length > 0, 15, 'a Flick');
    phone.run(5);
    const after = phone.aim();
    assert.ok(after.x < before.x - 300, `the aim moved from ${before.x} to ${after.x}`);
    assert.deepEqual(seen.lens.map((e) => [e.kind, e.direction]), [['flick', 'left']]);
    await until(() => seen.screen.length === 1, 3000, 'the Flick on the screen');
    assert.deepEqual([seen.screen[0].kind, seen.screen[0].direction, seen.screen[0].phoneId], ['flick', 'left', phone.lens.phoneId]);
  } finally {
    s.close();
  }
});

test('wand: without motion readings, Shake is unavailable with a message and Wand_Twist comes from the Homography', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone({ motion: 'missing' });
    phone.show(view({ scale: 0.6 }));
    phone.run(5);
    assert.equal(phone.lens.status, 'tracking');
    await phone.wandOn();
    assert.equal(phone.api.shakeState, 'unavailable');
    const message = phone.find('div.loupe-wand-message');
    assert.equal(message.hidden, false);
    assert.equal(message.textContent, 'Shaking needs the motion sensor');
    assert.equal(phone.api.wandOn(), true, 'the wand still works');
    phone.run(5);
    assert.deepEqual(seen.lens, []);

    // The screen turns 60 degrees clockwise in the view: the phone turned counter-clockwise.
    phone.show(view({ scale: 0.6, degrees: 60 }));
    phone.runUntil(() => seen.lens.length > 0, 12, 'a Wand_Twist');
    assert.deepEqual(seen.lens.map((e) => [e.kind, e.direction]), [['twist', 'ccw']]);
    await until(() => seen.screen.length === 1, 3000, 'the Wand_Twist on the screen');
    assert.equal(seen.screen[0].phoneId, phone.lens.phoneId);
  } finally {
    s.close();
  }
});

test('wand: without the gyroscope, the Touchpad turns on after 1.2 s of Tracking_Lost and stays on until the pad tool turns it off', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    await phone.wandOn();
    phone.run(2);
    phone.camera.show(BLANK);
    phone.runUntil(() => phone.lens.status === 'tracking-lost', 40, 'Tracking_Lost');
    phone.run(34); // 1.15 s since the camera last gave the pointer
    assert.equal(phone.api.pointerMode(), 'none', 'no rotation readings, so no pointer');
    assert.equal(phone.api.padOn(), false, 'not yet');
    phone.run(4); // past 1.2 s
    assert.equal(phone.api.padOn(), true, 'the Touchpad is on');
    assert.equal(phone.api.pointerMode(), 'pad');
    assert.equal(phone.tool('Pad').getAttribute('aria-pressed'), 'true');
    assert.equal(phone.find('div.loupe-wand-pad').hidden, false, 'the Touchpad is shown');

    // Tracking returns: the Touchpad stays on.
    phone.show(QUAD);
    phone.run(5);
    assert.equal(phone.lens.status, 'tracking');
    assert.equal(phone.api.padOn(), true, 'latched');
    phone.run(60);
    assert.equal(phone.api.padOn(), true);

    phone.tool('Pad').click();
    assert.equal(phone.api.padOn(), false, 'the pad tool turns it off');
    assert.equal(phone.find('div.loupe-wand-pad').hidden, true);
    phone.tool('Pad').click();
    assert.equal(phone.api.padOn(), true, 'and on again by hand');
  } finally {
    s.close();
  }
});

const UPRIGHT = { alpha: 0, beta: 90, gamma: 0 }; // a phone held upright, its camera toward the screen

/** Runs `n` frames, each after an orientation reading (`reading` or reading(i)), as a real phone sends them. */
function turn(phone, reading, n = 1) {
  for (let i = 0; i < n; i++) {
    phone.sensors.emitOrientation(typeof reading === 'function' ? reading(i) : reading);
    phone.run();
  }
}

/** Loses the screen with the phone held still: returns the clock of the frame that lost it. */
function loseScreen(phone) {
  phone.camera.show(BLANK);
  for (let i = 0; i < 40; i++) {
    if (phone.lens.status === 'tracking-lost') return phone.clock;
    turn(phone, UPRIGHT);
  }
  assert.fail('Tracking_Lost within 40 frames');
}

test('wand: when the camera loses the screen, the gyroscope carries the Wand_Pointer on with the phone\'s turn, and the Touchpad turns on after 3 s on it', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    await phone.wandOn();
    turn(phone, UPRIGHT, 4);
    assert.equal(phone.api.pointerMode(), 'camera');
    const start = phone.api.pointer();
    near(start, phone.aim(), 1e-9, 'the camera\'s Aim_Point');

    const lostAt = loseScreen(phone);
    turn(phone, UPRIGHT);
    assert.equal(phone.api.pointerMode(), 'gyro');
    near(phone.api.pointer(), start, 1, 'the gyroscope goes on from where the camera left the pointer');

    // The phone turns 12 degrees to the right over half a second: the pointer follows to the right.
    turn(phone, (i) => ({ ...UPRIGHT, gamma: -Math.min(12, (i + 1) * 0.8) }), 15);
    const turned = phone.api.pointer();
    assert.equal(phone.api.pointerMode(), 'gyro');
    assert.ok(turned.x > start.x + 150, `the pointer moved right, from ${start.x.toFixed(1)} to ${turned.x.toFixed(1)}`);
    assert.ok(Math.abs(turned.y - start.y) < 30, 'and kept its height');
    // The frames above ran faster than real time and met the 30 per second cap: wait that out, then send.
    await new Promise((r) => setTimeout(r, 1000));
    turn(phone, { ...UPRIGHT, gamma: -12 });
    near(phone.api.pointer(), turned, 1e-6, 'held still, the pointer stays');
    await until(() => s.api.pointers()[0]?.mode === 'gyro' && Math.abs(s.api.pointers()[0].x - turned.x) < 1, 3000, 'the gyroscope\'s pointer on the screen');

    // Past 1.2 s the gyroscope still carries it; the Touchpad waits for 3 s.
    while (!phone.api.padOn()) {
      assert.ok(phone.clock - lostAt < 3100, 'the Touchpad turns on by 3 s');
      assert.equal(phone.api.pointerMode(), 'gyro', `on the gyroscope ${phone.clock - lostAt} ms after the loss`);
      turn(phone, { ...UPRIGHT, gamma: -12 });
    }
    assert.ok(phone.clock - lostAt >= 2950, `the Touchpad turned on ${phone.clock - lostAt} ms after the loss`);
    assert.equal(phone.api.pointerMode(), 'pad');
    near(phone.api.pointer(), turned, 1, 'the Touchpad starts where the gyroscope left the pointer');
  } finally {
    s.close();
  }
});

test('wand: a pointer outside the scene shows on the screen as an arrow at the scene\'s edge, pointing to where the phone aims', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    await phone.wandOn();
    turn(phone, UPRIGHT, 4);
    loseScreen(phone);
    // 50 degrees to the right: past the scene's right edge.
    turn(phone, (i) => ({ ...UPRIGHT, gamma: -Math.min(50, (i + 1) * 5) }), 20);
    const aim = phone.api.pointer();
    assert.ok(aim.x > W, `the phone aims right of the scene, at x ${aim.x.toFixed(1)}`);
    await until(() => s.api.pointers()[0]?.outside === true, 3000, 'the pointer outside the scene on the screen');
    const pointer = s.api.pointers()[0];
    assert.ok(Math.abs(pointer.x - aim.x) < 1, 'where the phone aims');

    s.log.dots.length = 0;
    s.log.shapes.length = 0;
    s.runScreen(5000);
    const color = phone.api.myColor();
    const arrows = s.log.shapes.filter((a) => a.color === color);
    assert.equal(arrows.length, 1, 'one arrow in the phone\'s colour');
    const [tip, ...corners] = arrows[0].points;
    for (const p of arrows[0].points) assert.ok(p.x >= W - 120 && p.x <= W && p.y >= 0 && p.y <= H, 'at the right edge, inside the scene');
    assert.ok(corners.every((c) => tip.x > c.x), 'pointing right');
    assert.ok(!s.log.dots.some((d) => d.color === color), 'and no dot for a pointer the scene cannot show');

    // The phone turns back: the dot is back inside the scene.
    turn(phone, { ...UPRIGHT, gamma: -5 }, 15);
    await until(() => s.api.pointers()[0]?.outside === false, 3000, 'the pointer back inside');
  } finally {
    s.close();
  }
});

test('wand: the screen draws the Wand_Pointer with a short line that turns with the wrist', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    await phone.wandOn();
    phone.run(3);
    // The screen turns 30 degrees clockwise in the view: the wrist turned 30 degrees counter-clockwise.
    phone.show(view({ degrees: 30 }));
    phone.run(5);
    await until(() => s.api.pointers()[0] && s.api.pointers()[0].roll < -25, 3000, 'the wrist roll on the screen');
    const pointer = s.api.pointers()[0];
    assert.ok(Math.abs(pointer.roll + 30) <= 3, `a roll of ${pointer.roll} degrees`);
    assert.equal(pointer.mode, 'camera');

    s.log.strokes.length = 0;
    s.runScreen(6000);
    const outline = s.log.strokes.find((st) => st.path.some((p) => p.arc && Math.hypot(p.x - pointer.x, p.y - pointer.y) < 1e-6) && st.path.some((p) => !p.arc));
    assert.ok(outline, 'the outline with the wrist line');
    const [from, to] = outline.path.filter((p) => !p.arc);
    const angle = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
    assert.ok(Math.abs(angle - (pointer.roll - 90)) < 1e-6, `the line points at ${angle.toFixed(1)} degrees, upright turned by the roll`);
    assert.ok(Math.hypot(from.x - pointer.x, from.y - pointer.y) < Math.hypot(to.x - pointer.x, to.y - pointer.y), 'outward from the pointer');
  } finally {
    s.close();
  }
});

test('wand: the Touchpad moves the pointer by a third of the scene per 200 px, and a pad tap reaches the App with source wand', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    await phone.wandOn();
    phone.run(2);
    const start = phone.api.pointer();
    phone.api.setPad(true);
    near(phone.api.pointer(), start, 1e-9, 'the pad starts at the last Aim_Point');

    // The finger moves 200 px right and 60 px up anywhere on the view.
    phone.pointer('pointerdown', { x: 100, y: 400 }, 1000);
    phone.pointer('pointermove', { x: 200, y: 370 }, 1050);
    phone.pointer('pointermove', { x: 300, y: 340 }, 1100);
    phone.pointer('pointerup', { x: 300, y: 340 }, 1150);
    const moved = { x: Math.min(W, start.x + W / 3), y: Math.max(0, start.y - (60 * W) / 600) };
    near(phone.api.pointer(), moved, 1e-6, 'the pointer after the move');
    assert.deepEqual(seen.taps, [], 'a move is not a tap, and the App saw none of it');

    // The pointer stays inside the scene.
    phone.pointer('pointerdown', { x: 100, y: 100 }, 2000);
    phone.pointer('pointermove', { x: 900, y: 100 }, 2050);
    phone.pointer('pointerup', { x: 900, y: 100 }, 2100);
    assert.equal(phone.api.pointer().x, W);

    // A tap: the App's lens tap handler gets the pointer in Scene_Coordinates, marked wand.
    const p = phone.api.pointer();
    phone.pointer('pointerdown', { x: 500, y: 300 }, 3000);
    phone.pointer('pointerup', { x: 501, y: 300 }, 3080);
    assert.equal(seen.taps.length, 1);
    assert.equal(seen.taps[0].type, 'tap');
    assert.equal(seen.taps[0].source, 'wand');
    near(seen.taps[0], p, 1e-9, 'the tap at the pointer');

    // The screen shows the pointer where the Touchpad put it.
    phone.run(2);
    await until(() => s.api.pointers()[0] && Math.abs(s.api.pointers()[0].x - W) < 0.1, 3000, 'the pointer on the screen');
    near(s.api.pointers()[0], p, 0.1, 'the Wand_Pointer on the screen');
  } finally {
    s.close();
  }
});

test('wand: an option is refused by name and the page keeps running', async () => {
  const sp = page();
  const app = { ...wandApp, features: [{ name: 'wand', options: { speed: 2 } }], screen: { ...wandApp.screen, setup() {} } };
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  try {
    assert.deepEqual(screen.results.map((r) => [r.name, r.ok]), [['wand', false]]);
    assert.match(screen.results[0].error, /wand.*no options/);
  } finally {
    screen.stop();
  }
});

test('wand: stop() removes the tools, the elements, the claim and the sensor listeners of both pages', async () => {
  const s = await startSession();
  const phone = await s.addPhone();
  await phone.wandOn();
  phone.api.setPad(true);
  phone.run(2);
  await until(() => s.api.pointers().length === 1, 2000, 'a pointer');
  assert.ok(phone.sensors.listenerCount > 0, 'the wand listens to motion');
  phone.lens.stop();
  assert.deepEqual(phone.p.root.children, [], 'the lens page is empty');
  assert.equal(phone.p.win.listenerCount, 0);
  assert.equal(phone.p.win.pendingFrames, 0);
  assert.equal(phone.sensors.listenerCount, 0, 'no motion listener is left');
  phone.pointer('pointerdown', { x: 500, y: 300 }, 9000);
  phone.pointer('pointerup', { x: 500, y: 300 }, 9050);
  assert.deepEqual(seen.taps, [], 'touches after stop() do nothing');
  s.screen.stop();
  assert.deepEqual(s.sp.root.children, [], 'the screen page is empty');
  assert.equal(s.sp.win.listenerCount, 0);
  assert.equal(s.sp.win.pendingFrames, 0);
  assert.deepEqual(s.api.pointers(), [], 'no pointer is left');
});
