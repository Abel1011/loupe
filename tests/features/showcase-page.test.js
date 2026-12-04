// The `showcase` Feature on real pages: a Screen_Page and Lens_Pages joined
// through the real Server, in fake windows, with a camera that sees the
// screen's Markers. Both Feature modules are the real ones: `showcase` and the
// `layer3d` it needs (the fake DOM has no WebGL, so layer3d draws nothing, but
// it still computes the Phone_Pose and projects points, which is all showcase
// uses). People are simulated with pointer events on the lens canvas and
// presses on the Feature's buttons; a second phone and a late phone watch.
// This also shows how to test a Feature of your own end to end.
//
// Animation frames and their times are run by hand (win.runFrames), and every
// wait is on an event with a generous limit, so the tests do not depend on
// the machine's load.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startScreen, startLens, DEFAULT_SCENE, solveHomography, buildMarkerFrame, drawMarker, renderFrame, DICTIONARY,
  FEATURE_REGISTRY, loadFeatureLogic,
} from '../../lib/index.js';
import showcaseApp, { OBJECTS, seen } from '../apps/showcase-app.js';
import { startTestServer, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

const logic = await loadFeatureLogic('showcase');
const layer3dLogic = await loadFeatureLogic('layer3d');
const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const CENTRE = { x: VIEW_W / 2, y: VIEW_H / 2 };
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
// Where the camera sees the scene's corners, in picture pixels (one picture pixel is one CSS pixel).
const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
const FRAME_MS = 33;
/** Frames that last longer than a flight (333 ms), as the phone's own clock counts them. */
const FLIGHT_FRAMES = Math.ceil(logic.FLIGHT_MS / FRAME_MS) + 2;
const RETURN_FRAMES = Math.ceil(logic.RETURN_MS / FRAME_MS) + 2;
/** Frames after which a dragged object has glided all the way to the finger (about a second). */
const GLIDE_FRAMES = 32;
const HELD_DISTANCE = 600;
const WAIT = 5000;
const REST = Object.fromEntries(OBJECTS.map((o) => [o.id, o.rest]));

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// ---- what the camera sees ---------------------------------------------------

/** QUAD scaled by `scale`, turned by `turn` radians and moved by `dx` about the view centre: the phone moved. */
function view({ scale = 1, dx = 0, turn = 0 } = {}) {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  return QUAD.map((p) => {
    const [x, y] = [(p.x - CENTRE.x) * scale, (p.y - CENTRE.y) * scale];
    return { x: CENTRE.x + dx + x * c - y * s, y: CENTRE.y + x * s + y * c };
  });
}

const pictures = new Map();
function markerPicture(block, quad) {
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

const pointerEvent = (type, t) => ({ type, pointerId: 1, clientX: 0, clientY: 0, timeStamp: t, preventDefault() {}, stopPropagation() {} });

/** A phone: a Lens_Page with the camera, frames run by hand. */
async function startPhone(room, quad = QUAD, app = showcaseApp) {
  const p = page();
  const camera = createCamera(p.doc);
  const lens = await startLens({ root: p.root, app, room, location: p.location, search: p.search, frameSource: camera });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block !== null && lens.client.touchesAllowed(), WAIT, 'the lens joins the room');
  const layer = lens.features.layer3d;
  const phone = {
    p, lens, camera, layer,
    api: lens.features.showcase,
    objects: seen.lenses.get(layer),
    clock: 0,
    time: 1000,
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
    /** The phone is shown the screen from `next` and settles on it. */
    move(next) {
      const before = layer.pose();
      camera.show(markerPicture(lens.block, next));
      phone.runUntil(() => lens.status === 'tracking' && layer.mode === 'tracked', 20, 'tracking');
      phone.run(6);
      return before;
    },
    find: (selector) => p.root.querySelector(selector),
    button: (label) => p.root.findAll('loupe-button').find((b) => b.getAttribute('aria-label') === label) ?? null,
    buttons: () => p.root.findAll('loupe-button'),
    /** The player presses and releases a button. */
    press(label) {
      const b = phone.button(label);
      assert.ok(b, `a ${label} button to press`);
      b.fire('pointerdown', pointerEvent('pointerdown', phone.clock));
      b.fire('pointerup', pointerEvent('pointerup', phone.clock + 80));
    },
    /** A finger event on the camera view. */
    pointer(type, css, id = 1) {
      lens.canvas.fire(type, { type, pointerId: id, clientX: css.x, clientY: css.y, timeStamp: (phone.time += 16), preventDefault() {}, stopPropagation() {} });
    },
    /** Where the player sees object `id` now, in CSS px. */
    cssOf(id) {
      const { position } = phone.objects[id];
      return layer.project({ x: position.x, y: position.y, z: position.z });
    },
    /** Taps the object (returns the tapped point in CSS px). */
    tap(id) {
      const css = phone.cssOf(id);
      assert.ok(css, `${id} is in view`);
      phone.pointer('pointerdown', css);
      phone.pointer('pointerup', css);
      return css;
    },
    /**
     * Taps the object and waits until the screen has granted the hold, then
     * runs the frames of its flight out of the screen (returns the tapped point).
     */
    async grab(id) {
      const css = phone.tap(id);
      await until(() => phone.api.holding() === id, WAIT, `${id} held`);
      phone.runUntil(() => phone.button('Drop') && phone.button('Return'), 10, 'the drop and return buttons');
      phone.run(FLIGHT_FRAMES);
      return css;
    },
    snap: (id) => snap(phone.objects[id]),
    state: (id) => phone.api.stateOf(id),
  };
  phone.move(quad);
  return phone;
}

/** Where a three.js object is, turned, and how big. */
function snap(obj) {
  return { position: { x: obj.position.x, y: obj.position.y, z: obj.position.z }, quaternion: obj.quaternion.toArray(), scale: obj.scale.x, visible: obj.visible };
}

/** A screen and its phones; `app` is the showcase App both pages run (with its Feature options). */
async function startSession(app = showcaseApp) {
  const sp = page();
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, WAIT, 'the screen hosts its room');
  const phones = [];
  let clock = 0;
  return {
    sp, screen, phones,
    api: screen.features.showcase,
    runScreen: () => sp.win.runFrames(1, (clock += 16)),
    async addPhone(quad = QUAD) {
      const phone = await startPhone(screen.roomId, quad, app);
      phones.push(phone);
      return phone;
    },
    close() {
      for (const phone of phones) phone.lens.stop();
      screen.stop();
    },
  };
}

