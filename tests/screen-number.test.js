// Screen numbers: each live screen on a server gets its own marker block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, host, join, connect, createManualClock } from './helpers.js';
import { forAll, hostSchedule } from './rng.js';
import { BLOCK_COUNT, blockIndexForScreen, LIBRARY_CHANNEL } from '../lib/index.js';

const GRACE = 1000;

test('Feature: loupe-core, Property 26: Screen numbers are the lowest free integers, reserved and reused correctly', async () => {
  let iteration = 0;
  await forAll(2601, (rng) => hostSchedule(rng, 7, 14), 100, async (schedule) => {
    const clock = createManualClock();
    const server = await startTestServer({ graceMs: GRACE, timers: clock });
    // slot -> { room, state: 'live' | 'grace', number, host, phone }
    const slots = new Map();
    const open = [];
    let rooms = 0;
    const held = () => new Set([...slots.values()].map((s) => s.number));
    const lowestFree = () => {
      const used = held();
      let n = 0;
      while (used.has(n)) n++;
      return n;
    };
    try {
      for (const { op, slot } of schedule) {
        const s = slots.get(slot);
        if (op === 'host' && !s) {
          const room = `n${iteration}-${rooms++}`;
          const expected = lowestFree();
          const h = await host(server, room);
          const phone = await join(server, room);
          open.push(h.client, phone.client);
          assert.equal(h.number, expected, 'lowest number not held by a live screen');
          assert.equal(phone.number, h.number, 'phones get their screen number');
          const msg = phone.client.messages.find((m) => m.t === 'screen');
          assert.equal(msg.channel, LIBRARY_CHANNEL);
          slots.set(slot, { room, state: 'live', number: h.number, host: h.client, phone: phone.client });
        } else if (op === 'drop' && s?.state === 'live') {
          server.dropConnections((c) => c.role === 'host' && c.room === s.room);
          await s.phone.next('host-left');
          s.state = 'grace';
        } else if (op === 'rehost' && s?.state === 'grace') {
          const h = await host(server, s.room);
          open.push(h.client);
          assert.equal(h.number, s.number, 'a screen that comes back keeps its number');
          await s.phone.next('host-back');
          s.host = h.client;
          s.state = 'live';
        } else if (op === 'expire') {
          clock.advance(GRACE);
          for (const [k, v] of [...slots]) {
            if (v.state === 'grace') {
              await v.phone.next('room-closed');
              slots.delete(k);
            }
          }
        }
        const numbers = [...slots.values()].map((v) => v.number);
        assert.equal(new Set(numbers).size, numbers.length, 'live screens hold distinct numbers');
        if (numbers.length <= BLOCK_COUNT) {
          const blocks = numbers.map(blockIndexForScreen);
          assert.equal(new Set(blocks).size, blocks.length, 'live screens use distinct blocks');
        }
      }
    } finally {
      iteration++;
      await Promise.all(open.map((c) => c.close()));
      await server.close();
    }
  });
});

test('a screen number is reused only after its screen left and its grace period ended', async () => {
  const clock = createManualClock();
  const server = await startTestServer({ graceMs: GRACE, timers: clock });
  try {
    const a = await host(server, 'a');
    const watcher = await join(server, 'a');
    const b = await host(server, 'b');
    assert.deepEqual([a.number, b.number], [0, 1]);
    server.dropConnections((c) => c.role === 'host' && c.room === 'a');
    await watcher.client.next('host-left');
    const c = await host(server, 'c');
    assert.equal(c.number, 2, 'number 0 is still reserved during the grace period');
    clock.advance(GRACE);
    await watcher.client.next('room-closed');
    const d = await host(server, 'd');
    assert.equal(d.number, 0, 'number 0 is free again');
    const probe = await connect(server);
    await Promise.all([b.client.close(), c.client.close(), d.client.close(), watcher.client.close(), probe.close()]);
  } finally {
    await server.close();
  }
});
