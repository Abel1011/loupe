// Room relay: how messages travel between the screen (host) and the phones.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, connect, host, join } from './helpers.js';
import { forAll, int, string, retainSequence } from './rng.js';
import { MESSAGE_LIMIT } from '../lib/index.js';

let server;
let roomCounter = 0;
const newRoom = () => `room-${++roomCounter}`;

before(async () => {
  server = await startTestServer();
});
after(() => server.close());

test('Feature: loupe-core, Property 9: Room message routing', async () => {
  await forAll(4101, (rng) => ({ phones: int(rng, 1, 4), target: int(rng, 0, 3), tag: string(rng, 3, 6) }), 100, async ({ phones, target, tag }) => {
    const room = newRoom();
    const other = newRoom();
    const h = await host(server, room);
    const h2 = await host(server, other);
    const ps = [];
    for (let i = 0; i < phones; i++) ps.push(await join(server, room));
    const outsider = await join(server, other);
    try {
      const to = ps[target % phones];
      h.client.send({ t: 'to', phoneId: to.phoneId, channel: 'demo', body: { only: tag } });
      h.client.send({ t: 'all', channel: 'demo', body: { every: tag } });
      for (const p of ps) p.client.send({ t: 'up', channel: 'demo', body: { from: p.phoneId } });
      h2.client.send({ t: 'all', channel: 'demo', body: 'end' });
      assert.deepEqual(await to.client.next('to'), { t: 'to', phoneId: to.phoneId, channel: 'demo', body: { only: tag } });
      for (const p of ps) {
        const all = await p.client.next('all');
        assert.deepEqual(all.body, { every: tag });
      }
      // The relay handles the host's messages in order, so a phone that got
      // the "all" message would already have any "to" message meant for it.
      for (const p of ps) if (p !== to) assert.ok(!p.client.messages.some((m) => m.t === 'to'), 'one-phone message reached only its phone');
      const ups = [];
      for (let i = 0; i < phones; i++) ups.push(await h.client.next('up'));
      assert.deepEqual(new Set(ups.map((u) => u.from)), new Set(ps.map((p) => p.phoneId)));
      for (const u of ups) assert.deepEqual(u.body, { from: u.from }, 'the relay forwards the body untouched and adds the sender');
      const end = await outsider.client.next('all');
      assert.equal(end.body, 'end');
      assert.ok(!outsider.client.messages.some((m) => m.t === 'to' || (m.t === 'all' && m.body !== 'end')), 'rooms are isolated');
      assert.ok(!h2.client.messages.some((m) => m.t === 'up'), 'other room host got nothing');
    } finally {
      await Promise.all([h.client.close(), h2.client.close(), outsider.client.close(), ...ps.map((p) => p.client.close())]);
    }
  });
});

test('Feature: loupe-core, Property 8: Retained store equals last-value-per-key', async () => {
  await forAll(4102, (rng) => retainSequence(rng), 100, async (seq) => {
    const room = newRoom();
    const h = await host(server, room);
    const model = new Map();
    for (const { key, value } of seq) {
      h.client.send({ t: 'all', channel: 'demo', body: value, retain: key });
      model.set(key, value);
    }
    // A probe phone tells us the relay has handled every send.
    const probe = await join(server, room);
    const retained = [];
    while (retained.length < model.size) retained.push(await probe.client.next('all'));
    const late = await join(server, room);
    h.client.send({ t: 'all', channel: 'demo', body: 'live' });
    const got = new Map();
    for (let i = 0; i < model.size; i++) {
      const m = await late.client.next();
      assert.equal(m.t, 'all');
      assert.ok(m.retain !== undefined, 'retained messages come before any other message');
      got.set(m.retain, m.body);
    }
    assert.deepEqual(got, model);
    assert.equal((await late.client.next('all')).body, 'live');
    // While the screen is gone, the store is kept.
    await h.client.close();
    await late.client.next('host-left');
    const during = await join(server, room);
    const kept = new Map();
    for (let i = 0; i < model.size; i++) {
      const m = await during.client.next('all');
      kept.set(m.retain, m.body);
    }
    assert.deepEqual(kept, model);
    await Promise.all([probe.client.close(), late.client.close(), during.client.close()]);
  });
});

test('a second screen cannot host a room that has a connected screen', async () => {
  const room = newRoom();
  const h = await host(server, room);
  const intruder = await connect(server);
  intruder.send({ t: 'host', room });
  const error = await intruder.next('error');
  assert.equal(error.reason, 'host-conflict');
  assert.match(error.message, new RegExp(room));
  await Promise.all([h.client.close(), intruder.close()]);
});

test('the screen hears phones join and leave; phones hear the screen leave', async () => {
  const room = newRoom();
  const local = await startTestServer({ phoneGraceMs: 50 });
  try {
    const h = await host(local, room);
    const p = await join(local, room);
    assert.equal((await h.client.next('joined')).phoneId, p.phoneId);
    await p.client.close();
    assert.equal((await h.client.next('left')).phoneId, p.phoneId);
    const q = await join(local, room);
    await h.client.next('joined');
    await h.client.close();
    await q.client.next('host-left');
    await q.client.close();
  } finally {
    await local.close();
  }
});

test('two screens get separate rooms and different screen numbers', async () => {
  const a = await host(server, newRoom());
  const b = await host(server, newRoom());
  assert.notEqual(a.number, b.number);
  await Promise.all([a.client.close(), b.client.close()]);
});

test('bad messages get an error naming the problem', async () => {
  const c = await connect(server);
  c.send({ t: 'all', channel: 'demo', body: 1 });
  assert.equal((await c.next('error')).reason, 'not-in-room');
  c.send('{not json');
  assert.equal((await c.next('error')).reason, 'invalid-json');
  c.send({ room: 'x' });
  const missing = await c.next('error');
  assert.equal(missing.reason, 'missing-type');
  c.send(JSON.stringify({ t: 'all', channel: 'demo', body: 'x'.repeat(MESSAGE_LIMIT) }));
  const big = await c.next('error');
  assert.equal(big.reason, 'too-large');
  assert.match(big.message, /64 KB/);
  await c.close();
});

test('a phone that joins a room that does not exist is told the room is closed', async () => {
  const c = await connect(server);
  c.send({ t: 'join', room: 'never-hosted' });
  await c.next('room-closed');
  await c.close();
});