const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
function near3(actual, expected, tolerance, label) {
  const d = dist3(actual, expected);
  assert.ok(d <= tolerance, `${label}: (${actual.x}, ${actual.y}, ${actual.z}) is ${d} from (${expected.x}, ${expected.y}, ${expected.z})`);
}
/** Two phones show the object at the same place, turned and sized the same. */
function sameTransform(a, b, label) {
  near3(a.position, b.position, 0.011, `${label} position`);
  assert.ok(logic.qAngle(a.quaternion, b.quaternion) < 1e-3, `${label} rotation`);
  assert.ok(Math.abs(a.scale - b.scale) < 1e-3, `${label} scale`);
}
const angleBetween = (a, b) => a.angleTo(b);
/** Where a Scene_Space point is in the camera's coordinates for `pose`. */
function inCamera(pose, p) {
  const M = pose.matrix;
  const w = [p.x, p.y, -p.z];
  return [0, 1, 2].map((r) => M[r * 3] * w[0] + M[r * 3 + 1] * w[1] + M[r * 3 + 2] * w[2] + [pose.t.x, pose.t.y, pose.t.z][r]);
}

// ---- tests ------------------------------------------------------------------

test('showcase: the registry puts the Feature on both pages and the App adds objects inside the screen', async () => {
  assert.deepEqual(FEATURE_REGISTRY.showcase.requires, ['layer3d']);
  assert.deepEqual(FEATURE_REGISTRY.showcase.pages, ['screen', 'lens']);
  const s = await startSession();
  try {
    const a = await s.addPhone();
    assert.deepEqual(a.api.ids(), ['cube', 'ball']);
    for (const { id, rest } of OBJECTS) {
      assert.equal(a.state(id), 'rest');
      assert.ok(a.layer.scene.children.includes(a.objects[id]), `${id} is in the 3D scene`);
      near3(a.snap(id).position, rest, 0, `${id} rests inside the screen`);
      assert.ok(rest.z <= 0);
    }
    assert.equal(a.api.holding(), null);
    assert.deepEqual(s.api.objects(), []);
    assert.deepEqual(s.api.stateOf('cube'), { id: 'cube', state: 'rest', phoneId: null, color: null, transform: null });

    // Bad calls are refused with the reason.
    const { THREE } = a.layer;
    const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
    assert.throws(() => a.api.add('front', mesh(), { x: 0, y: 0, z: 1 }), /restingPosition\.z must be 0 or less/);
    assert.throws(() => a.api.add('cube', mesh(), { x: 0, y: 0, z: 0 }), /already used/);
    assert.throws(() => a.api.add('', mesh(), { x: 0, y: 0, z: 0 }), /id must be/);
    assert.throws(() => a.api.add('nan', mesh(), { x: NaN, y: 0, z: 0 }), /finite numbers/);
    assert.throws(() => a.api.add('plain', {}, { x: 0, y: 0, z: 0 }), /three\.js object/);
    assert.equal(a.api.stateOf('nobody'), null);
    assert.equal(a.api.ask('nobody'), false);
    assert.equal(a.api.drop(), false, 'nothing is held');
    assert.equal(a.api.giveBack(), false);
  } finally {
    s.close();
  }
});

