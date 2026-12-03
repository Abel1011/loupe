// Keep-alive: the server pings every connection (every 25 s by default) so
// tunnels keep idle links open, and drops links that stopped answering.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, rawSocket, clientFrame, host, join, until } from './helpers.js';
import { PING_MS } from '../server.mjs';

test('the server pings every 25 seconds by default', () => {
  assert.equal(PING_MS, 25_000);
});

test('a connection that answers pings stays open', async () => {
  const server = await startTestServer({ pingMs: 60 });
  const raw = await rawSocket(server);
  try {
    for (let i = 0; i < 4; i++) {
      const frame = await raw.nextFrame(1000);
      assert.equal(frame.opcode, 0x9, 'a ping');
      raw.write(clientFrame(0xa, frame.payload));
    }
    assert.equal(raw.socket.destroyed, false);
  } finally {
    raw.close();
    await server.close();
  }
});

test('a connection that stops answering is dropped, and its room starts the grace period', async () => {
  const server = await startTestServer({ pingMs: 60, graceMs: 5000 });
  // The phone answers pings by itself (Node's WebSocket does, like browsers).
  const raw = await rawSocket(server);
  raw.sendText(JSON.stringify({ t: 'host', room: 'alive' }));
  const phone = await join(server, 'alive');
  try {
    // The screen never answers the pings.
    await phone.client.next('host-left', 2000);
    assert.equal(await raw.nextFrame(1000).then(async (f) => {
      while (f) f = await raw.nextFrame(1000);
      return f;
    }), null, 'the silent connection was closed');
    // The phone, which answers pings, is still there.
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(phone.client.closed, false);
  } finally {
    raw.close();
    await phone.client.close();
    await server.close();
  }
  void host;
  void until;
});
