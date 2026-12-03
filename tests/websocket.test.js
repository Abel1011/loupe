// WebSocket protocol: the relay speaks RFC 6455 with no library.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, rawSocket, clientFrame, expectedAccept } from './helpers.js';
import { forAll, int, pick, utf8String } from './rng.js';
import { MESSAGE_LIMIT } from '../lib/index.js';

let server;
before(async () => {
  server = await startTestServer();
});
after(() => server.close());

test('Feature: loupe-core, Property 2: WebSocket accept is the RFC function of the key', async () => {
  await forAll(2001, (rng) => Buffer.from(Array.from({ length: 16 }, () => int(rng, 0, 255))).toString('base64'), 100, async (key) => {
    const raw = await rawSocket(server, { key });
    try {
      assert.equal(raw.response.status, 101);
      assert.equal(raw.response.headers['sec-websocket-accept'], expectedAccept(key));
    } finally {
      raw.close();
    }
  });
});

// Splits bytes into 1..k fragments and writes them as one message.
function writeFragmented(raw, bytes, parts) {
  const cuts = [...new Set(parts)].filter((c) => c > 0 && c < bytes.length).sort((a, b) => a - b);
  const pieces = [];
  let prev = 0;
  for (const c of [...cuts, bytes.length]) {
    pieces.push(bytes.subarray(prev, c));
    prev = c;
  }
  pieces.forEach((p, i) => raw.write(clientFrame(i === 0 ? 0x1 : 0x0, p, { fin: i === pieces.length - 1 })));
}

// An `all` message whose JSON text is exactly `size` bytes (ASCII body).
function allMessageOfSize(size) {
  const prefix = '{"t":"all","channel":"c","body":"';
  return prefix + 'x'.repeat(size - prefix.length - 2) + '"}';
}

test('Feature: loupe-core, Property 3: Frame encode/decode round trip across length classes', async () => {
  const hostSock = await rawSocket(server);
  const phoneSock = await rawSocket(server);
  try {
    hostSock.sendText(JSON.stringify({ t: 'host', room: 'frames' }));
    assert.equal((await hostSock.nextText()).t, 'screen');
    phoneSock.sendText(JSON.stringify({ t: 'join', room: 'frames' }));
    assert.equal((await phoneSock.nextText()).t, 'welcome');
    assert.equal((await phoneSock.nextText()).t, 'screen');
    await hostSock.nextText(); // joined
    const sizes = [60, 124, 125, 126, 127, 65535, MESSAGE_LIMIT];
    await forAll(2002, (rng) => {
      const pickSize = rng() < 0.4 ? pick(rng, sizes) : null;
      const text = pickSize ? allMessageOfSize(pickSize) : JSON.stringify({ t: 'all', channel: 'c', body: utf8String(rng, int(rng, 0, 3000)) });
      const bytes = Buffer.from(text, 'utf8');
      const parts = Array.from({ length: int(rng, 0, 4) }, () => int(rng, 1, Math.max(1, bytes.length - 1)));
      return { text, parts };
    }, 100, async ({ text, parts }) => {
      writeFragmented(hostSock, Buffer.from(text, 'utf8'), parts);
      const frame = await phoneSock.nextFrame(5000);
      assert.equal(frame.opcode, 0x1);
      assert.equal(frame.masked, false, 'server frames are unmasked');
      assert.equal(frame.payload.toString('utf8'), text);
    });
  } finally {
    hostSock.close();
    phoneSock.close();
  }
});

test('Feature: loupe-core, Property 4: Ping payload echo', async () => {
  const raw = await rawSocket(server);
  try {
    await forAll(2003, (rng) => Buffer.from(Array.from({ length: int(rng, 0, 125) }, () => int(rng, 0, 255))), 100, async (payload) => {
      raw.write(clientFrame(0x9, payload));
      const pong = await raw.nextFrame();
      assert.equal(pong.opcode, 0xa);
      assert.deepEqual(pong.payload, payload);
    });
  } finally {
    raw.close();
  }
});

test('an upgrade without a valid Sec-WebSocket-Key gets 400', async () => {
  for (const key of [null, 'short', 'not base64 at all!!!!!==']) {
    const raw = await rawSocket(server, { key });
    assert.equal(raw.response.status, 400);
    raw.close();
  }
});

test('a client that resets the connection after a refused upgrade does not crash the server', async () => {
  for (let i = 0; i < 20; i++) {
    const raw = await rawSocket(server, { key: null });
    assert.equal(raw.response.status, 400);
    raw.socket.resetAndDestroy();
  }
  // The server still answers.
  const ok = await rawSocket(server);
  assert.equal(ok.response.status, 101);
  ok.close();
});

test('an unmasked client frame closes the connection with 1002', async () => {
  const raw = await rawSocket(server);
  raw.write(clientFrame(0x1, Buffer.from('{"t":"host","room":"x"}'), { mask: false }));
  const frame = await raw.nextFrame();
  assert.equal(frame.opcode, 0x8);
  assert.equal(frame.payload.readUInt16BE(0), 1002);
  raw.close();
});

test('a close frame is answered with a close frame', async () => {
  const raw = await rawSocket(server);
  const payload = Buffer.alloc(2);
  payload.writeUInt16BE(1000);
  raw.write(clientFrame(0x8, payload));
  const frame = await raw.nextFrame();
  assert.equal(frame.opcode, 0x8);
  assert.equal(frame.payload.readUInt16BE(0), 1000);
  assert.equal(await raw.nextFrame(), null, 'then the connection ends');
  raw.close();
});