test('showcase: a tap on an object asks the screen, and the first asker holds it', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const b = await s.addPhone(view({ scale: 1.1, dx: 40 }));

    // A taps the cube and holds it; B's phone is told the cube is taken.
    const tapped = await a.grab('cube');
    assert.equal(a.state('cube'), 'held');
    await until(() => b.state('cube') === 'taken', WAIT, 'B hears the cube is held');
    assert.equal(b.snap('cube').visible, false, 'a cube held by another phone is not shown');
    assert.equal(s.api.stateOf('cube').phoneId, a.lens.phoneId);
    assert.equal(s.api.stateOf('cube').state, 'held');
    assert.match(s.api.stateOf('cube').color, /^#[0-9a-f]{6}$/i, 'the holder\'s colour');
    // It came out of the screen to 600 units in front of the phone, under the tapped point.
    const eye = a.layer.pose().position;
    assert.ok(Math.abs(dist3(eye, a.snap('cube').position) - HELD_DISTANCE) < 1e-3, 'in front of the phone');
    const centre = a.cssOf('cube');
    assert.ok(Math.hypot(centre.x - tapped.x, centre.y - tapped.y) < 4, `the cube shows at the tapped point ${tapped.x}, ${tapped.y}, not ${centre.x}, ${centre.y}`);
    assert.ok(dist3(a.snap('cube').position, REST.cube) > 500, 'far from where it rested');
    assert.equal(a.snap('cube').visible, true);

    // B cannot ask for it, even by sending the message itself; A keeps it.
    assert.equal(b.api.ask('cube'), false);
    b.lens.client.feature('showcase').sendToHost(logic.askMessage('cube', 'b-seat'));
    // A's second ask for another object is refused too: a phone holds one object.
    assert.equal(a.api.ask('ball'), false, 'a phone holding an object does not ask for another');
    a.lens.client.feature('showcase').sendToHost(logic.askMessage('ball', 'a-seat'));
    // Messages of one phone arrive in order, so B's own ask for the ball is the barrier.
    assert.equal(b.api.ask('ball'), true);
    await until(() => s.api.stateOf('ball').phoneId === b.lens.phoneId, WAIT, 'B holds the ball');
    assert.equal(s.api.stateOf('cube').phoneId, a.lens.phoneId, 'the first asker still holds the cube');
    assert.equal(a.api.holding(), 'cube');
    await until(() => a.state('ball') === 'taken', WAIT, 'A hears the ball is B\'s');
    assert.equal(a.api.holding(), 'cube', 'A\'s extra ask got it nothing');
    assert.equal(s.api.objects().length, 2);

    // Both holds show in the screen's marks, in each holder's colour.
    s.runScreen();
    const marks = Object.fromEntries(seen.marks.map((m) => [m.id, m]));
    assert.equal(marks.cube.state, 'held');
    assert.equal(marks.cube.color, s.api.stateOf('cube').color);
    assert.notEqual(marks.cube.color, marks.ball.color, 'each holder has a colour');
  } finally {
    s.close();
  }
});

test('showcase: two phones tapping the same object at once leave exactly one holder', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const b = await s.addPhone(view({ scale: 1.1, dx: 40 }));
    a.tap('cube');
    b.tap('cube');
    await until(() => [a, b].some((x) => x.state('cube') === 'held') && [a, b].some((x) => x.state('cube') === 'taken'), WAIT, 'one holder, one onlooker');
    const holders = [a, b].filter((x) => x.api.holding() === 'cube');
    assert.equal(holders.length, 1);
    assert.equal(s.api.stateOf('cube').phoneId, holders[0].lens.phoneId);
    assert.equal(s.api.objects().filter((o) => o.id === 'cube').length, 1);
  } finally {
    s.close();
  }
});

test('showcase: a picked-up object flies out of the screen in a third of a second, driven by the frame time', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const tapped = a.tap('cube');
    await until(() => a.api.holding() === 'cube', WAIT, 'the cube is held');
    // No frame has run since the grant: it is still where it rested.
    near3(a.snap('cube').position, REST.cube, 1e-9, 'at rest when the hold is granted');
    const eye = a.layer.pose().position;

    // Each frame takes it farther out, and it arrives at 333 ms: the frames of the phone's clock decide, not the wall clock.
    let last = 0;
    let arrivedAt = null;
    for (let frame = 0; frame < FLIGHT_FRAMES; frame++) {
      a.run();
      const out = dist3(a.snap('cube').position, REST.cube);
      assert.ok(out >= last - 1e-3, `frame ${frame}: it keeps going out`);
      last = out;
      if (arrivedAt === null && Math.abs(dist3(eye, a.snap('cube').position) - HELD_DISTANCE) < 1e-4) arrivedAt = frame;
    }
    assert.ok(arrivedAt !== null, 'it reached 600 units from the phone');
    // The first frame after the grant is time 0 of the flight; it arrives once 333 ms have gone by.
    assert.equal(arrivedAt, Math.ceil(logic.FLIGHT_MS / FRAME_MS), 'at the frame 333 ms after the first');
    const midway = a.cssOf('cube');
    assert.ok(Math.hypot(midway.x - tapped.x, midway.y - tapped.y) < 4, 'it ends under the tapped point');
    // It stays there: more frames do not change anything.
    const there = a.snap('cube');
    a.run(10);
    near3(a.snap('cube').position, there.position, 1e-6, 'stays put');
  } finally {
    s.close();
  }
});

test('showcase: a Held_Object stays 600 units in front of the camera, fixed in the camera frame, as the phone moves', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    await a.grab('cube');
    a.run(2);
    const pose = () => a.layer.pose();
    const first = { camera: inCamera(pose(), a.snap('cube').position), position: a.snap('cube').position };
    assert.ok(first.camera[2] > 100, 'the cube is in front of the camera');

    // The phone moves closer and to the side: the cube comes along, out of the screen.
    a.move(view({ scale: 1.3, dx: -90 }));
    const second = a.snap('cube');
    assert.ok(Math.abs(dist3(pose().position, second.position) - HELD_DISTANCE) < 1e-3, 'the same 600 units from the camera');
    const camera = inCamera(pose(), second.position);
    for (let k = 0; k < 3; k++) assert.ok(Math.abs(camera[k] - first.camera[k]) < 1e-3, `the same place in the camera frame (axis ${k})`);
    assert.ok(dist3(second.position, first.position) > 50, 'the cube moved with the phone');
    assert.ok(dist3(second.position, REST.cube) > 50, 'and left its resting place');
  } finally {
    s.close();
  }
});

