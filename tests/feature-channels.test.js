// Feature channels through the real server: each Feature hears only its own
// channel "loupe:<name>", the App hears only its own channel, the library
// hears only "loupe:phone", and a Feature message over the size limit throws
// and sends nothing.
//
// A model for authors: start the real server with tests/helpers.js, use the
// library's room client on both sides, and inject wire messages on any
// channel with a raw client from the helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomClient, FEATURE_REGISTRY, featureChannel, MESSAGE_LIMIT, byteLength } from '../lib/index.js';
import { startTestServer, host, join, until } from './helpers.js';
import { forAll, int, pick, string, utf8String } from './rng.js';

const APP = 'demo';
const PHONE_CHANNEL = 'loupe:phone';
const FEATURES = Object.keys(FEATURE_REGISTRY);
// The receivers listen to some Features only; the others must be dropped too.
const LISTENED = FEATURES.slice(0, Math.max(2, Math.ceil(FEATURES.length / 2)));
// Channels a raw client may put on the wire: the App's, the library's, every
// Feature_Channel, and channels nobody on the page owns.
const OTHER_CHANNELS = ['other-app', 'loupe', 'loupe:', 'loupe:unknown', `loupe:${FEATURES[0].toUpperCase()}`, `${featureChannel(FEATURES[0])}:x`];
const RAW_CHANNELS = [APP, PHONE_CHANNEL, ...FEATURES.map(featureChannel), ...OTHER_CHANNELS];
const FAST = { backoffMin: 20, backoffMax: 160 };

function wsUrl(server) {
  return `ws://127.0.0.1:${server.port}/ws`;
}

// A room client whose App, library and listened Feature messages are recorded
// as { listener, value }, in arrival order. Its clock moves one second per
// send, so the rate cap never drops a message here (that is task 2.6's
// property, in tests/feature-rate.test.js).
function recordingClient(server, role, roomId, warnings) {
  let t = 0;
  const c = createRoomClient({
    url: wsUrl(server), role, roomId, appChannel: APP, ...FAST,
    now: () => (t += 1000),
    warn: (text) => warnings.push(text),
  });
  c.received = [];
  c.welcomed = false;
  c.on('welcome', () => (c.welcomed = true));
  c.on('message', (value) => c.received.push({ listener: 'app', value }));
  c.on('library', (value) => c.received.push({ listener: 'library', value }));
  for (const name of LISTENED) c.feature(name).on((value) => c.received.push({ listener: name, value }));
  c.start();
  return c;
}

// Which listener of a page should get a message on `channel` (null: none).
function listenerFor(channel) {
  if (channel === APP) return 'app';
  if (channel === PHONE_CHANNEL) return 'library';
  const name = FEATURES.find((n) => featureChannel(n) === channel);
  return name && LISTENED.includes(name) ? name : null;
}

const isEnd = (entry) => entry.value.body?.end !== undefined;

