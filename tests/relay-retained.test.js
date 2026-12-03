// Retained removal through the real Server: a screen removes a retained
// message by channel and key, and no phone that joins or rejoins afterwards
// gets it. The relay knows nothing about Features; App channels and Feature
// channels ("loupe:<name>") are handled alike.
//
// Waiting is done on messages, never on fixed delays:
// - a raw host learns that the relay has handled everything it sent by sending
//   a second `join`, which the relay answers with an `already-in-room` error;
// - a phone knows its replay is complete when a plain `all` message that the
//   screen sends after the join arrives (the relay sends the replay first).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomClient } from '../lib/network/room-client.js';
import { startTestServer, host, join, until } from './helpers.js';
import { forAll, int, pick } from './rng.js';

const FAST = { backoffMin: 20, backoffMax: 160 };

function wsUrl(server) {
  return server.url.replace('http://localhost', 'ws://127.0.0.1') + '/ws';
}

/** Waits until the relay has handled every message the raw host sent before. */
async function hostBarrier(client, room) {
  client.send({ t: 'join', room });
  const error = await client.next('error');
  assert.equal(error.reason, 'already-in-room');
}

/**
 * Waits for the plain `all` message with `body` on `channel` and returns the
 * retained messages the phone got before it, as "channel\0key" -> body.
 */
async function retainedBefore(phone, channel, body) {
  const marker = await phone.waitFor((m) => m.t === 'all' && m.channel === channel && m.retain === undefined && m.body === body);
  const upTo = phone.messages.slice(0, phone.messages.indexOf(marker));
  const held = new Map();
  for (const m of upTo) {
    if (m.t !== 'all' || m.retain === undefined) continue;
    const key = `${m.channel}\u0000${m.retain}`;
    assert.ok(!held.has(key), `the replay holds one message per key, got ${key} twice`);
    held.set(key, m.body);
  }
  return held;
}

/** A screen-side room client that counts its `screen` events. */
function screenClient(server, roomId, options = {}) {
  const client = createRoomClient({ url: wsUrl(server), role: 'host', roomId, appChannel: 'demo', ...FAST, ...options });
  const seen = { screens: 0 };
  client.on('screen', () => {
    seen.screens += 1;
  });
  client.start();
  return { client, seen };
}

// ---------- Property 5 ----------

const CHANNELS = ['demo', 'loupe:sharp', 'loupe:draw'];
const KEYS = ['a', 'b', 'sc:0', 'sc:1'];

/** A sequence of retained sends, removals by the host and removals by a phone. */
function retainedOps(rng) {
  return Array.from({ length: int(rng, 1, 14) }, (_, i) => {
    const r = rng();
    const op = r < 0.5 ? 'send' : r < 0.85 ? 'remove' : 'phone-remove';
    return { op, channel: pick(rng, CHANNELS), key: pick(rng, KEYS), body: { n: i } };
  });
}

let server;
before(async () => {
  server = await startTestServer();
});
after(async () => {
  await server.close();
});

test('Property 5: the relay replays exactly the retained keys the Host has not removed', async () => {
  // **Validates: Requirements 6.9, 22.4**
  let round = 0;
  await forAll(5005, retainedOps, 100, async (ops) => {
    const room = `prop-${round++}`;
    const h = await host(server, room);
    const early = await join(server, room);
    let late = null;
    try {
      const model = new Map();
      for (const { op, channel, key, body } of ops) {
        if (op === 'send') {
          h.client.send({ t: 'all', channel, body, retain: key });
          model.set(`${channel}\u0000${key}`, body);
        } else if (op === 'remove') {
          h.client.send({ t: 'unretain', channel, retain: key });
          model.delete(`${channel}\u0000${key}`);
        } else {
          // Everything the host sent so far is handled first, so the order is fixed.
          await hostBarrier(h.client, room);
          early.client.send({ t: 'unretain', channel, retain: key });
          assert.equal((await early.client.next('error')).reason, 'not-in-room');
        }
      }
      await hostBarrier(h.client, room);
      late = await join(server, room);
      h.client.send({ t: 'all', channel: 'demo', body: 'end' });
      const held = await retainedBefore(late.client, 'demo', 'end');
      assert.deepEqual(held, model);
    } finally {
      await late?.client.close();
      await early.client.close();
      await h.client.close();
    }
  });
});

// ---------- examples ----------