test('showcase: a two-finger pinch scales between 0.25 and 4, a twist turns about the view axis, a drag moves it with the finger', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    await a.grab('cube');
    a.run(2);
    const cube = a.objects.cube;
    const at = { x: 300, y: 270 };
    const pinch = (to) => {
      a.pointer('pointerdown', at, 1);
      a.pointer('pointerdown', { x: at.x + 100, y: at.y }, 2);
      a.pointer('pointermove', { x: at.x + to, y: at.y }, 2);
    };
    const lift = () => {
      a.pointer('pointerup', at, 1);
      a.pointer('pointerup', at, 2);
    };

    const turn0 = cube.quaternion.clone();
    pinch(200);
    assert.ok(Math.abs(cube.scale.x - 2) < 1e-6, `twice the size, got ${cube.scale.x}`);
    assert.ok(angleBetween(cube.quaternion, turn0) < 1e-3, 'a pinch does not turn it');
    a.pointer('pointermove', { x: at.x + 100000, y: at.y }, 2);
    assert.equal(cube.scale.x, logic.MAX_SCALE, 'at most 4 times the size');
    a.pointer('pointermove', { x: at.x + 1, y: at.y }, 2);
    assert.equal(cube.scale.x, logic.MIN_SCALE, 'at least a quarter of the size');
    a.pointer('pointermove', { x: at.x + 150, y: at.y }, 2);
    assert.ok(Math.abs(cube.scale.x - 1.5) < 1e-6, 'a pinch scales by the ratio of the fingers');
    lift();

    // The next pinch starts from the size the cube has now.
    a.pointer('pointerdown', at, 1);
    a.pointer('pointerdown', { x: at.x + 100, y: at.y }, 2);
    a.pointer('pointermove', { x: at.x + 200, y: at.y }, 2);
    assert.ok(Math.abs(cube.scale.x - 3) < 1e-6, `a second pinch builds on the first, got ${cube.scale.x}`);
    lift();

    // A twist of 30°: about the view axis, the size unchanged.
    const scale = cube.scale.x;
    const before = cube.quaternion.clone();
    a.pointer('pointerdown', at, 1);
    a.pointer('pointerdown', { x: at.x + 100, y: at.y }, 2);
    a.pointer('pointermove', { x: at.x + 100 * Math.cos(Math.PI / 6), y: at.y + 100 * Math.sin(Math.PI / 6) }, 2);
    assert.ok(Math.abs(angleBetween(cube.quaternion, before) - Math.PI / 6) < 1e-3, `turned 30°, got ${angleBetween(cube.quaternion, before)}`);
    assert.ok(Math.abs(cube.scale.x - scale) < 1e-9, 'a twist does not scale it');
    lift();

    // A one-finger drag of (100, 40) px that starts on the cube moves it by that much in the view, at the same
    // distance, once it has glided after the finger; it neither turns nor scales it.
    const beforeDrag = cube.quaternion.clone();
    const shownBefore = a.cssOf('cube');
    const eye = a.layer.pose().position;
    a.pointer('pointerdown', shownBefore, 1);
    a.pointer('pointermove', { x: shownBefore.x + 100, y: shownBefore.y + 40 }, 1);
    a.run(GLIDE_FRAMES);
    const shownAfter = a.cssOf('cube');
    assert.ok(Math.hypot(shownAfter.x - (shownBefore.x + 100), shownAfter.y - (shownBefore.y + 40)) < 1, `moved by the finger, from ${shownBefore.x}, ${shownBefore.y} to ${shownAfter.x}, ${shownAfter.y}`);
    assert.ok(Math.abs(dist3(eye, cube.position) - HELD_DISTANCE) < 1e-3, 'still 600 units out');
    assert.ok(angleBetween(cube.quaternion, beforeDrag) < 1e-6, 'a drag does not turn it');
    assert.ok(Math.abs(cube.scale.x - scale) < 1e-9, 'a drag does not scale it');
    a.pointer('pointerup', { x: shownBefore.x + 100, y: shownBefore.y + 40 }, 1);

    // Pointer events while holding never ask for or drop anything.
    assert.equal(a.api.holding(), 'cube');
    assert.equal(a.state('ball'), 'rest');
  } finally {
    s.close();
  }
});

