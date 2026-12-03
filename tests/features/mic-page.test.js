// The `mic` Feature on the Lens_Page, with a fake microphone and no sound:
// the page asks for the microphone only when the player presses the button,
// the Level_Meter updates quickly, the App gets Blow events, a refused or
// missing microphone gives `unavailable` with a message, no audio goes to
// the Room, and off() and stopping the page release the microphone.
//
// Two kinds of fake are used, as an author could use them:
// - the window's fake microphone (createFakeWindow), through the lens's real
//   Sensor_Source: checks the press gesture, the media track and Web Audio;
// - createFakeSensorSource, passed as the `sensors` start option.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startLens, DEFAULT_SCENE } from '../../lib/index.js';
import micApp, { seen } from '../apps/mic-app.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow, createFakeSensorSource } from '../fake-dom.js';

const RATE = 48000;
const BLOCK = 1024; // the size of the blocks the Feature reads
const VIEW_W = 960;
const VIEW_H = 540;

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

/** One block of breath: sines of random phase between 150 and 1800 Hz, RMS 0.2. */
function breathBlock(seed) {
  let s = seed >>> 0;
  const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const waves = Array.from({ length: 60 }, () => ({ f: 150 + rand() * 1650, p: rand() * 2 * Math.PI }));
  const out = new Float32Array(BLOCK);
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) {
    for (const w of waves) out[i] += Math.sin((2 * Math.PI * w.f * i) / RATE + w.p);
    sum += out[i] * out[i];
  }
  const gain = 0.2 / Math.sqrt(sum / BLOCK);
  return out.map((v) => v * gain);
}
const breath = (n) => Array.from({ length: n }, (_, i) => breathBlock(i + 1));

function pageFor(win, doc) {
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { root, location, search: new URLSearchParams() };
}

/** A frame source that never sees the screen; the Feature does not need the camera. */
function blindCamera(doc) {
  const picture = doc.createElement('canvas');
  picture.width = VIEW_W;
  picture.height = VIEW_H;
  return { picture, grab: () => null };
}

/** Starts the lens with the `mic` Feature. `sensors` replaces the Sensor_Source when given. */
async function startSession(room, { microphone = { ok: true }, sensors = null } = {}) {
  const { win, doc } = createFakeWindow({ microphone });
  const p = pageFor(win, doc);
  const screen = await host(server, room);
  const lens = await startLens({
    root: p.root, app: micApp, room, location: p.location, search: p.search,
    frameSource: blindCamera(doc),
    ...(sensors ? { sensors } : {}),
  });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.client.touchesAllowed(), 2000, 'the lens joins the room');
  const api = lens.features.mic;
  const find = (selector) => p.root.querySelector(selector);
  return {
    win, doc, p, screen, lens, api,
    button: () => find('button.loupe-permission-button'),
    message: () => find('div.loupe-permission-message'),
    meter: () => find('div.loupe-mic-level'),
    press() {
      this.button().click();
    },
    async close() {
      lens.stop();
      await screen.client.close();
    },
  };
}

test('mic: the microphone is asked for only when the player presses the button, inside the press', async () => {
  const s = await startSession('mic-page-press');
  try {
    assert.equal(s.api.state, 'off');
    await new Promise((r) => setTimeout(r, 60));
    assert.deepEqual(s.win.permissionRequests, [], 'nothing is asked on start');
    assert.equal(s.win.tracks.length, 0);

    s.press();
    assert.deepEqual(s.win.permissionRequests, [{ kind: 'microphone', inGesture: true }]);
    await until(() => s.api.state === 'on', 2000, 'the microphone turns on');
    assert.equal(s.win.tracks.filter((t) => t.kind === 'audio').length, 1);
  } finally {
    await s.close();
  }
});

test('mic: the Level_Meter updates at least 20 times a second and follows the sound', async () => {
  const fake = createFakeSensorSource();
  let reads = 0;
  const sensors = {
    ...fake,
    async openMicrophone() {
      const mic = await fake.openMicrophone();
      return { ...mic, read: (out) => (reads++, mic.read(out)) };
    },
  };
  const s = await startSession('mic-page-meter', { sensors });
  try {
    s.press();
    await until(() => s.api.state === 'on', 2000, 'the microphone turns on');
    const from = Date.now();
    const readsFrom = reads;
    await new Promise((r) => setTimeout(r, 500));
    const perSecond = ((reads - readsFrom) * 1000) / (Date.now() - from);
    assert.ok(perSecond >= 20, `${perSecond.toFixed(1)} Level_Meter updates a second`);
    assert.equal(s.api.level, 0, 'silence shows no level');

    fake.feedAudio(...breath(4));
    await until(() => s.api.level > 0.5, 1000, 'the meter rises with the breath');
    assert.ok(s.api.level <= 1);
    assert.match(s.meter().style.width, /^\d+%$/);
    assert.ok(parseInt(s.meter().style.width, 10) > 0, 'and the meter bar grows');
  } finally {
    await s.close();
  }
});

