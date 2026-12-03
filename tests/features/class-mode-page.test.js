// The `class-mode` Feature on real pages: a Screen_Page and Lens_Pages joined
// through the real Server, in fake windows, with a camera that sees the
// screen's Markers. A teacher is simulated through the screen's Feature_Api
// (openQuestion, closeQuestion, readAnswers) and the players with presses on
// the answer button. The Feature module is the real one, so this also shows
// how to test a Feature of your own end to end.
//
// Animation frames and their times are run by hand (win.runFrames), and every
// wait is on an event with a generous limit, so the tests do not depend on
// the machine's load.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startScreen, startLens, DEFAULT_SCENE, solveHomography, buildMarkerFrame, drawMarker, renderFrame, DICTIONARY,
  FEATURE_REGISTRY,
} from '../../lib/index.js';
import classApp, { openNextQuestion, closeOpenQuestion, describeScreen, describePhone } from '../apps/class-mode-app.js';
import { startTestServer, host, join, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const CENTRE = { x: VIEW_W / 2, y: VIEW_H / 2 };
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
// Where the camera sees the scene's corners, in picture pixels (one picture pixel is one CSS pixel).
const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
const FRAME_MS = 33;
const CHANNEL = 'loupe:class-mode';
const WAIT = 5000;

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

let rooms = 0;
const nextRoom = () => `class-${process.pid}-${++rooms}`;

// ---- what the camera sees ---------------------------------------------------

const BLANK = new Uint8Array(VIEW_W * VIEW_H).fill(90);

/** QUAD scaled by `scale` and moved by `dx` about the view centre: the phone aims elsewhere. */
function view({ scale = 1, dx = 0 } = {}) {
  return QUAD.map((p) => ({ x: CENTRE.x + dx + (p.x - CENTRE.x) * scale, y: CENTRE.y + (p.y - CENTRE.y) * scale }));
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

/** Records what a 2D context draws: filled arcs with their colour, and stroked lines. */
function spy(g) {
  const log = { dots: [], lines: [] };
  let path = [];
  g.beginPath = () => {
    path = [];
  };
  g.moveTo = (x, y) => path.push({ x, y });
  g.lineTo = (x, y) => path.push({ x, y });
  g.arc = (x, y, r) => path.push({ x, y, r, arc: true });
  g.fill = () => {
    for (const p of path) if (p.arc) log.dots.push({ x: p.x, y: p.y, color: g.fillStyle });
  };
  g.stroke = () => {
    if (path.length >= 2 && !path.some((p) => p.arc)) log.lines.push({ color: g.strokeStyle, points: path.slice() });
  };
  return log;
}

const pointerEvent = (type, t) => ({ type, pointerId: 1, clientX: 0, clientY: 0, timeStamp: t, preventDefault() {}, stopPropagation() {} });

/** A phone: a Lens_Page with the camera, frames run by hand. */
async function startPhone(room) {
  const p = page();
  const camera = createCamera(p.doc);
  const lens = await startLens({ root: p.root, app: classApp, room, location: p.location, search: p.search, frameSource: camera });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block !== null && lens.client.touchesAllowed(), WAIT, 'the lens joins the room');
  const log = spy(lens.canvas.getContext('2d'));
  const phone = {
    p, lens, camera, log,
    api: lens.features['class-mode'],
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
    /** Waits for Question `id` to reach the phone, then runs frames until the answer button shows. */
    async ready(id) {
      await until(() => phone.api.question()?.id === id, WAIT, `Question ${id} on the phone`);
      phone.runUntil(() => phone.button() !== null, 10, 'the answer button');
    },
    button: () => p.root.findAll('loupe-button').find((b) => b.getAttribute('aria-label') === 'Answer') ?? null,
    find: (selector) => p.root.querySelector(selector),
    /** The player presses and releases the answer button. */
    press() {
      const b = phone.button();
      assert.ok(b, 'an answer button to press');
      b.fire('pointerdown', pointerEvent('pointerdown', phone.clock));
      b.fire('pointerup', pointerEvent('pointerup', phone.clock + 80));
    },
    /** The scene point the view centre aims at. */
    aim: () => lens.cssToScene(CENTRE),
    show(quad = QUAD) {
      camera.show(markerPicture(lens.block, quad));
    },
    /** Whether the last frame drew the crosshair at the view centre. */
    crosshair: () => phone.log.lines.some((l) => l.points.some((q) => q.x === CENTRE.x - 24 && q.y === CENTRE.y)
      && l.points.some((q) => q.x === CENTRE.x && q.y === CENTRE.y + 24)),
  };
  return phone;
}

async function startSession() {
  const sp = page();
  const screen = await startScreen({ root: sp.root, app: classApp, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, WAIT, 'the screen hosts its room');
  const phones = [];
  let clock = 0;
  return {
    sp, screen, phones,
    api: screen.features['class-mode'],
    log: spy(screen.canvas.getContext('2d')),
    runScreen: () => sp.win.runFrames(1, (clock += 16)),
    /** A phone that joins and tracks the screen, seen as `quad`. */
    async addPhone(quad = QUAD) {
      const phone = await startPhone(screen.roomId);
      phones.push(phone);
      phone.show(quad);
      phone.runUntil(() => phone.lens.status === 'tracking', 10, 'tracking');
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

const dotAt = (log, a) => log.dots.some((d) => d.color === a.color && Math.hypot(d.x - a.x, d.y - a.y) < 1e-9);

// ---- tests ------------------------------------------------------------------

test('class-mode: an open Question reaches a late Phone; the crosshair and answer button show once a Homography is in use', async () => {
  assert.deepEqual(FEATURE_REGISTRY['class-mode'].pages, ['screen', 'lens']);
  const s = await startSession();
  try {
    s.api.openQuestion('q1', 'Which box is blue?');
    assert.deepEqual(s.api.question(), { id: 'q1', prompt: 'Which box is blue?', live: false });

    // The phone joins after the Question was opened, and does not see the screen yet.
    const phone = await startPhone(s.screen.roomId);
    s.phones.push(phone);
    await until(() => phone.api.question() !== null, WAIT, 'the retained Question');
    assert.deepEqual(phone.api.question(), { id: 'q1', prompt: 'Which box is blue?' });
    const prompt = phone.find('div.loupe-class-prompt');
    assert.equal(prompt.hidden, false);
    assert.equal(prompt.textContent, 'Which box is blue?');
    phone.camera.show(BLANK);
    phone.run(5);
    assert.equal(phone.button(), null, 'no answer button without a Homography');
    assert.equal(phone.crosshair(), false, 'no crosshair without a Homography');
    assert.equal(phone.api.controlsShown(), false);

    phone.show(QUAD);
    phone.runUntil(() => phone.lens.status === 'tracking', 10, 'tracking');
    phone.log.lines.length = 0;
    phone.run(1);
    assert.ok(phone.button(), 'the answer button');
    assert.ok(phone.crosshair(), 'the crosshair at the view centre');
    assert.equal(phone.api.controlsShown(), true);
  } finally {
    s.close();
  }
});

test('class-mode: pressing answer sends the Aim_Point, and a second Answer of the Phone replaces the first', async () => {
  const s = await startSession();
  try {
    s.api.openQuestion('q1', 'Point at B');
    const phone = await s.addPhone(view({ scale: 0.8 }));
    await phone.ready('q1');
    const first = phone.aim();
    phone.press();
    assert.deepEqual(phone.api.lastAnswer(), { id: 'q1', x: Math.round(first.x * 10) / 10, y: Math.round(first.y * 10) / 10 });
    await until(() => s.api.readAnswers('q1').length === 1, WAIT, 'the first Answer');
    const [a] = s.api.readAnswers('q1');
    assert.equal(a.phoneId, phone.lens.phoneId);
    assert.match(a.color, /^#[0-9a-f]{6}$/i);
    near(a, first, 0.1, 'the first Answer at the Aim_Point');
    assert.match(phone.find('div.loupe-class-prompt').textContent, /answered/);

    // The phone aims somewhere else and answers again.
    phone.show(view({ scale: 0.8, dx: -150 }));
    phone.run(5);
    const second = phone.aim();
    assert.ok(Math.abs(second.x - first.x) > 100, 'the aim moved');
    phone.press();
    await until(() => Math.abs(s.api.readAnswers('q1')[0].x - second.x) < 0.1, WAIT, 'the second Answer');
    assert.equal(s.api.readAnswers('q1').length, 1, 'only the latest Answer of the Phone');
    near(s.api.readAnswers('q1')[0], second, 0.1, 'the latest Answer');
  } finally {
    s.close();
  }
});

test('class-mode: Answers for a closed or unknown Question are discarded', async () => {
  const s = await startSession();
  try {
    s.api.openQuestion('q1', 'First');
    const phone = await s.addPhone();
    await phone.ready('q1');
    phone.press();
    await until(() => s.api.readAnswers('q1').length === 1, WAIT, 'the Answer');
    const kept = s.api.readAnswers('q1');
    assert.equal(s.api.closeQuestion('q1'), true);
    assert.equal(s.api.closeQuestion('q1'), false, 'a closed Question closes once');

    // Late or made-up Answers go through the room on the Feature's channel.
    const room = phone.lens.client.feature('class-mode');
    room.sendToHost({ q: 'q1', p: [10, 10] });
    room.sendToHost({ q: 'nope', p: [20, 20] });
    // Messages of one phone arrive in order: an Answer to a new Question is the barrier.
    s.api.openQuestion('q2', 'Second');
    await phone.ready('q2');
    phone.press();
    await until(() => s.api.readAnswers('q2').length === 1, WAIT, 'the Answer to q2');
    assert.deepEqual(s.api.readAnswers('q1'), kept, 'the closed Question keeps its Answers');
    assert.deepEqual(s.api.readAnswers('nope'), [], 'an unknown Question has none');
  } finally {
    s.close();
  }
});

test('class-mode: Answer dots show in each Phone\'s colour on close, and as they arrive with live', async () => {
  const s = await startSession();
  try {
    s.api.openQuestion('q1', 'Where?');
    const a = await s.addPhone(view({ scale: 0.8, dx: 120 }));
    const b = await s.addPhone(view({ scale: 0.8, dx: -120 }));
    for (const phone of [a, b]) await phone.ready('q1');
    a.press();
    b.press();
    await until(() => s.api.readAnswers('q1').length === 2, WAIT, 'two Answers');
    const answers = s.api.readAnswers('q1');
    assert.notEqual(answers[0].color, answers[1].color, 'each Phone has its own colour');

    s.runScreen();
    assert.ok(!answers.some((x) => dotAt(s.log, x)), 'no dots while the Question is open');
    s.api.closeQuestion('q1');
    s.log.dots.length = 0;
    s.runScreen();
    for (const x of answers) assert.ok(dotAt(s.log, x), `a dot in ${x.color} at the Answer`);

    // A live Question: the old dots go, and each new dot shows as soon as it arrives.
    s.api.openQuestion('q2', 'Live', { live: true });
    s.log.dots.length = 0;
    s.runScreen();
    assert.deepEqual(s.log.dots, [], 'a new Question clears the dots');
    await a.ready('q2');
    a.press();
    await until(() => s.api.readAnswers('q2').length === 1, WAIT, 'the live Answer');
    s.runScreen();
    assert.ok(dotAt(s.log, s.api.readAnswers('q2')[0]), 'the live dot');
  } finally {
    s.close();
  }
});

test('class-mode: closing tells the Phones and hides the crosshair and the answer button', async () => {
  const s = await startSession();
  try {
    s.api.openQuestion('q1', 'Close me');
    const phone = await s.addPhone();
    await phone.ready('q1');
    s.api.closeQuestion();
    assert.equal(s.api.question(), null);
    await until(() => phone.api.question() === null, WAIT, 'the Phone hears of the close');
    assert.equal(phone.button(), null, 'the answer button is gone');
    assert.equal(phone.find('div.loupe-class-prompt').hidden, true);
    phone.log.lines.length = 0;
    phone.run(2);
    assert.equal(phone.crosshair(), false, 'the crosshair is gone');
    assert.equal(phone.api.answer(), false, 'nothing to answer');

    // A phone joining now gets the closed Question from the relay.
    const late = await join(server, s.screen.roomId);
    try {
      const replay = await late.client.waitFor((m) => m.channel === CHANNEL, WAIT, 'the retained Question');
      assert.deepEqual(replay.body, { q: 'q1', open: false });
    } finally {
      await late.client.close();
    }
  } finally {
    s.close();
  }
});

test('class-mode: a press while Tracking_Lost sends nothing and shows the hint', async () => {
  const room = nextRoom();
  const screen = await host(server, room);
  const phone = await startPhone(room);
  try {
    // The host speaks the wire protocol directly, so every Answer message is counted.
    screen.client.send({ t: 'all', channel: CHANNEL, body: { q: 'q', prompt: 'Aim', open: true }, retain: 'question' });
    phone.show(QUAD);
    await phone.ready('q');

    phone.camera.show(BLANK);
    phone.runUntil(() => phone.lens.status === 'tracking-lost', 40, 'Tracking_Lost');
    const hint = phone.find('div.loupe-class-hint');
    assert.equal(hint.hidden, true);
    phone.press();
    assert.equal(hint.hidden, false, 'the hint shows');
    assert.equal(hint.textContent, 'Point at the screen to answer');
    assert.equal(phone.api.lastAnswer(), null);

    // Back on the screen: the hint goes and the next press is the only Answer sent.
    phone.show(QUAD);
    phone.runUntil(() => phone.lens.status === 'tracking', 10, 'tracking');
    assert.equal(hint.hidden, true, 'the hint goes once the screen is found');
    phone.press();
    const answer = await screen.client.waitFor((m) => m.t === 'up' && m.channel === CHANNEL, WAIT, 'the Answer');
    near({ x: answer.body.p[0], y: answer.body.p[1] }, phone.aim(), 0.1, 'the Answer');
    await screen.client.settle(150);
    assert.equal(screen.client.messages.filter((m) => m.t === 'up' && m.channel === CHANNEL).length, 1, 'one Answer message in all');
  } finally {
    phone.lens.stop();
    await screen.client.close();
  }
});

test('class-mode: an option is refused by name and the page keeps running', async () => {
  const sp = page();
  const app = { ...classApp, features: [{ name: 'class-mode', options: { live: true } }], screen: { setup() {}, draw() {} } };
  const screen = await startScreen({ root: sp.root, app, location: sp.location, search: sp.search });
  try {
    assert.deepEqual(screen.results.map((r) => [r.name, r.ok]), [['class-mode', false]]);
    assert.match(screen.results[0].error, /class-mode.*no options/);
  } finally {
    screen.stop();
  }
});

test('class-mode: stop() removes the button, the elements and the drawing of both pages', async () => {
  const s = await startSession();
  s.api.openQuestion('q1', 'Bye');
  const phone = await s.addPhone();
  await phone.ready('q1');
  phone.press();
  await until(() => s.api.readAnswers('q1').length === 1, WAIT, 'the Answer');
  phone.lens.stop();
  assert.deepEqual(phone.p.root.children, [], 'the lens page is empty');
  assert.equal(phone.p.win.listenerCount, 0);
  assert.equal(phone.p.win.pendingFrames, 0);
  s.screen.stop();
  assert.deepEqual(s.sp.root.children, [], 'the screen page is empty');
  assert.equal(s.sp.win.listenerCount, 0);
  assert.equal(s.sp.win.pendingFrames, 0);
  assert.equal(s.api.question(), null);
});

test('the Test_App texts say the question, whether it is open and the answers', () => {
  const question = { id: 2, prompt: 'Question 2: which box is right?' };
  assert.deepEqual(describeScreen({ question: null, shown: null, answers: 0 }), ['NO QUESTION YET', 'press "Open question"']);
  assert.deepEqual(describeScreen({ question, shown: question, answers: 3 }), [`OPEN: ${question.prompt}`, 'answers so far: 3']);
  assert.deepEqual(describeScreen({ question: null, shown: question, answers: 3 }), [`CLOSED: ${question.prompt}`, 'answers received: 3']);
  assert.deepEqual(describePhone({ question: null, answer: null, last: null }), ['QUESTION: CLOSED', 'waiting for a question']);
  assert.deepEqual(describePhone({ question, answer: null, last: null }), ['QUESTION: OPEN', question.prompt, 'not answered yet']);
  assert.deepEqual(describePhone({ question, answer: { id: 2, x: 10.4, y: 20.6 }, last: null }), ['QUESTION: OPEN', question.prompt, 'answered at 10, 21']);
  assert.equal(describePhone({ question, answer: { id: 1, x: 1, y: 1 }, last: null })[2], 'not answered yet', 'an answer to an older question does not count');
});

test('the Open question and Close question buttons open and close the question on the screen and the phones', async () => {
  const sp = page();
  const screen = await startScreen({ root: sp.root, app: classApp, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  const watcher = await join(server, screen.roomId);
  try {
    const classMode = screen.features['class-mode'];
    assert.equal(closeOpenQuestion(), false, 'nothing to close yet');
    const id = openNextQuestion();
    assert.equal(classMode.question().id, id);
    assert.match(classMode.question().prompt, /^Question \d+:/);
    await until(() => watcher.client.messages.some((m) => m.channel === CHANNEL && m.body?.open === true), WAIT, 'the phones are told');
    sp.win.runFrames(1, 0); // the screen draws the new texts
    assert.equal(closeOpenQuestion(), true);
    assert.equal(classMode.question(), null);
    assert.notEqual(openNextQuestion(), id, 'the next question has the next id');
    await until(() => watcher.client.messages.some((m) => m.channel === CHANNEL && m.body?.open === false), WAIT, 'the phones are told it closed');
  } finally {
    await watcher.client.close();
    screen.stop();
  }
});