test('showcase: drop leaves the object at the same Scene_Space place for the holder, another phone and a late phone', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const b = await s.addPhone(view({ scale: 1.1, dx: 40 }));
    await a.grab('cube');
    a.move(view({ scale: 1.3, dx: -90 }));
    // Scale it and turn it, then drop it.
    const at = { x: 300, y: 270 };
    a.pointer('pointerdown', at, 1);
    a.pointer('pointerdown', { x: at.x + 100, y: at.y }, 2);
    a.pointer('pointermove', { x: at.x + 160, y: at.y + 60 }, 2);
    a.pointer('pointerup', at, 1);
    a.pointer('pointerup', at, 2);
    const shown = a.snap('cube');
    assert.ok(shown.scale > 1.3);
    assert.ok(dist3(shown.position, REST.cube) > 50, 'it left its resting place');

    a.press('Drop');
    assert.equal(a.api.holding(), null);
    assert.equal(a.state('cube'), 'dropped');
    assert.equal(a.buttons().length, 0, 'the buttons are gone');
    const dropped = a.snap('cube');
    sameTransform(dropped, shown, 'the drop is where the cube was');

    await until(() => b.state('cube') === 'dropped', WAIT, 'B sees the drop');
    assert.equal(b.snap('cube').visible, true);
    sameTransform(b.snap('cube'), dropped, 'B sees the same place');
    assert.equal(s.api.stateOf('cube').state, 'dropped');
    assert.equal(s.api.stateOf('cube').phoneId, null);
    sameTransform({ ...s.api.stateOf('cube').transform }, dropped, 'the screen knows the place');

    // Moving the phone afterwards does not move the dropped object.
    a.move(QUAD);
    sameTransform(a.snap('cube'), dropped, 'A\'s cube stays');

    // A phone that joins later gets the retained state and shows it at the same place.
    const late = await s.addPhone(view({ scale: 0.9 }));
    await until(() => late.state('cube') === 'dropped', WAIT, 'the late phone gets the drop');
    sameTransform(late.snap('cube'), dropped, 'the late phone sees the same place');
    assert.equal(late.state('ball'), 'rest');
    near3(late.snap('ball').position, REST.ball, 0, 'the other object is still at rest');

    // The screen's App was told, and it marks the dropped object.
    const changes = seen.changes.filter((c) => c.id === 'cube').map((c) => c.state);
    assert.deepEqual(changes, ['held', 'dropped']);
    s.runScreen();
    assert.deepEqual(seen.marks, [{ id: 'cube', state: 'dropped', color: '#ffffff' }]);

    // Someone else can pick the dropped object up where it lies.
    await b.grab('cube');
    assert.equal(s.api.stateOf('cube').phoneId, b.lens.phoneId);
    await until(() => a.state('cube') === 'taken' && late.state('cube') === 'taken', WAIT, 'the others hear it is held again');
  } finally {
    s.close();
  }
});

test('showcase: return puts the object back at its resting position for every phone', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const b = await s.addPhone(view({ scale: 1.1, dx: 40 }));
    await a.grab('ball');
    a.move(view({ scale: 1.25, dx: 70 }));
    assert.ok(dist3(a.snap('ball').position, REST.ball) > 50, 'the ball left the screen');
    await until(() => b.state('ball') === 'taken', WAIT, 'B hears it');

    const before = a.snap('ball').position;
    a.press('Return');
    assert.equal(a.api.holding(), null);
    assert.equal(a.state('ball'), 'rest');
    // It flies back: part of the way after a few frames, at rest once the flight is over.
    a.run(3);
    const midway = dist3(a.snap('ball').position, REST.ball);
    assert.ok(midway > 1 && midway < dist3(before, REST.ball), `on its way back (${midway.toFixed(1)} units from rest)`);
    a.run(RETURN_FRAMES);
    near3(a.snap('ball').position, REST.ball, 0, 'back at the resting position');
    assert.equal(a.snap('ball').scale, 1);
    assert.equal(a.buttons().length, 0);
    await until(() => b.state('ball') === 'rest', WAIT, 'B sees it back');
    near3(b.snap('ball').position, REST.ball, 0, 'B sees it at the resting position');
    assert.equal(b.snap('ball').visible, true);
    assert.equal(s.api.stateOf('ball').state, 'rest');
    assert.deepEqual(s.api.objects(), [], 'the screen no longer lists it');
    assert.deepEqual(seen.changes.filter((c) => c.id === 'ball').map((c) => c.state), ['held', 'rest']);

    // A phone joining now sees it at rest, and it can be asked for again.
    const late = await s.addPhone();
    await until(() => late.api.stateOf('ball') === 'rest', WAIT, 'the late phone');
    near3(late.snap('ball').position, REST.ball, 0, 'the late phone sees it at rest');
    await b.grab('ball');
  } finally {
    s.close();
  }
});

test('showcase: when the holder leaves, the object is dropped at its last reported place', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const b = await s.addPhone(view({ scale: 1.1, dx: 40 }));
    await a.grab('cube');
    a.move(view({ scale: 1.3, dx: -90 }));
    a.run(6); // the last report goes out (at most every 100 ms)
    const last = a.snap('cube');
    await until(() => {
      const t = s.api.stateOf('cube').transform;
      return t && dist3(t.position, last.position) < 0.02;
    }, WAIT, 'the screen has the last reported place');
    assert.equal(s.api.stateOf('cube').state, 'held');

    a.lens.stop();
    await until(() => s.api.stateOf('cube').state === 'dropped', WAIT, 'the screen drops it');
    assert.equal(s.api.stateOf('cube').phoneId, null);
    sameTransform(s.api.stateOf('cube').transform, last, 'dropped at the last reported place');
    await until(() => b.state('cube') === 'dropped', WAIT, 'B sees the drop');
    sameTransform(b.snap('cube'), last, 'B sees it at the last reported place');
    assert.equal(b.snap('cube').visible, true);
    assert.deepEqual(seen.changes.filter((c) => c.id === 'cube').map((c) => c.state), ['held', 'dropped']);
  } finally {
    s.close();
  }
});

