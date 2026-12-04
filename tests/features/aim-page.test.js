// The `aim` Feature on real pages: a Screen_Page and a Lens_Page with the
// Test_App, joined through the real Server, in fake windows, with a camera
// that sees the screen's Markers. The player is simulated with presses on the
// tool, the arrow buttons and the Shoot button, and the phone moves by showing
// the screen elsewhere in the camera picture. The real `thumb` and `aim`
// modules run.
//
// Animation frames and their times are run by hand (win.runFrames), and every
// wait is on an event with a generous limit, so the tests do not depend on
// the machine's load.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startScreen, startLens, DEFAULT_SCENE, solveHomography, buildMarkerFrame, drawMarker, renderFrame, DICTIONARY } from '../../lib/index.js';
import aimApp, { cellAt, cellCentre, describePhone, describeScreen, readShots, parseShot } from '../apps/aim-app.js';
import { startTestServer, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const CENTRE = { x: VIEW_W / 2, y: VIEW_H / 2 };
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
// Where the camera sees the scene's corners, in picture pixels (one picture pixel is one CSS pixel).
const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
const FRAME_MS = 33;
const WAIT = 5000;

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

let rooms = 0;
const nextRoom = () => `aim-${process.pid}-${++rooms}`;

// ---- what the camera sees ---------------------------------------------------

/** QUAD moved by `dx` CSS px: the phone turned a little. */
const view = (dx = 0) => QUAD.map((p) => ({ x: p.x + dx, y: p.y }));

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

/** Records the crosshairs a 2D context draws: the centre and colour of each ring of radius 16. */
function spy(g) {
  const log = { crosshairs: [] };
  let path = [];
  g.beginPath = () => {
    path = [];
  };
  g.moveTo = () => {};
  g.lineTo = () => {};
  g.arc = (x, y, r) => path.push({ x, y, r });
  g.stroke = () => {
    for (const p of path) if (p.r === 16) log.crosshairs.push({ x: p.x, y: p.y, color: g.strokeStyle });
  };
  return log;
}

const pointerEvent = (type, t, pointerId = 1) => ({ type, pointerId, clientX: 0, clientY: 0, timeStamp: t, preventDefault() {}, stopPropagation() {} });

/** A screen with the Test_App and one phone on it, seen as `quad` (null: the camera shows nothing). */
async function startSession({ app = aimApp, quad = QUAD } = {}) {
  const room = nextRoom();
  const sp = page();
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, WAIT, 'the screen hosts its room');
  const p = page();
  const camera = createCamera(p.doc);
  const lens = await startLens({ root: p.root, app, room: screen.roomId, location: p.location, search: p.search, frameSource: camera });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block !== null && lens.client.touchesAllowed(), WAIT, 'the lens joins the room');
  const log = spy(lens.canvas.getContext('2d'));
  const phone = {
    p, lens, camera, log, screen,
    api: lens.features.aim,
    clock: 0,
    /** Runs `n` frames; `crosshairs` holds what the last one drew. */
    run(n = 1) {
      for (let i = 0; i < n; i++) {
        log.crosshairs = [];
        p.win.runFrames(1, (phone.clock += FRAME_MS));
      }
    },
    runUntil(predicate, max, label) {
      for (let i = 0; i < max; i++) {
        if (predicate()) return;
        phone.run();
      }
      assert.ok(predicate(), `${label} within ${max} frames`);
    },
    show(next) {
      camera.show(next ? markerPicture(lens.block, next) : new Uint8Array(VIEW_W * VIEW_H).fill(90));
    },
    tools: () => p.root.findAll('loupe-tool'),
    button: (label) => p.root.findAll('loupe-button').find((b) => b.getAttribute('aria-label') === label) ?? null,
    /** The Arrow_Pad, whether it shows, and one of its arrows by label. */
    pad: () => p.root.findAll('loupe-aim-pad')[0] ?? null,
    padShown: () => phone.pad() !== null && !phone.pad().hidden && phone.pad().style.display !== 'none',
    arrow: (label) => p.root.findAll('loupe-aim-arrow').find((b) => b.getAttribute('aria-label') === label) ?? null,
    /** Finger `id` goes down on an arrow or a Button_Slot button, or lets go. */
    hold(label, id = 1) {
      (phone.arrow(label) ?? phone.button(label)).fire('pointerdown', pointerEvent('pointerdown', phone.clock, id));
    },
    let(label, id = 1) {
      (phone.arrow(label) ?? phone.button(label)).fire('pointerup', pointerEvent('pointerup', phone.clock, id));
    },
    press(label) {
      phone.hold(label);
      phone.let(label);
    },
    pressTool() {
      const tool = phone.tools().find((t) => /^Aim mode/.test(t.getAttribute('aria-label')));
      assert.ok(tool, 'the aim tool');
      tool.fire('click', { type: 'click', preventDefault() {}, stopPropagation() {} });
    },
    close() {
      lens.stop();
      screen.stop();
    },
  };
  if (quad) {
    phone.show(quad);
    phone.runUntil(() => lens.status === 'tracking', 15, 'tracking');
  }
  return phone;
}

