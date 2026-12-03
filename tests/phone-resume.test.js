// Phone resume: a phone that drops for a moment comes back with the same id,
// so apps keep their per-phone state.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, host, join, createManualClock, until } from './helpers.js';
import { forAll, int, pick } from './rng.js';

const PHONE_GRACE = 1000;

test('Feature: loupe-core, Property 30: Phone resume keeps the id within the Phone_Grace_Period', async () => {
  await forAll(3001, (rng) => Array.from({ length: int(rng, 3, 12) }, () => ({
    op: pick(rng, ['join', 'join', 'drop', 'resume', 'resume', 'unknown', 'foreign', 'expire']),
    slot: int(rng, 0, 3),
  })), 100, async (schedule) => {
    const clock = createManualClock();
    const server = await startTestServer({ phoneGraceMs: PHONE_GRACE, timers: clock });
    const open = [];
    try {
      const h = await host(server, 'room');
      const otherHost = await host(server, 'elsewhere');
      const foreign = await join(server, 'elsewhere');
      const probe = await join(server, 'room');
      open.push(h.client, otherHost.client, foreign.client, probe.client);
      await h.client.next('joined');
      // slot -> { phoneId, token, client | null }
      const phones = new Map();
      const tokens = new Set([foreign.token, probe.token]);
      let expectHost = [];
      let probes = 0;
      // Every host announcement since the last check must match, in order.
      const checkHost = async () => {
        probe.client.send({ t: 'up', channel: 'probe', body: ++probes });
        const seen = [];
        for (;;) {
          const m = await h.client.next();
          if (m.t === 'up' && m.channel === 'probe' && m.body === probes) break;
          seen.push({ t: m.t, phoneId: m.phoneId });
        }
        assert.deepEqual(seen, expectHost);
        expectHost = [];
      };
      const newJoin = async (slot, token) => {
        const p = await join(server, 'room', token);
        open.push(p.client);
        assert.equal(p.resumed, false);
        const ids = new Set([...phones.values()].map((v) => v.phoneId));
        assert.ok(!ids.has(p.phoneId), 'a new id differs from every reserved or connected id');
        assert.ok(!tokens.has(p.token), 'tokens are distinct');
        tokens.add(p.token);
        phones.set(slot, { phoneId: p.phoneId, token: p.token, client: p.client });
        expectHost.push({ t: 'joined', phoneId: p.phoneId });
      };
      // Reserved phone ids in the order they dropped (their timers fire in that order).
      let reserved = [];
      for (const { op, slot } of schedule) {
        const s = phones.get(slot);
        if (op === 'join' && !s) {
          await newJoin(slot);
        } else if (op === 'drop' && s?.client) {
          const before = clock.pending;
          server.dropConnections((c) => c.phoneId === s.phoneId && c.room === 'room');
          await until(() => clock.pending === before + 1, 2000, 'the relay to notice the drop');
          s.client = null;
          reserved.push(s.phoneId);
        } else if (op === 'resume' && s && !s.client) {
          const p = await join(server, 'room', s.token);
          open.push(p.client);
          assert.equal(p.resumed, true);
          assert.equal(p.phoneId, s.phoneId, 'same phone id');
          s.client = p.client;
          reserved = reserved.filter((id) => id !== s.phoneId);
        } else if ((op === 'unknown' || op === 'foreign') && s && !s.client) {
          // The old id stays reserved until its grace period ends.
          phones.delete(slot);
          await newJoin(slot, op === 'unknown' ? 'not-a-token' : foreign.token);
        } else if (op === 'expire') {
          clock.advance(PHONE_GRACE);
          for (const id of reserved) expectHost.push({ t: 'left', phoneId: id });
          reserved = [];
          for (const [k, v] of [...phones]) if (!v.client) phones.delete(k);
        }
        await checkHost();
      }
    } finally {
      await Promise.all(open.map((c) => c.close()));
      await server.close();
    }
  });
});