test('a removed App key and a removed Feature key reach neither a joining nor a rejoining phone', async () => {
  const screen = screenClient(server, 'ex-remove');
  const sharp = screen.client.feature('sharp');
  let early = null;
  let late = null;
  let back = null;
  try {
    await until(() => screen.seen.screens === 1, 2000, 'the screen is connected');
    early = await join(server, 'ex-remove');
    screen.client.sendRetained('score', { n: 1 });
    screen.client.sendRetained('title', 'Quiz');
    sharp.sendRetained('sc:0', { i: 0 });
    sharp.sendRetained('sc:1', { i: 1 });
    assert.equal(screen.client.removeRetained('score'), true);
    assert.equal(sharp.removeRetained('sc:1'), true);
    screen.client.sendToAll('removed');
    await early.client.waitFor((m) => m.t === 'all' && m.body === 'removed');
    assert.ok(!early.client.messages.some((m) => m.t === 'unretain'), 'a removal is not forwarded to phones');

    const expected = new Map([
      ['demo\u0000title', 'Quiz'],
      ['loupe:sharp\u0000sc:0', { i: 0 }],
    ]);

    late = await join(server, 'ex-remove');
    screen.client.sendToAll('late');
    assert.deepEqual(await retainedBefore(late.client, 'demo', 'late'), expected);

    await early.client.close();
    back = await join(server, 'ex-remove', early.token);
    assert.equal(back.resumed, true, 'the same phone rejoins');
    screen.client.sendToAll('back');
    assert.deepEqual(await retainedBefore(back.client, 'demo', 'back'), expected);
  } finally {
    await back?.client.close();
    await late?.client.close();
    await early?.client.close();
    screen.client.close();
  }
});

test('a removal sent by a phone is refused and removes nothing', async () => {
  const h = await host(server, 'ex-phone');
  const phone = await join(server, 'ex-phone');
  let late = null;
  try {
    h.client.send({ t: 'all', channel: 'demo', body: 'kept', retain: 'state' });
    h.client.send({ t: 'all', channel: 'loupe:draw', body: 'kept too', retain: 'stroke' });
    await hostBarrier(h.client, 'ex-phone');
    phone.client.send({ t: 'unretain', channel: 'demo', retain: 'state' });
    phone.client.send({ t: 'unretain', channel: 'loupe:draw', retain: 'stroke' });
    for (let i = 0; i < 2; i++) {
      const error = await phone.client.next('error');
      assert.equal(error.reason, 'not-in-room');
      assert.equal(error.message, 'Host a room before removing retained messages');
    }
    late = await join(server, 'ex-phone');
    h.client.send({ t: 'all', channel: 'demo', body: 'end' });
    assert.deepEqual(
      await retainedBefore(late.client, 'demo', 'end'),
      new Map([
        ['demo\u0000state', 'kept'],
        ['loupe:draw\u0000stroke', 'kept too'],
      ]),
    );
  } finally {
    await late?.client.close();
    await phone.client.close();
    await h.client.close();
  }
});

test('a removal made while the screen is reconnecting takes effect once it is back', async () => {
  const screen = screenClient(server, 'ex-reconnect');
  const draw = screen.client.feature('draw');
  let early = null;
  let late = null;
  try {
    await until(() => screen.seen.screens === 1, 2000, 'the screen is connected');
    early = await join(server, 'ex-reconnect');
    screen.client.sendRetained('keep', 1);
    screen.client.sendRetained('gone', 1);
    draw.sendRetained('stroke', 1);
    await early.client.waitFor((m) => m.t === 'all' && m.channel === 'loupe:draw' && m.retain === 'stroke');

    // The changes are made the moment the link is lost, before any reconnect.
    const queued = [];
    const offStatus = screen.client.on('status', (status) => {
      if (status !== 'reconnecting' || queued.length) return;
      queued.push(
        screen.client.removeRetained('gone'),
        draw.removeRetained('stroke'),
        screen.client.sendRetained('later', 2),
        screen.client.removeRetained('later'), // replaces the queued send
        screen.client.sendRetained('keep', 2),
      );
    });
    server.dropConnections((c) => c.role === 'host' && c.room === 'ex-reconnect');
    await until(() => screen.seen.screens === 2, 2000, 'the screen is back');
    offStatus();
    assert.deepEqual(queued, [false, false, false, false, false], 'every change waited for the link');

    screen.client.sendToAll('back');
    await early.client.waitFor((m) => m.t === 'all' && m.body === 'back');
    assert.ok(!early.client.messages.some((m) => m.retain === 'later'), 'a send replaced by a removal never goes out');

    late = await join(server, 'ex-reconnect');
    screen.client.sendToAll('late');
    assert.deepEqual(await retainedBefore(late.client, 'demo', 'late'), new Map([['demo\u0000keep', 2]]));
  } finally {
    await late?.client.close();
    await early?.client.close();
    screen.client.close();
  }
});