function near(actual, expected, tolerance, label) {
  assert.ok(actual, `${label}: got no point`);
  const d = Math.hypot(actual.x - expected.x, actual.y - expected.y);
  assert.ok(d <= tolerance, `${label}: (${actual.x.toFixed(2)}, ${actual.y.toFixed(2)}) is ${d.toFixed(2)} from (${expected.x.toFixed(2)}, ${expected.y.toFixed(2)})`);
}

// ---- tests ------------------------------------------------------------------

test('aim: in phone mode the crosshair sits at the view centre and the Aim_Point is the scene point under it', async () => {
  const s = await startSession();
  try {
    const heard = [];
    s.api.onAim((point, info) => heard.push({ point, mode: info.mode }));
    s.run(2);
    assert.equal(s.api.mode(), 'phone');
    near(s.api.aimPoint(), s.lens.cssToScene(CENTRE), 1e-6, 'the Aim_Point');
    assert.equal(s.api.shown(), true);
    assert.equal(s.log.crosshairs.length, 2, 'the outline and the colour');
    near(s.log.crosshairs[0], CENTRE, 0, 'the crosshair');
    assert.equal(s.log.crosshairs[1].color, '#7cffb2', 'the --loupe-accent colour by default');

    // The phone turns: the Aim_Point follows, and onAim hears each change at most once a frame.
    const before = s.api.aimPoint();
    const count = heard.length;
    let frames = 0;
    s.show(view(-120));
    s.runUntil(() => {
      frames++;
      return Math.abs(s.api.aimPoint().x - before.x) > 100;
    }, 20, 'the Aim_Point follows the phone');
    assert.ok(heard.length > count, 'onAim heard the change');
    assert.ok(heard.length - count <= frames, `at most one call a frame (${heard.length - count} in ${frames})`);
    assert.equal(heard.at(-1).mode, 'phone');
    near(heard.at(-1).point, s.api.aimPoint(), 1e-9, 'onAim got the Aim_Point');
  } finally {
    s.close();
  }
});

test('aim: the Aim_Point is null and nothing is drawn while the screen is not seen', async () => {
  const s = await startSession({ quad: null });
  try {
    s.show(null);
    s.run(3);
    assert.equal(s.api.aimPoint(), null);
    assert.equal(s.api.shown(), false);
    assert.equal(s.log.crosshairs.length, 0);
  } finally {
    s.close();
  }
});

test('aim: Shoot sends the Aim_Point and the screen marks the shot on the cell under the crosshair', async () => {
  const s = await startSession();
  try {
    s.run(2);
    const aim = s.api.aimPoint();
    const before = readShots().length;
    s.press('Shoot');
    await until(() => readShots().length > before || readShots().length === 12, WAIT, 'the shot reaches the screen');
    const shot = readShots().at(-1);
    near(shot, aim, 0.1, 'the shot');
    assert.equal(shot.cell, cellAt(aim));
    assert.notEqual(shot.cell, null, 'the view centre aims at a cell of the grid');
  } finally {
    s.close();
  }
});