test('Property 4: each Feature, the App and the library hear only their own channel', async () => {
  // **Validates: Requirements 6.2, 6.3, 6.6**
  const server = await startTestServer({ graceMs: 5000, phoneGraceMs: 5000 });
  const warnings = [];
  // Room A: a raw screen sends `to` and `all` on any channel to a library phone.
  const rawScreen = await host(server, 'fc-a');
  const phoneA = recordingClient(server, 'phone', 'fc-a', warnings);
  // Room B: a library screen and phone talk through App and Feature handles,
  // and a raw phone sends `up` on any channel to the library screen.
  const screenB = recordingClient(server, 'host', 'fc-b', warnings);
  let phoneB = null;
  let rawPhone = null;
  try {
    await until(() => phoneA.welcomed, 5000, 'phone A joined');
    await until(() => screenB.screenNumber !== null, 5000, 'screen B hosts');
    phoneB = recordingClient(server, 'phone', 'fc-b', warnings);
    await until(() => phoneB.welcomed, 5000, 'phone B joined');
    rawPhone = await join(server, 'fc-b');

    const gen = (rng) => Array.from({ length: int(rng, 1, 25) }, (_, n) => {
      const src = pick(rng, ['rawScreen', 'rawPhone', 'screenB', 'phoneB']);
      const body = { src, n, v: string(rng, 0, 8) };
      if (src === 'rawScreen' || src === 'rawPhone') {
        return { src, channel: pick(rng, RAW_CHANNELS), kind: src === 'rawPhone' ? 'up' : pick(rng, ['to', 'all']), body };
      }
      // Library pages send through the App's client or a Feature handle.
      const feature = rng() < 0.7 ? pick(rng, FEATURES) : null;
      const channel = feature ? featureChannel(feature) : APP;
      return { src, feature, channel, kind: src === 'phoneB' ? 'up' : pick(rng, ['to', 'all']), body };
    });

    let round = 0;
    await forAll(0x4fea, gen, 100, async (sends) => {
      round++;
      for (const c of [phoneA, screenB, phoneB]) c.received.length = 0;
      for (const s of sends) {
        if (s.src === 'rawScreen') {
          rawScreen.client.send(s.kind === 'to'
            ? { t: 'to', phoneId: phoneA.phoneId, channel: s.channel, body: s.body }
            : { t: 'all', channel: s.channel, body: s.body });
        } else if (s.src === 'rawPhone') {
          rawPhone.client.send({ t: 'up', channel: s.channel, body: s.body });
        } else if (s.src === 'screenB') {
          const out = s.feature ? screenB.feature(s.feature) : screenB;
          assert.equal(s.kind === 'to' ? out.sendToPhone(phoneB.phoneId, s.body) : out.sendToAll(s.body), true);
        } else {
          const out = s.feature ? phoneB.feature(s.feature) : phoneB;
          assert.equal(out.sendToHost(s.body), true);
        }
      }
      // One end marker per sender on the App channel: each socket keeps its
      // order, so once a marker arrives every earlier message from that sender has.
      const end = { end: round };
      rawScreen.client.send({ t: 'all', channel: APP, body: { src: 'rawScreen', ...end } });
      rawPhone.client.send({ t: 'up', channel: APP, body: { src: 'rawPhone', ...end } });
      screenB.sendToAll({ src: 'screenB', ...end });
      phoneB.sendToHost({ src: 'phoneB', ...end });
      const ended = (c, src) => c.received.some((e) => e.value.body?.src === src && e.value.body.end === round);
      await until(() => ended(phoneA, 'rawScreen') && ended(screenB, 'rawPhone') && ended(screenB, 'phoneB') && ended(phoneB, 'screenB'), 5000, `round ${round} end markers`);

      // What each page should have heard, per sender, in send order.
      const fromOf = { rawPhone: rawPhone.phoneId, phoneB: phoneB.phoneId };
      const receiverOf = { rawScreen: phoneA, rawPhone: screenB, screenB: phoneB, phoneB: screenB };
      for (const src of Object.keys(receiverOf)) {
        const receiver = receiverOf[src];
        const expected = sends
          .filter((s) => s.src === src && listenerFor(s.channel) !== null)
          .map((s) => {
            const value = { body: s.body, from: fromOf[src] ?? null, retained: null, kind: s.kind };
            const listener = listenerFor(s.channel);
            return { listener, value: listener === 'library' ? { channel: PHONE_CHANNEL, ...value } : value };
          });
        const got = receiver.received.filter((e) => e.value.body?.src === src && !isEnd(e));
        assert.deepEqual(got, expected, `what ${src} sent`);
      }
    });
    assert.deepEqual(warnings, [], 'no rate-cap warning');
  } finally {
    phoneA.close();
    screenB.close();
    phoneB?.close();
    await rawScreen.client.close();
    await rawPhone?.client.close();
    await server.close();
  }
});

