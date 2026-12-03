// Room client against the real server: the screen and phones reconnect on
// their own and get the current state back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomClient } from '../lib/index.js';
import { startTestServer, connect, until } from './helpers.js';

const FAST = { backoffMin: 20, backoffMax: 160 };

function wsUrl(server) {
  return `ws://127.0.0.1:${server.port}/ws`;
}

// A room client that records its events.
function client(server, role, roomId, options = {}) {
  const c = createRoomClient({ url: wsUrl(server), role, roomId, appChannel: 'demo', ...FAST, ...options });
  const log = [];
  for (const name of ['status', 'welcome', 'screen', 'joined', 'left', 'host-left', 'host-back', 'room-closed', 'error', 'stopped', 'message']) {
    c.on(name, (value) => log.push({ name, value }));
  }
  c.log = log;
  c.count = (name) => log.filter((e) => e.name === name).length;
  c.start();
  return c;
}

test('screen and phone reconnect after a dropped link and get the retained state', async () => {
  const server = await startTestServer({ graceMs: 3000, phoneGraceMs: 3000 });
  const screen = client(server, 'host', 'rc1');
  const phone = client(server, 'phone', 'rc1');
  try {
    await until(() => screen.count('screen') === 1 && phone.count('welcome') === 1, 2000, 'both connected');
    const number = screen.screenNumber;
    const phoneId = phone.phoneId;
    screen.sendRetained('state', { n: 1 });
    await until(() => phone.count('message') === 1, 2000, 'phone got the state');

    // The screen's link drops: phones wait, the screen comes back with the same number.
    server.dropConnections((c) => c.role === 'host');
    await until(() => phone.count('host-left') === 1, 2000, 'host-left');
    assert.equal(phone.touchesAllowed(), false);
    await until(() => screen.count('screen') === 2, 2000, 'screen re-hosted');
    assert.equal(screen.screenNumber, number);
    await until(() => phone.count('host-back') === 1, 2000, 'host-back');
    assert.equal(phone.touchesAllowed(), true);
    const back = screen.log.filter((e) => e.name === 'message');
    assert.deepEqual(back.at(-1).value, { body: { n: 1 }, from: null, retained: 'state', kind: 'all' }, 'the screen gets its retained state back');

    // The phone's link drops: it comes back with the same id; the screen hears nothing.
    server.dropConnections((c) => c.role === 'phone');
    await until(() => phone.count('welcome') === 2, 2000, 'phone rejoined');
    assert.equal(phone.phoneId, phoneId);
    assert.equal(phone.resumed, true);
    await until(() => phone.count('message') === 2, 2000, 'retained state again');
    assert.equal(phone.log.filter((e) => e.name === 'message').at(-1).value.retained, 'state');
    assert.equal(screen.count('left'), 0);
    assert.equal(screen.count('joined'), 1);
  } finally {
    screen.close();
    phone.close();
    await server.close();
  }
});

test('while the server is away the client keeps trying with growing waits, then resets', async () => {
  const waits = [];
  const timers = {
    setTimeout(fn, ms) {
      waits.push(ms);
      return setTimeout(fn, ms);
    },
    clearTimeout: (id) => clearTimeout(id),
  };
  let server = await startTestServer();
  const port = server.port;
  const screen = client(server, 'host', 'rc2', { timers });
  try {
    await until(() => screen.count('screen') === 1, 2000, 'connected');
    await server.close();
    await until(() => waits.filter((w) => w === FAST.backoffMax).length >= 2, 4000, 'waits reach the cap');
    const retry = waits.slice(1); // the first wait (0) is the initial connect
    for (let i = 1; i < retry.length; i++) {
      assert.ok(retry[i] === Math.min(FAST.backoffMax, retry[i - 1] * 2), `waits double: ${retry.join(', ')}`);
    }
    assert.ok(Math.max(...retry) <= FAST.backoffMax);
    server = await startTestServer({ port });
    await until(() => screen.count('screen') === 2, 3000, 'reconnected to the new server');
    waits.length = 0;
    server.dropConnections();
    await until(() => waits.length >= 1, 2000, 'a new wait');
    assert.equal(waits[0], FAST.backoffMin, 'the backoff was reset after the success');
    await until(() => screen.count('screen') === 3, 2000, 'reconnected again');
  } finally {
    screen.close();
    await server.close();
  }
});

test('a reconnecting screen that finds another screen in its room stops and names the room', async () => {
  const server = await startTestServer({ graceMs: 3000 });
  const screen = client(server, 'host', 'rc3', { backoffMin: 300, backoffMax: 300 });
  try {
    await until(() => screen.count('screen') === 1, 2000, 'connected');
    server.dropConnections((c) => c.role === 'host');
    const other = await connect(server);
    other.send({ t: 'host', room: 'rc3' });
    await other.next('screen');
    await until(() => screen.count('stopped') === 1, 3000, 'stopped');
    const error = screen.log.find((e) => e.name === 'error').value;
    assert.equal(error.reason, 'host-conflict');
    assert.match(error.message, /rc3/);
    assert.ok(screen.log.some((e) => e.name === 'status' && e.value === 'conflict'));
    await other.close();
  } finally {
    screen.close();
    await server.close();
  }
});

test('a phone stops when the room closes, and ignores other channels', async () => {
  const server = await startTestServer({ graceMs: 200 });
  const screen = await connect(server);
  screen.send({ t: 'host', room: 'rc4' });
  await screen.next('screen');
  const phone = client(server, 'phone', 'rc4');
  try {
    await until(() => phone.count('welcome') === 1, 2000, 'joined');
    screen.send({ t: 'all', channel: 'another-app', body: 'not for you' });
    screen.send({ t: 'all', channel: 'demo', body: 'for you' });
    await until(() => phone.count('message') === 1, 2000, 'the demo message');
    assert.equal(phone.log.find((e) => e.name === 'message').value.body, 'for you');
    await screen.close();
    await until(() => phone.count('room-closed') === 1, 3000, 'room-closed');
    await until(() => phone.count('stopped') === 1, 1000, 'stopped');
    assert.equal(phone.state, 'stopped');
  } finally {
    phone.close();
    await server.close();
  }
});