test('aim: the tool switches to arrows, which start where the phone aimed and steer the crosshair while held', async () => {
  const s = await startSession();
  try {
    s.run(2);
    const start = s.api.aimPoint();
    assert.equal(s.padShown(), false, 'no Arrow_Pad in phone mode');
    s.pressTool();
    assert.equal(s.api.mode(), 'arrows');
    assert.equal(s.tools().find((t) => /^Aim mode/.test(t.getAttribute('aria-label'))).getAttribute('aria-label'), 'Aim mode (now arrows)');
    assert.equal(s.padShown(), true, 'the Arrow_Pad shows');
    for (const label of ['Up', 'Down', 'Left', 'Right']) {
      assert.ok(s.arrow(label), `the ${label} arrow`);
      assert.equal(s.button(label), null, `${label} is on the pad, not a Button_Slot button`);
    }
    s.run(1);
    near(s.api.aimPoint(), start, 1e-6, 'the arrows start at the phone\'s Aim_Point');

    s.hold('Right');
    s.run(10);
    s.let('Right');
    const moved = s.api.aimPoint();
    assert.ok(moved.x > start.x + 50, `the held arrow moved the crosshair right (${moved.x - start.x})`);
    assert.ok(Math.abs(moved.y - start.y) < 1e-6, 'and not up or down');
    s.run(3);
    assert.deepEqual(s.api.aimPoint(), moved, 'it stops when the arrow is let go');
    near(s.log.crosshairs[0], s.lens.sceneToCss(moved), 1e-6, 'the crosshair is drawn on its scene point');

    // The phone moves a little: the crosshair stays on the same scene point.
    s.show(view(40));
    s.run(15);
    near(s.api.aimPoint(), moved, 1e-6, 'the Aim_Point stays on the scene point');
    near(s.log.crosshairs[0], s.lens.sceneToCss(moved), 1e-6, 'the crosshair moved with the screen in the picture');

    s.pressTool();
    assert.equal(s.api.mode(), 'phone');
    assert.equal(s.padShown(), false, 'the Arrow_Pad is hidden');
  } finally {
    s.close();
  }
});

test('aim: the Arrow_Pad sits opposite the shooting hand, and a held arrow fills with the Phone_Colour', async () => {
  const s = await startSession({ app: { ...aimApp, features: ['thumb', { name: 'aim', options: { mode: 'arrows' } }] } });
  try {
    s.run(2);
    assert.equal(s.lens.features.thumb.holdingSide(), 'right');
    assert.equal(s.pad().className, 'loupe-aim-pad left', 'a right hand shoots, the pad is at the bottom left');
    s.lens.features.thumb.setHoldingSide('left');
    s.run(1);
    assert.equal(s.pad().className, 'loupe-aim-pad right', 'the pad follows the Holding_Side');

    s.hold('Up');
    assert.match(s.arrow('Up').className, /\bpressed\b/);
    // The Phone_Colour comes from the screen; each frame gives it to the pad once it is known.
    const padColor = () => s.pad().style.getPropertyValue?.('--loupe-aim-color') || s.pad().style['--loupe-aim-color'] || '';
    await until(() => {
      s.run(1);
      return padColor().length > 0;
    }, WAIT, 'the pad carries the Phone_Colour');
    s.let('Up');
    assert.doesNotMatch(s.arrow('Up').className, /\bpressed\b/);
  } finally {
    s.close();
  }
});

test('aim: without thumb the Arrow_Pad is for a right hand', async () => {
  const s = await startSession({ app: { ...aimApp, features: [{ name: 'aim', options: { mode: 'arrows' } }] } });
  try {
    s.run(2);
    assert.equal(s.pad().className, 'loupe-aim-pad left');
  } finally {
    s.close();
  }
});