test('showcase: a holder that left before reporting leaves the object at rest', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const b = await s.addPhone(view({ scale: 1.1, dx: 40 }));
    // The hold is granted, but no frame runs, so the holder never reports a place.
    a.tap('ball');
    await until(() => a.api.holding() === 'ball' && b.state('ball') === 'taken', WAIT, 'the ball is held and B knows');
    a.lens.stop();
    await until(() => b.state('ball') === 'rest', WAIT, 'the ball is free again');
    near3(b.snap('ball').position, REST.ball, 0, 'at the resting position');
    assert.equal(s.api.stateOf('ball').state, 'rest');
    assert.deepEqual(seen.changes.filter((c) => c.id === 'ball').map((c) => c.state), ['held', 'rest']);
  } finally {
    s.close();
  }
});

test('showcase: a drag that starts on an object pulls it out and goes on dragging it, a drag on nothing asks for nothing', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const b = await s.addPhone(view({ scale: 1.1, dx: 40 }));
    // A drag that starts away from every object, and a tap on an empty place, ask for nothing.
    a.pointer('pointerdown', { x: 20, y: 20 });
    a.pointer('pointermove', { x: 80, y: 20 });
    a.pointer('pointerup', { x: 80, y: 20 });
    const css = a.cssOf('cube');
    // The finger goes down on the cube and moves 60 px: the cube is asked for and then follows the finger.
    a.pointer('pointerdown', css);
    a.pointer('pointermove', { x: css.x + 60, y: css.y });
    await until(() => a.api.holding() === 'cube', WAIT, 'the cube is held by the drag');
    await until(() => b.state('cube') === 'taken', WAIT, 'B hears it');
    a.runUntil(() => a.button('Drop'), 10, 'the buttons');
    a.run(FLIGHT_FRAMES);
    const eye = a.layer.pose().position;
    assert.ok(Math.abs(dist3(eye, a.snap('cube').position) - HELD_DISTANCE) < 1e-3, '600 units out');
    const under = a.cssOf('cube');
    assert.ok(Math.hypot(under.x - (css.x + 60), under.y - css.y) < 4, 'it caught up with the finger');
    a.pointer('pointermove', { x: css.x + 100, y: css.y + 30 });
    a.run(GLIDE_FRAMES);
    const moved = a.cssOf('cube');
    assert.ok(Math.hypot(moved.x - (css.x + 100), moved.y - (css.y + 30)) < 4, 'and goes on with it');
    a.pointer('pointerup', { x: css.x + 100, y: css.y + 30 });
    assert.equal(a.api.holding(), 'cube', 'lifting the finger does not drop it');
    assert.equal(s.api.stateOf('cube').phoneId, a.lens.phoneId);
    assert.deepEqual(s.api.objects().map((o) => o.id), ['cube'], 'the empty drag asked for nothing');
    assert.equal(b.api.ask('cube'), false);
  } finally {
    s.close();
  }
});

test('showcase: an object pulled out by a drag glides after the finger from the first frame, with no jump', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const css = a.cssOf('cube');
    const finger = { x: css.x + 80, y: css.y + 20 };
    a.pointer('pointerdown', css);
    a.pointer('pointermove', { x: css.x + 20, y: css.y + 5 });
    a.pointer('pointermove', finger);
    await until(() => a.api.holding() === 'cube', WAIT, 'the cube is held by the drag');
    const gapTo = (p, f) => Math.hypot(p.x - f.x, p.y - f.y);
    // At the grant it is still where it rested, under the point the finger went down on.
    let last = a.cssOf('cube');
    assert.ok(gapTo(last, css) < 1e-6, 'no jump when the hold is granted');
    // Frame by frame it moves in small steps and keeps closing in on the finger.
    const glide = (to, frames) => {
      let gap = gapTo(last, to);
      const start = gap;
      for (let frame = 0; frame < frames; frame++) {
        a.run();
        const now = a.cssOf('cube');
        const step = gapTo(now, last);
        assert.ok(step < 0.4 * start + 1, `frame ${frame}: a step of ${step.toFixed(1)} px out of ${start.toFixed(1)}, not a jump`);
        assert.ok(gapTo(now, to) <= gap + 0.5, `frame ${frame}: it keeps closing in on the finger`);
        last = now;
        gap = gapTo(now, to);
      }
      return gap;
    };
    assert.ok(glide(finger, FLIGHT_FRAMES + GLIDE_FRAMES) < 1, 'it ends under the finger');
    const eye = a.layer.pose().position;
    assert.ok(Math.abs(dist3(eye, a.snap('cube').position) - HELD_DISTANCE) < 1e-3, '600 units out');

    // The same finger goes on moving it: the cube glides after it again, at the same distance.
    const next = { x: finger.x - 120, y: finger.y + 60 };
    a.pointer('pointermove', next);
    assert.ok(glide(next, GLIDE_FRAMES) < 1, 'under the finger again');
    assert.ok(Math.abs(dist3(eye, a.snap('cube').position) - HELD_DISTANCE) < 1e-3, 'still 600 units out');
    a.pointer('pointerup', next);

    // A new drag that starts on the Held_Object takes it along from where the finger touched it.
    const grabbed = { x: last.x + 10, y: last.y - 10 };
    a.pointer('pointerdown', grabbed);
    a.pointer('pointermove', { x: grabbed.x + 50, y: grabbed.y });
    assert.ok(glide({ x: last.x + 50, y: last.y }, GLIDE_FRAMES) < 1, 'it keeps its place under the finger');
    a.pointer('pointerup', { x: grabbed.x + 50, y: grabbed.y });
    assert.equal(a.api.holding(), 'cube');
  } finally {
    s.close();
  }
});

