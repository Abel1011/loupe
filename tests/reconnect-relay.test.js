// Reconnect on the relay with real (shortened) timers: screens and phones come
// back after a dropped link and get the current state again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, host, join } from './helpers.js';

const GRACE = 300;

test('a screen that comes back within the grace period keeps its number and gets the store first', async () => {
  const server = await startTestServer({ graceMs: GRACE, phoneGraceMs: GRACE });
  const h = await host(server, 'r');
  const p = await join(server, 'r');
  try {
    h.client.send({ t: 'all', channel: 'demo', body: { score: 3 }, retain: 'state' });
    await p.client.next('all');
    server.dropConnections((c) => c.role === 'host');
    await p.client.next('host-left');
    const back = await host(server, 'r');
    assert.equal(back.number, h.number);
    const first = await back.client.next();
    assert.deepEqual(first, { t: 'all', channel: 'demo', body: { score: 3 }, retain: 'state' });
    await p.client.next('host-back');
    await back.client.close();
  } finally {
    await p.client.close();
    await server.close();
  }
});

test('a phone that comes back within its grace period keeps its id; the screen hears nothing', async () => {
  const server = await startTestServer({ graceMs: GRACE, phoneGraceMs: GRACE });
  const h = await host(server, 'r');
  const p = await join(server, 'r');
  try {
    await h.client.next('joined');
    h.client.send({ t: 'all', channel: 'demo', body: 'now', retain: 'state' });
    await p.client.next('all');
    server.dropConnections((c) => c.role === 'phone');
    await new Promise((r) => setTimeout(r, 50));
    h.client.send({ t: 'to', phoneId: p.phoneId, channel: 'demo', body: 'while away' });
    await new Promise((r) => setTimeout(r, 50));
    const again = await join(server, 'r', p.token);
    assert.equal(again.resumed, true);
    assert.equal(again.phoneId, p.phoneId);
    const first = await again.client.next();
    assert.equal(first.retain, 'state', 'the store comes first');
    const extra = await again.client.settle(50);
    assert.ok(!extra.some((m) => m.t === 'to'), 'messages sent while away are dropped');
    const seen = await h.client.settle(50);
    assert.ok(!seen.some((m) => m.t === 'left' || m.t === 'joined'), 'the screen was not told');
    await again.client.close();
  } finally {
    await h.client.close();
    await server.close();
  }
});

test('a phone that comes back after its grace period gets a new id', async () => {
  const server = await startTestServer({ graceMs: GRACE, phoneGraceMs: GRACE });
  const h = await host(server, 'r');
  const p = await join(server, 'r');
  try {
    await h.client.next('joined');
    server.dropConnections((c) => c.role === 'phone');
    assert.equal((await h.client.next('left', 2000)).phoneId, p.phoneId, 'left when the grace period ends');
    const again = await join(server, 'r', p.token);
    assert.equal(again.resumed, false);
    assert.notEqual(again.phoneId, p.phoneId);
    assert.equal((await h.client.next('joined')).phoneId, again.phoneId);
    await again.client.close();
  } finally {
    await h.client.close();
    await server.close();
  }
});

test('phones hear host-left, then room-closed when the screen does not come back', async () => {
  const server = await startTestServer({ graceMs: GRACE, phoneGraceMs: GRACE });
  const h = await host(server, 'r');
  const p = await join(server, 'r');
  try {
    server.dropConnections((c) => c.role === 'host');
    await p.client.next('host-left');
    await p.client.next('room-closed', 2000);
    await h.client.close();
  } finally {
    await p.client.close();
    await server.close();
  }
});