test('Property 4: a Feature message over the Message_Limit throws, naming the Feature and the size, and sends nothing', async () => {
  // **Validates: Requirements 6.6**
  const server = await startTestServer({ graceMs: 5000, phoneGraceMs: 5000 });
  const warnings = [];
  const screen = recordingClient(server, 'host', 'fc-size', warnings);
  let phone = null;
  try {
    await until(() => screen.screenNumber !== null, 5000, 'the screen hosts');
    phone = recordingClient(server, 'phone', 'fc-size', warnings);
    await until(() => phone.welcomed, 5000, 'the phone joined');

    // Bodies whose built message is a few bytes either side of the limit, or
    // far over it, with multi-byte and escaped characters.
    const gen = (rng) => {
      const feature = pick(rng, LISTENED);
      const method = pick(rng, ['sendToPhone', 'sendToAll', 'sendRetained', 'sendToHost']);
      const key = string(rng, 1, 6);
      const base = utf8String(rng, int(rng, 0, 40));
      const target = MESSAGE_LIMIT + (rng() < 0.8 ? int(rng, -3, 3) : int(rng, 4, MESSAGE_LIMIT));
      return { feature, method, key, base, target };
    };

    let round = 0;
    await forAll(0x5123, gen, 100, async ({ feature, method, key, base, target }) => {
      round++;
      const channel = featureChannel(feature);
      const shape = (body) => ({
        sendToPhone: { t: 'to', phoneId: phone.phoneId, channel, body },
        sendToAll: { t: 'all', channel, body },
        sendRetained: { t: 'all', channel, body, retain: key },
        sendToHost: { t: 'up', channel, body },
      })[method];
      const overhead = byteLength(JSON.stringify(shape(base)));
      const body = base + 'a'.repeat(Math.max(0, target - overhead));
      const size = byteLength(JSON.stringify(shape(body)));

      const sender = method === 'sendToHost' ? phone : screen;
      const receiver = method === 'sendToHost' ? screen : phone;
      const handle = sender.feature(feature);
      const send = (b) => (method === 'sendToPhone' ? handle.sendToPhone(phone.phoneId, b)
        : method === 'sendRetained' ? handle.sendRetained(key, b)
          : method === 'sendToHost' ? handle.sendToHost(b) : handle.sendToAll(b));
      receiver.received.length = 0;
      const queuedBefore = phone.queued;

      if (size > MESSAGE_LIMIT) {
        assert.throws(() => send(body), (error) => error.message.includes(`"${feature}"`) && error.message.includes(String(size)));
        assert.equal(phone.queued, queuedBefore, 'nothing queued');
      } else {
        assert.equal(send(body), true);
      }
      // A small end marker on the same channel: once it arrives, anything sent
      // before it on that socket has arrived too.
      send({ end: round });
      await until(() => receiver.received.some(isEnd), 5000, `round ${round} end marker`);
      const got = receiver.received.filter((e) => e.listener === feature && !isEnd(e)).map((e) => e.value.body);
      // An `up` near the limit may grow past it when the relay adds `from`; the
      // relay then refuses it, which is not this property's concern.
      const relayAddsFrom = method === 'sendToHost' && size > MESSAGE_LIMIT - 64;
      if (size > MESSAGE_LIMIT) assert.deepEqual(got, [], 'nothing was sent');
      else if (!relayAddsFrom) assert.deepEqual(got, [body]);
    });
    assert.deepEqual(warnings, [], 'no rate-cap warning');
  } finally {
    screen.close();
    phone?.close();
    await server.close();
  }
});

// ---------- examples: queueing, retained Feature messages, the rate cap ----------

const bodiesOf = (c) => c.received.map((e) => [e.listener, e.value.body]);

test('Feature messages to the screen wait in the App queue, in order, while the phone is reconnecting or the screen is gone', async () => {
  // Requirements 6.5, 22.4
  const server = await startTestServer({ graceMs: 5000, phoneGraceMs: 5000 });
  const warnings = [];
  const screen = recordingClient(server, 'host', 'fc-queue', warnings);
  let phone = null;
  try {
    await until(() => screen.screenNumber !== null, 5000, 'the screen hosts');
    phone = recordingClient(server, 'phone', 'fc-queue', warnings);
    await until(() => phone.welcomed, 5000, 'the phone joined');
    const draw = phone.feature('draw');
    const zoom = phone.feature('zoom');

    // The phone's link drops. App and Feature sends made while it is
    // reconnecting share one queue.
    let queuedOffline = null;
    const offline = phone.on('status', (s) => {
      if (s !== 'reconnecting' || queuedOffline !== null) return;
      phone.sendToHost({ n: 1 });
      draw.sendToHost({ n: 2 });
      zoom.sendToHost({ n: 3 });
      phone.sendToHost({ n: 4 });
      queuedOffline = phone.queued;
    });
    server.dropConnections((c) => c.role === 'phone');
    await until(() => queuedOffline !== null, 5000, 'the phone went offline');
    offline();
    assert.equal(queuedOffline, 4, 'App and Feature messages wait in the same queue');
    await until(() => screen.received.length === 4, 5000, 'the queued messages');

    // The screen's link drops: the room is in Host_Gone, and the phone's
    // sends wait until the screen is back.
    let queuedWhileGone = null;
    const gone = phone.on('host-left', () => {
      draw.sendToHost({ n: 5 });
      phone.sendToHost({ n: 6 });
      zoom.sendToHost({ n: 7 });
      queuedWhileGone = phone.queued;
    });
    server.dropConnections((c) => c.role === 'host');
    await until(() => queuedWhileGone !== null, 5000, 'host-left');
    gone();
    assert.equal(queuedWhileGone, 3, 'held while the screen is gone');
    await until(() => screen.received.length === 7, 5000, 'the messages after host-back');

    assert.deepEqual(bodiesOf(screen), [
      ['app', { n: 1 }], ['draw', { n: 2 }], ['zoom', { n: 3 }], ['app', { n: 4 }],
      ['draw', { n: 5 }], ['app', { n: 6 }], ['zoom', { n: 7 }],
    ], 'each on its own channel, in send order, none lost');
    assert.equal(phone.queued, 0);
    assert.deepEqual(warnings, []);
  } finally {
    screen.close();
    phone?.close();
    await server.close();
  }
});

