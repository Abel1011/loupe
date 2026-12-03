// Room client against the real server: the screen and phones reconnect on
// their own and get the current state back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomClient } from '../lib/index.js';
import { startTestServer, connect, host, until } from './helpers.js';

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

// Waits for recorded events. The waits are long only as a safety net: each
// one ends as soon as the event it waits for has arrived.
const WAIT = 10_000;

test('screen and phone reconnect after a dropped link and get the retained state', async () => {
  const server = await startTestServer({ graceMs: 5000, phoneGraceMs: 5000 });
  const screen = client(server, 'host', 'rc1');
  let phone = null;
  try {
    // The phone joins once the room exists (joining a room that does not exist closes the phone).
    await until(() => screen.count('screen') === 1, WAIT, 'the screen hosts its room');
    phone = client(server, 'phone', 'rc1');
    await until(() => phone.count('welcome') === 1, WAIT, 'the phone joined');
    const number = screen.screenNumber;
    const phoneId = phone.phoneId;
    screen.sendRetained('state', { n: 1 });
    await until(() => phone.count('message') === 1, WAIT, 'phone got the state');

    // The screen's link drops: phones wait, the screen comes back with the same number.
    // Touches are checked the moment host-left arrives, before the screen can be back.
    let touchesWhileGone = null;
    phone.on('host-left', () => {
      touchesWhileGone = phone.touchesAllowed();
    });
    server.dropConnections((c) => c.role === 'host');
    await until(() => phone.count('host-left') === 1, WAIT, 'host-left');
    assert.equal(touchesWhileGone, false);
    await until(() => screen.count('screen') === 2, WAIT, 'screen re-hosted');
    assert.equal(screen.screenNumber, number);
    await until(() => phone.count('host-back') === 1, WAIT, 'host-back');
    assert.equal(phone.touchesAllowed(), true);
    // The relay sends the retained state right after the screen number; wait for it.
    await until(() => screen.count('message') === 1, WAIT, 'the screen gets its retained state back');
    const back = screen.log.filter((e) => e.name === 'message');
    assert.deepEqual(back[0].value, { body: { n: 1 }, from: null, retained: 'state', kind: 'all' });

    // The phone's link drops: it comes back with the same id; the screen hears nothing.
    server.dropConnections((c) => c.role === 'phone');
    await until(() => phone.count('welcome') === 2, WAIT, 'phone rejoined');
    assert.equal(phone.phoneId, phoneId);
    assert.equal(phone.resumed, true);
    await until(() => phone.count('message') === 2, WAIT, 'retained state again');
    assert.equal(phone.log.filter((e) => e.name === 'message').at(-1).value.retained, 'state');
    assert.equal(screen.count('left'), 0);
    assert.equal(screen.count('joined'), 1);
  } finally {
    screen.close();
    phone?.close();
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

test('a phone queues its messages while offline and sends them in order when back', async () => {
  const server = await startTestServer({ graceMs: 5000, phoneGraceMs: 5000 });
  const screen = client(server, 'host', 'rc5');
  let phone = null;
  try {
    await until(() => screen.count('screen') === 1, WAIT, 'the screen hosts its room');
    phone = client(server, 'phone', 'rc5');
    await until(() => phone.count('welcome') === 1, WAIT, 'the phone joined');

    // The phone's own link drops. The app sends while the phone is offline:
    // the sends happen inside the event, so they are certain to be offline.
    let queuedOffline = null;
    const offline = phone.on('status', (s) => {
      if (s !== 'reconnecting' || queuedOffline !== null) return;
      phone.sendToHost({ n: 1 });
      phone.sendToHost({ n: 2 });
      queuedOffline = phone.queued;
    });
    server.dropConnections((c) => c.role === 'phone');
    await until(() => queuedOffline !== null, WAIT, 'the phone went offline');
    offline();
    assert.equal(queuedOffline, 2, 'both messages wait in the queue');
    await until(() => screen.count('message') === 2, WAIT, 'the queued messages');

    // The screen's link drops: a message sent while it is gone waits until it is back.
    let queuedWhileGone = null;
    phone.on('host-left', () => {
      phone.sendToHost({ n: 3 });
      queuedWhileGone = phone.queued;
    });
    server.dropConnections((c) => c.role === 'host');
    await until(() => queuedWhileGone !== null, WAIT, 'host-left');
    assert.equal(queuedWhileGone, 1, 'held while the screen is gone');
    await until(() => screen.count('message') === 3, WAIT, 'the message after host-back');
    const bodies = screen.log.filter((e) => e.name === 'message').map((e) => e.value.body.n);
    assert.deepEqual(bodies, [1, 2, 3], 'in order, none lost');
    assert.equal(phone.queued, 0);
  } finally {
    screen.close();
    phone?.close();
    await server.close();
  }
});

test('a message queued while the phone is offline survives a resume while the screen is still gone', async () => {
  const server = await startTestServer({ graceMs: 5000, phoneGraceMs: 5000 });
  const screen = await host(server, 'rc6');
  const phone = client(server, 'phone', 'rc6', { backoffMin: 150, backoffMax: 150 });
  try {
    await until(() => phone.count('welcome') === 1, 2000, 'joined');
    // The screen goes away, then the phone's own link drops too.
    server.dropConnections((c) => c.role === 'host');
    await until(() => phone.count('host-left') === 1, 2000, 'host-left');
    server.dropConnections((c) => c.role === 'phone');
    await until(() => phone.state === 'reconnecting', 2000, 'reconnecting');
    phone.sendToHost({ n: 1 });
    // The phone resumes while the screen is still gone: the message must wait.
    await until(() => phone.count('welcome') === 2, 3000, 'resumed');
    assert.equal(phone.state, 'host-gone');
    assert.equal(phone.queued, 1, 'still queued');
    // The screen comes back and gets the message.
    const back = await host(server, 'rc6');
    const up = await back.client.next('up', 3000);
    assert.deepEqual(up.body, { n: 1 });
    assert.equal(phone.queued, 0);
    await back.client.close();
  } finally {
    phone.close();
    await screen.client.close();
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