test('mic: the App gets Blow start, strength and end events for breath, and none for a tone', async () => {
  const fake = createFakeSensorSource();
  const s = await startSession('mic-page-events', { sensors: fake });
  try {
    s.press();
    await until(() => s.api.state === 'on', 2000, 'the microphone turns on');

    // A 440 Hz tone: no Blow.
    const tone = new Float32Array(BLOCK).map((_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / RATE));
    fake.feedAudio(...Array.from({ length: 15 }, () => tone));
    await until(() => s.api.level > 0.5, 1000, 'the tone reaches the meter');
    await new Promise((r) => setTimeout(r, 400));
    assert.deepEqual(seen.events, [], 'a tone is not a Blow');
    assert.equal(s.api.blowing, false);

    // Breath for 24 blocks (about 510 ms), then silence.
    fake.feedAudio(...breath(24));
    await until(() => s.api.blowing, 2000, 'the Blow starts');
    assert.equal(seen.events[0].type, 'start');
    assert.ok(seen.events[0].strength > 0 && seen.events[0].strength <= 1);
    assert.ok(s.api.strength > 0 && s.api.strength <= 1);
    await until(() => seen.events.at(-1)?.type === 'end', 3000, 'the Blow ends');
    assert.equal(s.api.blowing, false);
    assert.equal(s.api.strength, 0);
    const types = seen.events.map((e) => e.type);
    assert.equal(types.filter((t) => t === 'start').length, 1);
    assert.equal(types.filter((t) => t === 'end').length, 1);
    assert.ok(types.filter((t) => t === 'strength').length >= 10, 'strength is reported while the Blow lasts');
    assert.equal(seen.events.at(-1).strength, 0);
  } finally {
    await s.close();
  }
});

test('mic: a refused or missing microphone gives unavailable with a message, and the page keeps running', async () => {
  for (const [name, microphone] of [['NotAllowedError', { ok: false, name: 'NotAllowedError' }], ['NotFoundError', { ok: false, name: 'NotFoundError' }]]) {
    const s = await startSession(`mic-page-${name}`, { sensors: createFakeSensorSource({ microphone }) });
    try {
      s.press();
      await until(() => s.api.state === 'unavailable', 2000, `${name}: unavailable`);
      assert.match(s.message().textContent, /Microphone is not available/);
      assert.equal(s.message().hidden, false);
      assert.equal(s.api.blowing, false);
      assert.equal(s.lens.ok, true);
    } finally {
      await s.close();
    }
  }

  // Through the window's own microphone: refused in the browser.
  const s = await startSession('mic-page-window-denied', { microphone: { ok: false, name: 'NotAllowedError' } });
  try {
    s.press();
    await until(() => s.api.state === 'unavailable', 2000, 'the browser refuses');
    assert.match(s.message().textContent, /Microphone is not available/);
    assert.equal(s.win.tracks.length, 0);
  } finally {
    await s.close();
  }
});

test('mic: no Room message carries audio, and nothing is played', async () => {
  const s = await startSession('mic-page-room', { microphone: { ok: true, sampleRate: RATE, blocks: breath(30) } });
  try {
    s.press();
    await until(() => s.api.state === 'on', 2000, 'the microphone turns on');
    await until(() => seen.events.some((e) => e.type === 'end'), 3000, 'a Blow came and went');
    await s.screen.client.settle(100);
    const fromLens = s.screen.client.messages.filter((m) => m.t === 'up' || m.t === 'all' || m.t === 'to');
    assert.deepEqual(fromLens, [], 'the lens sent no message while the microphone was on');
    assert.ok(!JSON.stringify(s.screen.client.messages).includes('loupe:mic'), 'and none on a mic channel');
    assert.ok(s.win.audioContexts.length > 0 && s.win.audioContexts.every((c) => c.connectedToDestination === false), 'no node reaches the speakers');
  } finally {
    await s.close();
  }
});

test('mic: off() and stopping the page stop the media track and clean up', async () => {
  const s = await startSession('mic-page-off', { microphone: { ok: true, sampleRate: RATE, blocks: breath(60) } });
  try {
    s.press();
    await until(() => s.api.state === 'on', 2000, 'the microphone turns on');
    await until(() => s.api.blowing, 2000, 'a Blow is under way');
    const track = s.win.tracks.find((t) => t.kind === 'audio');
    assert.equal(track.stopped, false);

    s.api.off();
    assert.equal(track.stopped, true, 'off() stops the media track');
    assert.equal(s.win.openAudioContexts, 0, 'and closes Web Audio');
    assert.equal(s.api.state, 'off');
    assert.equal(s.api.blowing, false);
    assert.equal(seen.events.at(-1).type, 'end', 'a Blow in progress ends');
    const count = seen.events.length;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(seen.events.length, count, 'no more events after off()');

    // The player can turn it on again.
    s.win.feedAudio(...breath(2));
    s.press();
    await until(() => s.api.state === 'on', 2000, 'the microphone turns on again');
    const second = s.win.tracks.filter((t) => t.kind === 'audio').at(-1);
    assert.notEqual(second, track);
    assert.equal(second.stopped, false);
  } finally {
    await s.close();
  }
  const open = s.win.tracks.filter((t) => t.kind === 'audio' && !t.stopped);
  assert.equal(open.length, 0, 'stopping the page stops every media track');
  assert.equal(s.win.openAudioContexts, 0);
  assert.equal(s.p.root.querySelector('div.loupe-mic'), null, 'and removes the Feature elements');
});

test('mic: leaving the page while the microphone is being asked for does not leave it open', async () => {
  const s = await startSession('mic-page-late');
  s.press();
  assert.equal(s.api.state, 'asking');
  await s.close();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(s.win.tracks.filter((t) => t.kind === 'audio' && !t.stopped).length, 0);
  assert.equal(s.win.openAudioContexts, 0);
  assert.ok(DEFAULT_SCENE);
});
