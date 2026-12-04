// The `draw` Feature on real pages: a Screen_Page and Lens_Pages joined
// through the real Server, in fake windows, with a camera that sees the
// screen's Markers. A person is simulated with pointer events on the lens
// canvas. The Feature module is the real one (no importFeature override), so
// this also shows how to test a Feature of your own end to end.
//
// Pattern: start the screen, start a lens with a frame source on the same room,
// run animation frames by hand (win.runFrames), act through the page's public
// parts (tools, canvas events, the Feature_Api) and read the room's effects.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startScreen, startLens, DEFAULT_SCENE, solveHomography, mapPoint, buildMarkerFrame, drawMarker, renderFrame, DICTIONARY,
  FEATURE_REGISTRY, loadFeatureLogic,
} from '../../lib/index.js';
import drawApp from '../apps/draw-app.js';
import { startTestServer, join, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';
import { keyboardOf } from './screen-keys.js';

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
const TRUE_H = solveHomography(CORNERS.map((from, i) => ({ from, to: QUAD[i] }))).H;
const FRAME_MS = 33;
const HOLD_FRAMES = 25; // more than 600 ms of frames: the hold of the last Homography ends
const STROKE_WIDTH = 10; // the width option of the Test_App

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// ---- what the camera sees ---------------------------------------------------

const BLANK = new Uint8Array(VIEW_W * VIEW_H).fill(90);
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

function page(server_) {
  const { win, doc } = createFakeWindow();
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  const origin = `http://127.0.0.1:${server_.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server_.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams(), press: keyboardOf(win) };
}

/** Records what a 2D context draws: stroke() and fill() calls with their style, and the lines. */
function spy(g) {
  const log = { strokes: [], dots: [], lines: [] };
  let path = [];
  g.beginPath = () => {
    path = [];
  };
  g.moveTo = (x, y) => path.push({ x, y });
  g.lineTo = (x, y) => {
    path.push({ x, y });
    log.lines.push({ x, y });
  };
  g.arc = (x, y, r) => log.dots.push({ x, y, r, fillStyle: g.fillStyle });
  g.stroke = () => log.strokes.push({ strokeStyle: g.strokeStyle, lineWidth: g.lineWidth, points: path.slice() });
  return log;
}

async function startSession(app = drawApp) {
  const sp = page(server);
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  const phones = [];
  const session = {
    sp, screen,
    board: screen.canvas.getContext('2d'),
    boardLog: null,
    phones,
    api: screen.features.draw,
    runScreen: (n = 1) => sp.win.runFrames(n, 0),
    async addPhone() {
      const p = page(server);
      const camera = createCamera(p.doc);
      const lens = await startLens({ root: p.root, app, room: screen.roomId, location: p.location, search: p.search, frameSource: camera });
      assert.equal(lens.ok, true, lens.error);
      await until(() => lens.block === screen.block && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
      let clock = 0;
      const phone = {
        p, lens, camera,
        api: lens.features.draw,
        log: spy(lens.canvas.getContext('2d')),
        run(n = 1) {
          for (let i = 0; i < n; i++) p.win.runFrames(1, (clock += FRAME_MS));
        },
        tool: (label = 'Draw') => p.root.findAll('loupe-tool').find((t) => t.getAttribute('aria-label') === label),
        // A person puts a finger down at a scene point, drags through the others and lifts.
        pointer(type, css, t, id = 1) {
          lens.canvas.fire(type, { type, pointerId: id, clientX: css.x, clientY: css.y, timeStamp: t, preventDefault() {}, stopPropagation() {} });
        },
      };
      phone.camera.show(markerPicture(screen.block));
      phone.run(3);
      assert.equal(lens.status, 'tracking');
      phones.push(phone);
      return phone;
    },
    async close() {
      for (const phone of phones) phone.lens.stop();
      screen.stop();
    },
  };
  session.boardLog = spy(session.board);
  return session;
}

/** Scene points on the board of the Test_App, away from its edges. */
const PATH = [{ x: 500, y: 300 }, { x: 700, y: 360 }, { x: 900, y: 450 }, { x: 1100, y: 480 }];

function near(actual, expected, tolerance, label) {
  assert.ok(actual, `${label}: got no point`);
  const d = Math.hypot(actual.x - expected.x, actual.y - expected.y);
  assert.ok(d <= tolerance, `${label}: (${actual.x.toFixed(2)}, ${actual.y.toFixed(2)}) is ${d.toFixed(2)} from (${expected.x}, ${expected.y})`);
}

/** Draws PATH with one finger on a phone: down, moves, up. Returns the finger's CSS path. */
function drawPath(phone, time = 1000) {
  const css = PATH.map((p) => phone.lens.sceneToCss(p));
  phone.pointer('pointerdown', css[0], time);
  css.slice(1).forEach((c, i) => phone.pointer('pointermove', c, time + 16 * (i + 1)));
  phone.pointer('pointerup', css.at(-1), time + 100);
  return css;
}

// ---- tests ------------------------------------------------------------------

test('draw is listed for both pages and the tool toggles drawing on and off', async () => {
  assert.deepEqual(FEATURE_REGISTRY.draw.pages, ['screen', 'lens']);
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    const tool = phone.tool();
    assert.ok(tool, 'the lens shows a Draw tool');
    assert.equal(phone.api.isDrawing(), false);
    tool.click();
    assert.equal(phone.api.isDrawing(), true);
    tool.click();
    assert.equal(phone.api.isDrawing(), false);
    phone.api.setDrawing(true);
    assert.equal(phone.api.isDrawing(), true, 'the App can turn drawing on too');
    assert.match(phone.api.myColor(), /^#[0-9a-f]{6}$/i);

    // With drawing off the finger belongs to the App, not to the board.
    phone.api.setDrawing(false);
    drawPath(phone);
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(s.api.listStrokes(), []);
  } finally {
    await s.close();
  }
});

test('the line shows under the finger on the phone before the screen has it', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    phone.api.setDrawing(true);
    const css = PATH.map((p) => phone.lens.sceneToCss(p));
    phone.pointer('pointerdown', css[0], 1000);
    css.slice(1).forEach((c, i) => phone.pointer('pointermove', c, 1016 + 16 * i));
    phone.log.strokes.length = 0;
    phone.log.lines.length = 0;
    phone.run(1);
    // At once: one line through the finger's path, drawn on the lens canvas in the phone's colour.
    assert.equal(phone.log.strokes.length, 1);
    assert.equal(phone.log.strokes[0].strokeStyle, phone.api.myColor());
    assert.equal(phone.log.strokes[0].points.length, PATH.length);
    phone.log.strokes[0].points.forEach((pt, i) => near(pt, css[i], 1, `point ${i} under the finger`));
    assert.deepEqual(s.api.listStrokes(), [], 'the screen has not confirmed anything yet');
    phone.pointer('pointerup', css.at(-1), 1100);
  } finally {
    await s.close();
  }
});

test('strokes arrive on the screen in each phone\'s colour, at the scene points under the fingers', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const b = await s.addPhone();
    a.api.setDrawing(true);
    b.api.setDrawing(true);
    await until(() => a.api.myColor() !== b.api.myColor(), 2000, 'two colours');
    const finished = [];
    s.api.onStroke((stroke) => finished.push(stroke));

    const fingerA = drawPath(a, 1000);
    const fingerB = drawPath(b, 5000);
    await until(() => finished.length === 2, 3000, 'both strokes');

    const strokes = s.api.listStrokes();
    assert.equal(strokes.length, 2);
    for (const [phone, finger] of [[a, fingerA], [b, fingerB]]) {
      const stroke = strokes.find((st) => st.phoneId === phone.lens.phoneId);
      assert.ok(stroke, 'a stroke for the phone');
      assert.equal(stroke.color, phone.api.myColor(), 'in the phone\'s colour');
      assert.equal(stroke.width, STROKE_WIDTH);
      assert.equal(stroke.done, true);
      assert.equal(stroke.points.length, PATH.length);
      stroke.points.forEach((pt, i) => {
        near(pt, PATH[i], 0.2, `point ${i} at the scene point`);
        near(phone.lens.sceneToCss(pt), finger[i], 1, `point ${i} under the finger`);
      });
    }
    assert.notEqual(strokes[0].color, strokes[1].color, 'two phones, two colours');

    // The screen draws them over the App's scene.
    s.boardLog.strokes.length = 0;
    s.runScreen(1);
    assert.equal(s.boardLog.strokes.length, 2);
    for (const drawn of s.boardLog.strokes) {
      const stroke = strokes.find((st) => st.color === drawn.strokeStyle);
      assert.ok(stroke, 'drawn in a phone\'s colour');
      assert.equal(drawn.lineWidth, STROKE_WIDTH);
      assert.deepEqual(drawn.points, stroke.points);
    }
  } finally {
    await s.close();
  }
});

test('listStrokes, onStroke with the phone id, and clear', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    phone.api.setDrawing(true);
    const heard = [];
    const off = s.api.onStroke((stroke) => heard.push(stroke));
    drawPath(phone, 1000);
    await until(() => heard.length === 1, 3000, 'the finished stroke');
    assert.equal(heard[0].phoneId, phone.lens.phoneId);
    assert.equal(heard[0].points.length, PATH.length);
    assert.deepEqual(s.api.listStrokes().map((st) => st.id), [heard[0].id]);

    // listStrokes gives copies: changing them does not change the Board.
    s.api.listStrokes()[0].points.length = 0;
    assert.equal(s.api.listStrokes()[0].points.length, PATH.length);

    s.api.clear();
    assert.deepEqual(s.api.listStrokes(), []);
    s.boardLog.strokes.length = 0;
    s.runScreen(1);
    assert.equal(s.boardLog.strokes.length, 0, 'a cleared Board draws nothing');

    off();
    drawPath(phone, 9000);
    await until(() => s.api.listStrokes().length === 1, 3000, 'another stroke');
    assert.equal(heard.length, 1, 'an unsubscribed listener hears no more');
  } finally {
    await s.close();
  }
});

test('while Tracking_Lost holds and the Frozen_View is off, no points are added; the line ends and a new one starts when the screen is seen again', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    phone.api.setDrawing(true);
    const heard = [];
    s.api.onStroke((stroke) => heard.push(stroke));
    const css = PATH.map((p) => phone.lens.sceneToCss(p));

    phone.pointer('pointerdown', css[0], 1000);
    phone.pointer('pointermove', css[1], 1016);
    phone.camera.show(BLANK);
    phone.run(HOLD_FRAMES);
    assert.equal(phone.lens.status, 'tracking-lost');
    phone.log.lines.length = 0;
    phone.pointer('pointermove', { x: 300, y: 300 }, 1100);
    phone.pointer('pointermove', { x: 320, y: 310 }, 1116);
    phone.run(1);
    assert.deepEqual(phone.log.lines, [], 'nothing is drawn on the phone while lost');
    await until(() => heard.length === 1, 3000, 'the line that was drawn before the loss ends');
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(heard.length, 1, 'and nothing more arrives while lost');
    assert.deepEqual(heard[0].points.map((p) => [Math.round(p.x), Math.round(p.y)]), PATH.slice(0, 2).map((p) => [p.x, p.y]), 'only the points from before the loss');

    // The screen is seen again while the finger is still down: a new line starts.
    phone.camera.show(markerPicture(s.screen.block));
    phone.run(3);
    assert.equal(phone.lens.status, 'tracking');
    phone.pointer('pointermove', css[2], 1200);
    phone.pointer('pointermove', css[3], 1216);
    phone.pointer('pointerup', css[3], 1300);
    await until(() => heard.length === 2, 3000, 'the new line');
    assert.notEqual(heard[1].id, heard[0].id);
    assert.deepEqual(heard[1].points.map((p) => [Math.round(p.x), Math.round(p.y)]), PATH.slice(2).map((p) => [p.x, p.y]));
  } finally {
    await s.close();
  }
});

test('stroke points reach the screen at least every 50 ms while the finger moves', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    phone.api.setDrawing(true);
    const css = PATH.map((p) => phone.lens.sceneToCss(p));
    phone.pointer('pointerdown', css[0], 1000);
    phone.pointer('pointermove', css[1], 1010);
    // The finger rests: the points still arrive without waiting for the lift.
    await until(() => s.api.listStrokes().length === 1 && s.api.listStrokes()[0].points.length === 2, 400, 'the points while the finger rests');
    assert.equal(s.api.listStrokes()[0].done, false, 'the line is not finished');
    phone.pointer('pointerup', css[1], 1500);
    await until(() => s.api.listStrokes()[0].done, 2000, 'the end of the line');
  } finally {
    await s.close();
  }
});

/** The next message on the draw channel that a phone in the room hears from the screen. */
const drawNews = (watcher) => watcher.client.waitFor((m) => m.t === 'all' && m.channel === 'loupe:draw', 2000, 'a draw message to the phones');

test('the Erase tool next to Draw removes only that phone\'s Strokes, from the screen and for every phone', async () => {
  const s = await startSession();
  const watcher = await join(server, s.screen.roomId);
  try {
    const a = await s.addPhone();
    const b = await s.addPhone();
    const labels = a.p.root.findAll('loupe-tool').map((t) => t.getAttribute('aria-label'));
    assert.equal(labels.indexOf('Erase'), labels.indexOf('Draw') + 1, 'Erase sits right after Draw in the Tool_Column');
    assert.equal(a.tool('Erase').textContent, '⌫');

    a.api.setDrawing(true);
    b.api.setDrawing(true);
    drawPath(a, 1000);
    drawPath(a, 2000);
    drawPath(b, 3000);
    await until(() => s.api.listStrokes().filter((st) => st.done).length === 3, 3000, 'three strokes');

    a.tool('Erase').click();
    await until(() => s.api.listStrokes().length === 1, 3000, 'the strokes of phone A are erased');
    assert.equal(s.api.listStrokes()[0].phoneId, b.lens.phoneId, 'the stroke of phone B stays');
    s.boardLog.strokes.length = 0;
    s.runScreen(1);
    assert.deepEqual(s.boardLog.strokes.map((d) => d.strokeStyle), [b.api.myColor()], 'the screen draws only the stroke of phone B');
    assert.deepEqual((await drawNews(watcher)).body, { erased: a.lens.phoneId }, 'every phone is told whose strokes went');

    // Phone A draws on after erasing.
    drawPath(a, 4000);
    await until(() => s.api.listStrokes().filter((st) => st.done).length === 2, 3000, 'a new stroke of phone A');
  } finally {
    await watcher.client.close();
    await s.close();
  }
});

test('the C key on the screen removes every Stroke and tells the phones, but not while typing in a field or with Ctrl held', async () => {
  const s = await startSession();
  const watcher = await join(server, s.screen.roomId);
  try {
    const a = await s.addPhone();
    const b = await s.addPhone();
    a.api.setDrawing(true);
    b.api.setDrawing(true);
    drawPath(a, 1000);
    drawPath(b, 2000);
    await until(() => s.api.listStrokes().filter((st) => st.done).length === 2, 3000, 'two strokes');

    s.sp.press('c', { target: s.sp.doc.createElement('input') });
    s.sp.press('c', { ctrlKey: true });
    s.sp.press('x');
    assert.equal(s.api.listStrokes().length, 2, 'keys meant for something else leave the strokes alone');

    s.sp.press('c');
    assert.deepEqual(s.api.listStrokes(), []);
    s.boardLog.strokes.length = 0;
    s.runScreen(1);
    assert.equal(s.boardLog.strokes.length, 0, 'the screen draws nothing');
    assert.deepEqual((await drawNews(watcher)).body, { cleared: true }, 'every phone is told');
  } finally {
    await watcher.client.close();
    await s.close();
  }
});

test('a Stroke disappears from the screen 3 minutes after it was drawn, counted on the screen\'s frame clock', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    phone.api.setDrawing(true);
    drawPath(phone, 1000);
    await until(() => s.api.listStrokes()[0]?.done, 3000, 'the stroke');
    const frameAt = (time) => s.sp.win.runFrames(1, time);
    frameAt(10000);
    frameAt(10000 + 180000 - 1);
    assert.equal(s.api.listStrokes().length, 1, 'still there just before 3 minutes');
    s.boardLog.strokes.length = 0;
    frameAt(10000 + 180000);
    assert.deepEqual(s.api.listStrokes(), [], 'gone at 3 minutes');
    assert.equal(s.boardLog.strokes.length, 0, 'and no longer drawn');
  } finally {
    await s.close();
  }
});

test('with expireMs 0 a Stroke stays until it is erased', async () => {
  const s = await startSession({ ...drawApp, features: [{ name: 'draw', options: { width: STROKE_WIDTH, expireMs: 0 } }] });
  try {
    const phone = await s.addPhone();
    phone.api.setDrawing(true);
    drawPath(phone, 1000);
    await until(() => s.api.listStrokes()[0]?.done, 3000, 'the stroke');
    s.sp.win.runFrames(1, 10000);
    s.sp.win.runFrames(1, 10000 + 24 * 3600 * 1000);
    assert.equal(s.api.listStrokes().length, 1, 'still there a day later');
    phone.api.erase();
    await until(() => s.api.listStrokes().length === 0, 3000, 'erased from the phone');
  } finally {
    await s.close();
  }
});

test('an expireMs option that is not 0 or a positive number of ms is reported by name', async () => {
  const sp = page(server);
  const app = { ...drawApp, features: [{ name: 'draw', options: { expireMs: -1 } }], screen: { ...drawApp.screen, setup() {} } };
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  try {
    assert.deepEqual(screen.results.map((r) => [r.name, r.ok]), [['draw', false]]);
    assert.match(screen.results[0].error, /draw.*expireMs/);
  } finally {
    screen.stop();
  }
});

test('the Size tool steps the line through thin, medium and thick, and the new width starts with the next Stroke', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const labels = a.p.root.findAll('loupe-tool').map((t) => t.getAttribute('aria-label'));
    assert.equal(labels.indexOf('Size'), labels.indexOf('Erase') + 1, 'Size sits right after Erase in the Tool_Column');
    assert.equal(a.api.width(), 10, 'the medium width is the width option');

    a.api.setDrawing(true);
    const css = PATH.map((p) => a.lens.sceneToCss(p));
    a.pointer('pointerdown', css[0], 1000);
    a.pointer('pointermove', css[1], 1016);
    a.tool('Size').click(); // to thick, while a line is open
    assert.equal(a.api.width(), 10, 'the open line keeps its width');
    a.pointer('pointermove', css[2], 1032);
    a.pointer('pointerup', css[2], 1100);
    assert.equal(a.api.width(), 20, 'thick is twice the medium width');
    drawPath(a, 2000);
    await until(() => s.api.listStrokes().filter((st) => st.done).length === 2, 3000, 'two strokes');
    assert.deepEqual(s.api.listStrokes().map((st) => st.width), [10, 20], 'the first Stroke medium, the next one thick');

    a.tool('Size').click(); // back round to thin
    assert.equal(a.api.width(), 5);
    a.api.setWidth(12);
    assert.equal(a.api.width(), 12);
    assert.throws(() => a.api.setWidth(0), /draw: setWidth/);
  } finally {
    await s.close();
  }
});

test('the Color tool steps from the phone\'s own colour through the palette, and the screen draws each Stroke in the colour it was drawn with', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone();
    const labels = a.p.root.findAll('loupe-tool').map((t) => t.getAttribute('aria-label'));
    assert.equal(labels.indexOf('Color'), labels.indexOf('Size') + 1, 'Color sits right after Size in the Tool_Column');
    assert.equal(a.api.color(), null, 'it starts on the phone\'s own colour');

    a.api.setDrawing(true);
    drawPath(a, 1000);
    a.tool('Color').click();
    assert.equal(a.api.color(), '#111111', 'the first colour of the palette');
    drawPath(a, 2000);
    a.api.setColor('#E53935');
    drawPath(a, 3000);
    await until(() => s.api.listStrokes().filter((st) => st.done).length === 3, 3000, 'three strokes');
    assert.deepEqual(s.api.listStrokes().map((st) => st.color), [a.api.myColor(), '#111111', '#e53935']);
    s.boardLog.strokes.length = 0;
    s.runScreen(1);
    assert.deepEqual(s.boardLog.strokes.map((d) => d.strokeStyle), [a.api.myColor(), '#111111', '#e53935'], 'the screen draws them so');

    a.api.setColor(null);
    assert.equal(a.api.color(), null, 'null goes back to the phone\'s own colour');
    assert.throws(() => a.api.setColor('red'), /draw: setColor/);
  } finally {
    await s.close();
  }
});

test('with colors [] there is no Color tool, a colors option that is not a list of #rrggbb is reported by name, and a colour that is not #rrggbb never reaches the board', async () => {
  const quiet = { ...drawApp, features: [{ name: 'draw', options: { width: 10, colors: [] } }] };
  const s = await startSession(quiet);
  try {
    const a = await s.addPhone();
    assert.equal(a.tool('Color'), undefined);
  } finally {
    await s.close();
  }
  const sp = page(server);
  const app = { ...drawApp, features: [{ name: 'draw', options: { colors: ['red'] } }], screen: { ...drawApp.screen, setup() {} } };
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  try {
    assert.match(screen.results[0].error, /draw.*colors/);
  } finally {
    screen.stop();
  }
  const logic = await loadFeatureLogic('draw');
  assert.equal(logic.parseStrokeMessage({ id: 1, width: 4, color: 'url(x)', points: [], end: false }).color, undefined);
  assert.equal(logic.parseStrokeMessage({ id: 1, width: 4, color: '#ABCDEF', points: [], end: false }).color, '#abcdef');
});

test('with sizes [] there is no Size tool, and a sizes option that is not a list of positive numbers is reported by name', async () => {
  const quiet = { ...drawApp, features: [{ name: 'draw', options: { width: 10, sizes: [] } }] };
  const s = await startSession(quiet);
  try {
    const a = await s.addPhone();
    assert.equal(a.tool('Size'), undefined);
    assert.equal(a.api.width(), 10);
  } finally {
    await s.close();
  }
  const sp = page(server);
  const app = { ...drawApp, features: [{ name: 'draw', options: { sizes: [1, -2] } }], screen: { ...drawApp.screen, setup() {} } };
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  try {
    assert.deepEqual(screen.results.map((r) => [r.name, r.ok]), [['draw', false]]);
    assert.match(screen.results[0].error, /draw.*sizes/);
  } finally {
    screen.stop();
  }
});

test('a width option that is not a number of scene units is reported by name and the page keeps running', async () => {
  const sp = page(server);
  const app = { ...drawApp, features: [{ name: 'draw', options: { width: 0 } }], screen: { ...drawApp.screen, setup() {} } };
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  try {
    assert.deepEqual(screen.results.map((r) => [r.name, r.ok]), [['draw', false]]);
    assert.match(screen.results[0].error, /draw.*width/);
    assert.equal(screen.features.draw.state, 'unavailable');
  } finally {
    screen.stop();
  }
});

test('stop() removes the tool, the claim, the listeners and the timers of both pages', async () => {
  const s = await startSession();
  const phone = await s.addPhone();
  phone.api.setDrawing(true);
  const css = PATH.map((p) => phone.lens.sceneToCss(p));
  phone.pointer('pointerdown', css[0], 1000);
  phone.pointer('pointermove', css[1], 1010); // a point is waiting to be sent
  phone.lens.stop();
  assert.deepEqual(phone.p.root.children, [], 'the lens page is empty');
  assert.equal(phone.p.win.listenerCount, 0);
  assert.equal(phone.p.win.pendingFrames, 0);
  assert.equal(phone.p.root.findAll('loupe-tool').length, 0, 'the tool is gone');
  // Touches after stop() do nothing.
  phone.pointer('pointermove', css[2], 1020);
  s.screen.stop();
  assert.deepEqual(s.sp.root.children, [], 'the screen page is empty');
  assert.equal(s.sp.win.listenerCount, 0);
  assert.equal(s.sp.win.pendingFrames, 0);
  assert.equal(s.api.listStrokes().length, 0, 'the Board is empty after stop()');
});