test('showcase: while an object is held, a drag that starts away from it turns it about the vertical axis of the view and leaves it in place', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    await a.grab('cube');
    a.run(2);
    const cube = a.objects.cube;
    const before = a.snap('cube');
    const turn0 = cube.quaternion.clone();
    const away = { x: 40, y: 500 };
    const shown = a.cssOf('cube');
    assert.ok(Math.hypot(shown.x - away.x, shown.y - away.y) > 250, 'the finger goes down away from the cube');
    a.pointer('pointerdown', away);
    a.pointer('pointermove', { x: away.x + 50, y: away.y });
    assert.ok(Math.abs(angleBetween(cube.quaternion, turn0) - 50 * logic.TURN_RAD_PER_PX) < 1e-6, `turned 0.5 rad, got ${angleBetween(cube.quaternion, turn0)}`);
    a.pointer('pointermove', { x: away.x + 50, y: away.y + 80 });
    assert.ok(Math.abs(angleBetween(cube.quaternion, turn0) - 50 * logic.TURN_RAD_PER_PX) < 1e-6, 'moving up or down does not turn it');
    a.run(GLIDE_FRAMES);
    near3(a.snap('cube').position, before.position, 1e-6, 'it stays where it was');
    assert.equal(a.snap('cube').scale, before.scale);
    a.pointer('pointerup', { x: away.x + 50, y: away.y + 80 });
  } finally {
    s.close();
  }
});

test('showcase: a finger left on the screen after a pinch neither moves nor turns the object', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    await a.grab('cube');
    a.run(2);
    const at = a.cssOf('cube');
    a.pointer('pointerdown', at, 1);
    a.pointer('pointerdown', { x: at.x + 100, y: at.y }, 2);
    a.pointer('pointermove', { x: at.x + 150, y: at.y }, 2);
    a.pointer('pointerup', { x: at.x + 150, y: at.y }, 2);
    a.run(GLIDE_FRAMES);
    const after = a.snap('cube');
    assert.ok(Math.abs(after.scale - 1.5) < 1e-6, 'the pinch scaled it');
    a.pointer('pointermove', { x: at.x + 60, y: at.y + 30 }, 1);
    a.run(GLIDE_FRAMES);
    sameTransform(a.snap('cube'), after, 'the finger left behind');
    a.pointer('pointerup', { x: at.x + 60, y: at.y + 30 }, 1);
  } finally {
    s.close();
  }
});

test('showcase: with drag, turn and pinch off, a tap still pulls an object out but fingers neither drag, turn nor scale it', async () => {
  const app = { ...showcaseApp, features: [{ name: 'showcase', options: { drag: false, turn: false, pinch: false } }] };
  const s = await startSession(app);
  try {
    const a = await s.addPhone();
    // A drag that starts on the ball asks for nothing, even when it ends where it started.
    const ball = a.cssOf('ball');
    a.pointer('pointerdown', ball);
    a.pointer('pointermove', { x: ball.x + 60, y: ball.y });
    a.pointer('pointerup', ball);
    // Messages of one phone arrive in order: the tap's ask is the barrier.
    await a.grab('cube');
    assert.deepEqual(s.api.objects().map((o) => o.id), ['cube'], 'the drag did not ask for the ball');
    a.run(2);
    const before = a.snap('cube');
    const at = a.cssOf('cube');
    a.pointer('pointerdown', at, 1);
    a.pointer('pointermove', { x: at.x + 80, y: at.y + 20 }, 1);
    a.pointer('pointerdown', { x: at.x + 100, y: at.y }, 2);
    a.pointer('pointermove', { x: at.x + 200, y: at.y + 60 }, 2);
    a.pointer('pointerup', at, 1);
    a.pointer('pointerup', at, 2);
    a.pointer('pointerdown', { x: 40, y: 500 }, 3);
    a.pointer('pointermove', { x: 140, y: 500 }, 3);
    a.pointer('pointerup', { x: 140, y: 500 }, 3);
    a.run(GLIDE_FRAMES);
    sameTransform(a.snap('cube'), before, 'untouched by the fingers');
    assert.equal(a.api.holding(), 'cube');
  } finally {
    s.close();
  }
});

test('showcase: dropButton and returnButton leave their buttons out, and giveBack still puts the object back', async () => {
  const cases = [
    { options: { dropButton: false }, drop: false, ret: true },
    { options: { returnButton: false }, drop: true, ret: false },
    { options: { dropButton: false, returnButton: false }, drop: false, ret: false },
  ];
  for (const { options, drop, ret } of cases) {
    const app = { ...showcaseApp, features: [{ name: 'showcase', options }] };
    const s = await startSession(app);
    try {
      const a = await s.addPhone();
      a.tap('cube');
      await until(() => a.api.holding() === 'cube', WAIT, 'cube held');
      a.run(FLIGHT_FRAMES);
      assert.equal(a.button('Drop') !== null, drop, `Drop button with ${JSON.stringify(options)}`);
      assert.equal(a.button('Return') !== null, ret, `Return button with ${JSON.stringify(options)}`);
      assert.equal(a.api.giveBack(), true, 'giveBack puts the object back without a button');
      a.run(RETURN_FRAMES);
      assert.equal(a.state('cube'), 'rest');
      assert.equal(a.button('Drop'), null);
      assert.equal(a.button('Return'), null);
    } finally {
      s.close();
    }
  }
});