test('retained Feature messages reach a late and a rejoining phone, and never collide with App keys', async () => {
  // Requirements 6.4, 6.7, 22.4
  const server = await startTestServer({ graceMs: 5000, phoneGraceMs: 5000 });
  const warnings = [];
  const screen = recordingClient(server, 'host', 'fc-retain', warnings);
  let phone = null;
  try {
    await until(() => screen.screenNumber !== null, 5000, 'the screen hosts');
    // The same key "k" on the App channel and on two Feature_Channels.
    assert.equal(screen.sendRetained('k', { a: 1 }), true);
    assert.equal(screen.feature('draw').sendRetained('k', { d: 1 }), true);
    assert.equal(screen.feature('zoom').sendRetained('k', { z: 1 }), true);
    // A newer App message under "k" replaces only the App's "k".
    assert.equal(screen.sendRetained('k', { a: 2 }), true);

    // A phone that joins late gets the latest message of each channel once.
    phone = recordingClient(server, 'phone', 'fc-retain', warnings);
    await until(() => phone.welcomed && phone.received.length === 3, 5000, 'the retained messages');
    const sorted = (c) => c.received.map((e) => [e.listener, e.value.body, e.value.retained]).sort((x, y) => x[0].localeCompare(y[0]));
    const expected = [['app', { a: 2 }, 'k'], ['draw', { d: 1 }, 'k'], ['zoom', { z: 1 }, 'k']];
    assert.deepEqual(sorted(phone), expected);

    // The phone's link drops; when it rejoins it gets them again.
    phone.received.length = 0;
    let rejoined = false;
    phone.on('welcome', ({ resumed }) => (rejoined = resumed));
    server.dropConnections((c) => c.role === 'phone');
    await until(() => rejoined && phone.received.length === 3, 5000, 'the retained messages after the rejoin');
    assert.deepEqual(sorted(phone), expected);
    assert.deepEqual(warnings, []);
  } finally {
    screen.close();
    phone?.close();
    await server.close();
  }
});

test('server.mjs contains no Feature_Name and no Feature code', async () => {
  // Requirement 6.7
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  for (const name of FEATURES) {
    // As a string, or inside a Feature_Channel. ("numbers" is also an English
    // word, so plain words in comments are not counted.)
    for (const quote of ["'", '"', '`']) assert.ok(!source.includes(`${quote}${name}${quote}`), `"${name}" in server.mjs`);
    assert.ok(!source.includes(featureChannel(name)), `${featureChannel(name)} in server.mjs`);
  }
  assert.ok(!/from\s+['"][^'"]*\/features\//.test(source), 'server.mjs imports no Feature module');
});

test('a Feature on one page sends at most 30 messages per second; parts, App messages and other Features are not counted', async () => {
  // Requirement 6.8 (the property is in tests/feature-rate.test.js)
  const server = await startTestServer({ graceMs: 5000, phoneGraceMs: 5000 });
  const warnings = [];
  let t = 0;
  const screen = createRoomClient({
    url: wsUrl(server), role: 'host', roomId: 'fc-rate', appChannel: APP, ...FAST,
    now: () => t,
    warn: (text) => warnings.push(text),
  });
  screen.start();
  let phone = null;
  try {
    await until(() => screen.screenNumber !== null, 5000, 'the screen hosts');
    phone = recordingClient(server, 'phone', 'fc-rate', []);
    await until(() => phone.welcomed, 5000, 'the phone joined');
    const draw = screen.feature('draw');
    const results = Array.from({ length: 35 }, (_, n) => draw.sendToAll({ n }));
    assert.deepEqual(results, [...Array(30).fill(true), ...Array(5).fill(false)]);
    assert.equal(draw.sendToAll({ part: 1 }, { parts: true }), true, 'a part is not capped');
    assert.equal(screen.feature('zoom').sendToAll({ z: 1 }), true, 'another Feature has its own cap');
    assert.equal(screen.sendToAll({ a: 1 }), true, 'App messages are not capped');
    t += 1000;
    assert.equal(draw.sendToAll({ n: 'later' }), true, 'one second later the Feature may send again');
    assert.equal(warnings.length, 1, 'one warning');
    assert.ok(warnings[0].includes('"draw"'));

    await until(() => phone.received.length === 34, 5000, 'the sent messages');
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(bodiesOf(phone), [
      ...Array.from({ length: 30 }, (_, n) => ['draw', { n }]),
      ['draw', { part: 1 }], ['zoom', { z: 1 }], ['app', { a: 1 }], ['draw', { n: 'later' }],
    ]);
  } finally {
    screen.close();
    phone?.close();
    await server.close();
  }
});
