// The Feature rate cap: each Feature may send at most 30 messages in any
// one-second window from one page; over-rate sends are dropped with one
// warning, and sends marked `{ parts: true }` always go out.
//
// The room clients run against the real Server. Time comes from a manual
// clock passed as the `now` option, so the test never waits for real seconds.
// What "goes out" is what the other end of the room actually receives.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomClient, FEATURE_REGISTRY, featureChannel } from '../lib/index.js';
import { startTestServer, connect, host, join, until, createManualClock } from './helpers.js';
import { forAll, int, bool, pick } from './rng.js';

const LIMIT = 30;
const WINDOW_MS = 1000;
const APP = 'rate';

let server;
before(async () => {
  server = await startTestServer();
});
after(async () => {
  await server.close();
});

const featuresOn = (page) => Object.keys(FEATURE_REGISTRY).filter((name) => FEATURE_REGISTRY[name].pages.includes(page));

// A timed send stream on one page: bursts (gaps of 0-10 ms) that push past the
// cap, mixed with pauses that let the window empty, and some `{ parts: true }`
// sends, spread over one to three Features.
function sendStream(rng) {
  const page = bool(rng) ? 'screen' : 'lens';
  const pool = featuresOn(page);
  const count = int(rng, 1, 3);
  const features = [];
  while (features.length < count) {
    const name = pick(rng, pool);
    if (!features.includes(name)) features.push(name);
  }
  const partsShare = pick(rng, [0, 0.1, 0.4]);
  const sends = [];
  for (let i = 0, n = int(rng, 10, 140); i < n; i++) {
    const gap = bool(rng, 0.9) ? int(rng, 0, 10) : int(rng, 100, 1200);
    const op = page === 'lens' ? 'sendToHost' : pick(rng, ['sendToAll', 'sendToPhone', 'sendRetained']);
    sends.push({ gap, feature: pick(rng, features), parts: bool(rng, partsShare), op });
  }
  return { page, features, sends };
}

// Starts a room client for `page`, with a raw socket at the other end of the
// room that records what the client's sends deliver.
async function openRoom(page, roomId, clock, warnings) {
  const options = { appChannel: APP, now: () => clock.now, warn: (text) => warnings.push(text) };
  const url = `ws://127.0.0.1:${server.port}/ws`;
  if (page === 'screen') {
    const client = createRoomClient({ url, role: 'host', roomId, ...options });
    client.start();
    await until(() => client.screenNumber !== null, 5000, 'the screen hosts its room');
    const phone = await join(server, roomId);
    return { client, observer: phone.client, phoneId: phone.phoneId };
  }
  const screen = await host(server, roomId);
  const client = createRoomClient({ url, role: 'phone', roomId, ...options });
  client.start();
  await until(() => client.state === 'connected', 5000, 'the phone joins the room');
  return { client, observer: screen.client, phoneId: null };
}

// What the cap should let through: a send without parts goes out when fewer
// than LIMIT earlier sends of the same Feature went out in the last second.
function expected(stream) {
  const sentAt = new Map(stream.features.map((name) => [name, []]));
  let t = 0;
  return stream.sends.map((s) => {
    t += s.gap;
    if (s.parts) return true;
    const times = sentAt.get(s.feature);
    if (times.filter((at) => t - at < WINDOW_MS).length >= LIMIT) return false;
    times.push(t);
    return true;
  });
}

let roomCount = 0;

test('Feature: loupe-features, Property 6: The Feature rate cap drops only over-rate, non-part sends', async () => {
  // **Validates: Requirements 6.8**
  await forAll(0x6a7e, sendStream, 100, async (stream) => {
    const clock = createManualClock();
    const warnings = [];
    const roomId = `rate-${++roomCount}`;
    const { client, observer, phoneId } = await openRoom(stream.page, roomId, clock, warnings);
    try {
      const times = [];
      const returned = stream.sends.map((s, i) => {
        clock.advance(s.gap);
        times.push(clock.now);
        const handle = client.feature(s.feature);
        const body = { i };
        const options = s.parts ? { parts: true } : undefined;
        if (s.op === 'sendToPhone') return handle.sendToPhone(phoneId, body, options);
        if (s.op === 'sendRetained') return handle.sendRetained(`k${i}`, body, options);
        return handle[s.op](body, options);
      });

      // An App message after the stream: once it arrives, every Feature
      // message sent before it has arrived too (one socket keeps order).
      if (stream.page === 'screen') client.sendToAll({ end: true });
      else client.sendToHost({ end: true });
      await observer.waitFor((m) => m.channel === APP && m.body?.end === true, 5000, 'the end of the stream');

      const channels = new Map(stream.features.map((name) => [featureChannel(name), name]));
      const arrived = new Set(observer.messages.filter((m) => channels.has(m.channel)).map((m) => m.body.i));
      const delivered = stream.sends.map((_, i) => arrived.has(i));

      // Every `{ parts: true }` send goes out.
      stream.sends.forEach((s, i) => {
        if (s.parts) assert.equal(delivered[i], true, `parts send ${i} of "${s.feature}" was dropped`);
      });

      // At most LIMIT non-part sends of one Feature go out in any one-second window.
      for (const name of stream.features) {
        const out = stream.sends.map((s, i) => (s.feature === name && !s.parts && delivered[i] ? times[i] : null)).filter((t) => t !== null);
        for (const t of out) {
          const inWindow = out.filter((at) => at <= t && t - at < WINDOW_MS).length;
          assert.ok(inWindow <= LIMIT, `"${name}" sent ${inWindow} messages in the second ending at ${t} ms`);
        }
      }

      // Only over-rate sends are dropped, and the send says whether it went out.
      assert.deepEqual(delivered, expected(stream));
      assert.deepEqual(returned, delivered);

      // One warning per Feature that had sends dropped, naming that Feature.
      const dropping = stream.features.filter((name) => stream.sends.some((s, i) => s.feature === name && !delivered[i]));
      assert.equal(warnings.length, dropping.length);
      for (const name of dropping) assert.equal(warnings.filter((w) => w.includes(`"${name}"`)).length, 1);
    } finally {
      client.close();
      await observer.close();
    }
  });
});
