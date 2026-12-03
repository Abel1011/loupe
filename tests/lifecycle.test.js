// Room lifecycle: what happens when the screen drops, comes back, or stays away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, host, join, createManualClock } from './helpers.js';
import { forAll, retainSequence, int, bool } from './rng.js';

const GRACE = 1000;

async function retainedSet(client, count) {
  const got = new Map();
  for (let i = 0; i < count; i++) {
    const m = await client.next('all');
    got.set(m.retain, m.body);
  }
  return got;
}

test('Feature: loupe-core, Property 27: Retained store survives grace and is rebuilt on rejoin', async () => {
  await forAll(2701, (rng) => ({ seq: retainSequence(rng), comeBack: bool(rng) }), 100, async ({ seq, comeBack }) => {
    const clock = createManualClock();
    const server = await startTestServer({ graceMs: GRACE, timers: clock });
    const open = [];
    try {
      const h = await host(server, 'r');
      open.push(h.client);
      // Phone a is in the room first, so it sees every send as it happens;
      // once it has all of them, the relay has handled them all.
      const a = await join(server, 'r');
      open.push(a.client);
      const model = new Map();
      for (const { key, value } of seq) {
        h.client.send({ t: 'all', channel: 'demo', body: value, retain: key });
        model.set(key, value);
      }
      for (let i = 0; i < seq.length; i++) await a.client.next('all');
      server.dropConnections((c) => c.role === 'host');
      await a.client.next('host-left');
      // During the grace period a joining phone still gets the whole store.
      const b = await join(server, 'r');
      open.push(b.client);
      assert.deepEqual(await retainedSet(b.client, model.size), model);
      if (comeBack) {
        const back = await host(server, 'r');
        open.push(back.client);
        // The screen gets the store right after its screen number.
        const got = new Map();
        for (let i = 0; i < model.size; i++) {
          const m = await back.client.next();
          assert.equal(m.t, 'all', 'retained messages come before anything else');
          got.set(m.retain, m.body);
        }
        assert.deepEqual(got, model);
      } else {
        clock.advance(GRACE);
        await a.client.next('room-closed');
        // A new screen with the same room id starts with an empty store.
        const fresh = await host(server, 'r');
        open.push(fresh.client);
        const c = await join(server, 'r');
        open.push(c.client);
        const extra = await c.client.settle(30);
        assert.ok(!extra.some((m) => m.t === 'all'), 'the store was emptied');
      }
    } finally {
      await Promise.all(open.map((c) => c.close()));
      await server.close();
    }
  });
});

test('Feature: loupe-core, Property 29: Room lifecycle on host drop, rejoin and expiry', async () => {
  await forAll(2901, (rng) => ({ phones: int(rng, 1, 3), cycles: Array.from({ length: int(rng, 1, 4) }, () => bool(rng, 0.7)) }), 100, async ({ phones, cycles }) => {
    const clock = createManualClock();
    const server = await startTestServer({ graceMs: GRACE, timers: clock });
    const open = [];
    try {
      let h = await host(server, 'life');
      open.push(h.client);
      const number = h.number;
      const ps = [];
      for (let i = 0; i < phones; i++) {
        const p = await join(server, 'life');
        ps.push(p);
        open.push(p.client);
      }
      let expected = { 'host-left': 0, 'host-back': 0, 'room-closed': 0 };
      let closed = false;
      for (const rehost of cycles) {
        if (closed) break;
        server.dropConnections((c) => c.role === 'host');
        expected['host-left']++;
        for (const p of ps) await p.client.next('host-left');
        if (rehost) {
          h = await host(server, 'life');
          open.push(h.client);
          assert.equal(h.number, number, 'same screen number');
          expected['host-back']++;
          for (const p of ps) await p.client.next('host-back');
        } else {
          clock.advance(GRACE);
          expected['room-closed']++;
          for (const p of ps) await p.client.next('room-closed');
          closed = true;
          const other = await host(server, 'other');
          open.push(other.client);
          assert.equal(other.number, number, 'the number was released');
        }
      }
      for (const p of ps) {
        await p.client.settle(20);
        for (const t of Object.keys(expected)) {
          assert.equal(p.client.messages.filter((m) => m.t === t).length, expected[t], `${t} count`);
        }
      }
    } finally {
      await Promise.all(open.map((c) => c.close()));
      await server.close();
    }
  });
});