test('aim: two fingers on two arrows move along the diagonal, and an arrow holds while any finger is on it', async () => {
  const s = await startSession({ app: { ...aimApp, features: [{ name: 'aim', options: { mode: 'arrows', speed: 200 } }] } });
  try {
    s.run(2);
    const start = s.api.aimPoint();
    s.hold('Right', 1);
    s.hold('Down', 2);
    s.run(6);
    const both = s.api.aimPoint();
    assert.ok(both.x > start.x + 10 && both.y > start.y + 10, 'down and right together');
    assert.ok(Math.abs((both.x - start.x) - (both.y - start.y)) < 1e-6, 'along the diagonal');

    s.let('Down', 2);
    s.hold('Right', 3); // a second finger on Right
    s.let('Right', 1);
    s.run(4);
    const right = s.api.aimPoint();
    assert.ok(right.x > both.x + 5, 'Right still holds with its second finger');
    assert.equal(right.y, both.y, 'Down was let go');
    s.let('Right', 3);
    s.run(2);
    assert.deepEqual(s.api.aimPoint(), right, 'it stops when the last finger lets go');
  } finally {
    s.close();
  }
});

test('aim: with one mode the tool is hidden, and crosshair: false gives the Aim_Point without drawing', async () => {
  const app = { ...aimApp, features: ['thumb', { name: 'aim', options: { modes: ['arrows'], crosshair: false, speed: 100 } }] };
  const s = await startSession({ app });
  try {
    s.run(2);
    assert.equal(s.tools().some((t) => /^Aim mode/.test(t.getAttribute('aria-label'))), false, 'no aim tool');
    assert.equal(s.api.mode(), 'arrows');
    near(s.api.aimPoint(), { x: W / 2, y: H / 2 }, 1e-9, 'the arrows start at the scene centre');
    assert.equal(s.api.shown(), false);
    assert.equal(s.log.crosshairs.length, 0);
    s.api.setMode('phone');
    assert.equal(s.api.mode(), 'phone');
    assert.throws(() => s.api.setMode('mouse'), /mode must be "phone" or "arrows"/);
  } finally {
    s.close();
  }
});

test('aim: a wrong option is refused by name and the page keeps running', async () => {
  const p = page();
  const app = { ...aimApp, features: [{ name: 'aim', options: { speed: -1 } }] };
  const lens = await startLens({ root: p.root, app, room: nextRoom(), location: p.location, search: p.search, frameSource: createCamera(p.doc) });
  try {
    assert.equal(lens.ok, true, lens.error);
    assert.deepEqual(lens.results.map((r) => [r.name, r.ok]), [['aim', false]]);
    assert.match(lens.results[0].error, /aim: option speed/);
  } finally {
    lens.stop();
  }
});

test('aim: stop() removes the tool, the arrows and the drawing', async () => {
  const s = await startSession({ app: { ...aimApp, features: [{ name: 'aim', options: { mode: 'arrows' } }] } });
  s.run(2);
  assert.ok(s.padShown() && s.arrow('Up'));
  s.close();
  assert.deepEqual(s.p.root.children, [], 'the lens page is empty');
  assert.equal(s.p.win.listenerCount, 0);
  assert.equal(s.p.win.pendingFrames, 0);
});

test('the Test_App names the cell under a point and reads only shots', () => {
  assert.equal(cellAt(cellCentre(1)), 1);
  assert.equal(cellAt(cellCentre(24)), 24);
  assert.equal(cellAt({ x: 1900, y: 20 }), null);
  assert.equal(cellAt(null), null);
  assert.deepEqual(describePhone({ point: cellCentre(7), mode: 'phone' }), ['CELL 7', 'mode: phone']);
  assert.deepEqual(describePhone({ point: null, mode: 'arrows' }), ['POINT AT THE SCREEN', 'mode: arrows']);
  assert.deepEqual(describeScreen({ shots: 0, last: null }), ['NO SHOTS YET', 'aim at a cell and press Shoot']);
  assert.deepEqual(describeScreen({ shots: 3, last: 5 }), ['SHOTS: 3', 'last shot: cell 5']);
  assert.deepEqual(parseShot({ type: 'shot', x: 1, y: 2 }), { x: 1, y: 2 });
  assert.equal(parseShot({ type: 'tap', x: 1, y: 2 }), null);
});