test('showcase: a Held_Object turns with the phone, and with tilt off it keeps its orientation in the room as it follows the phone', async () => {
  const qOf = (pose) => layer3dLogic.quaternionFromMatrix(pose.matrix);
  for (const tilt of [true, false]) {
    const app = tilt ? showcaseApp : { ...showcaseApp, features: [{ name: 'showcase', options: { tilt: false } }] };
    const s = await startSession(app);
    try {
      const a = await s.addPhone();
      await a.grab('cube');
      a.run(2);
      const before = a.snap('cube');
      const poseBefore = a.layer.pose();
      // The phone rolls about 9 degrees and steps back a little.
      a.move(view({ scale: 0.9, turn: 0.15 }));
      const after = a.snap('cube');
      const phoneTurn = logic.qAngle(qOf(poseBefore), qOf(a.layer.pose()));
      assert.ok(phoneTurn > 0.1, `the phone turned ${phoneTurn} rad`);
      const objectTurn = logic.qAngle(before.quaternion, after.quaternion);
      if (tilt) assert.ok(Math.abs(objectTurn - phoneTurn) < 1e-3, `tilt: it turned ${objectTurn} rad with the phone's ${phoneTurn}`);
      else assert.ok(objectTurn < 1e-6, `no tilt: it kept its orientation, turned ${objectTurn} rad`);
      assert.ok(Math.abs(dist3(a.layer.pose().position, after.position) - HELD_DISTANCE) < 1e-3, 'it follows the phone, 600 units out');
      assert.ok(dist3(after.position, before.position) > 20, 'it moved with the phone');

      // A twist still turns it, about the view axis.
      const at = a.cssOf('cube');
      a.pointer('pointerdown', at, 1);
      a.pointer('pointerdown', { x: at.x + 100, y: at.y }, 2);
      a.pointer('pointermove', { x: at.x + 100 * Math.cos(Math.PI / 6), y: at.y + 100 * Math.sin(Math.PI / 6) }, 2);
      a.run(2);
      assert.ok(Math.abs(logic.qAngle(a.snap('cube').quaternion, after.quaternion) - Math.PI / 6) < 1e-3, 'a twist turns it 30°');
      a.pointer('pointerup', at, 1);
      a.pointer('pointerup', at, 2);
    } finally {
      s.close();
    }
  }
});

test('showcase: taps need the screen in view, and a drag away from an object asks for nothing', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const css = a.cssOf('cube');
    // A finger that starts on nothing and moves a long way is a drag, not a tap.
    a.pointer('pointerdown', { x: css.x, y: css.y + 200 });
    a.pointer('pointermove', { x: css.x + 60, y: css.y + 200 });
    a.pointer('pointerup', { x: css.x + 60, y: css.y + 200 });
    // A tap on an empty place asks for nothing.
    a.pointer('pointerdown', { x: 20, y: 20 });
    a.pointer('pointerup', { x: 20, y: 20 });
    // Messages of one phone arrive in order: a real ask is the barrier.
    a.tap('ball');
    await until(() => a.api.holding() === 'ball', WAIT, 'the ball is held');
    assert.deepEqual(s.api.objects().map((o) => o.id), ['ball'], 'the cube was never asked for');
  } finally {
    s.close();
  }
});

test('showcase: an unknown option is refused by name and the page keeps running', async () => {
  const sp = page();
  const app = { ...showcaseApp, features: [{ name: 'showcase', options: { speed: 2 } }], screen: { setup() {}, draw() {} } };
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  try {
    assert.deepEqual(screen.results.map((r) => [r.name, r.ok]), [['showcase', false]]);
    assert.match(screen.results[0].error, /showcase.*unknown option "speed"/);
  } finally {
    screen.stop();
  }
});

test('showcase: stop() removes the buttons, the claim, the listeners and the frames of both pages', async () => {
  const s = await startSession();
  const a = await s.addPhone();
  await a.grab('cube');
  a.pointer('pointerdown', { x: 300, y: 270 }, 1);
  const unsubscribe = s.api.onChange(() => {});
  assert.equal(typeof unsubscribe, 'function');
  a.lens.stop();
  assert.deepEqual(a.p.root.children, [], 'the lens page is empty');
  assert.equal(a.p.win.listenerCount, 0);
  assert.equal(a.p.win.pendingFrames, 0);
  assert.equal(a.api.drop(), false, 'nothing is held after stop');
  // Touches after stop do nothing.
  a.pointer('pointermove', { x: 320, y: 270 }, 1);
  a.pointer('pointerup', { x: 320, y: 270 }, 1);
  await until(() => s.api.stateOf('cube').state === 'dropped' || s.api.stateOf('cube').state === 'rest', WAIT, 'the holder left');
  s.screen.stop();
  assert.deepEqual(s.sp.root.children, [], 'the screen page is empty');
  assert.equal(s.sp.win.listenerCount, 0);
  assert.equal(s.sp.win.pendingFrames, 0);
});
