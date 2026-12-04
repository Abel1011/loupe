// Several screens in one room, through the real relay: up to three screens
// host the same room, each with its own Screen_Number and Marker block; the
// phones hear about every screen, messages from a screen carry its number,
// and a phone's messages reach the screen it names. A room with one screen
// sends none of the new fields.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRoomClient, blockIndexForScreen, LIBRARY_CHANNEL } from '../lib/index.js';
import { MAX_SCREENS } from '../lib/core/protocol.js';
import { startTestServer, connect, host, join, until, createManualClock } from './helpers.js';

let server;
let roomCounter = 0;
const newRoom = () => `screens-${++roomCounter}`;

before(async () => {
  server = await startTestServer();
});
after(() => server.close());

/** Adds a screen to an existing room (or creates it). Resolves to { client, number }. */
async function addScreen(target, room, extra = {}) {
  const client = await connect(target);
  client.send({ t: 'host', room, add: true, ...extra });
  const screen = await client.next('screen');
  return { client, number: screen.number };
}

/** Waits until the relay has handled every message the raw client sent before. */
async function barrier(client, room) {
  client.send({ t: 'join', room });
  const error = await client.next('error');
  assert.equal(error.reason, 'already-in-room');
}

const closeAll = (...clients) => Promise.all(clients.map((c) => c.close()));

test('two and three screens host one room, each with its own Screen_Number and Marker block', async () => {
  const room = newRoom();
  const first = await host(server, room);
  const second = await addScreen(server, room);
  const third = await addScreen(server, room);
  try {
    const numbers = [first.number, second.number, third.number];
    assert.equal(new Set(numbers).size, 3, 'three different Screen_Numbers');
    assert.equal(new Set(numbers.map(blockIndexForScreen)).size, 3, 'three different Marker blocks');
    const phone = await join(server, room);
    assert.equal(phone.number, first.number, 'the screen message names the room\'s first screen');
    const screen = phone.client.messages.find((m) => m.t === 'screen');
    assert.deepEqual(screen, { t: 'screen', channel: LIBRARY_CHANNEL, number: first.number, screens: numbers });
    for (const s of [first, second, third]) assert.equal((await s.client.next('joined')).phoneId, phone.phoneId, 'every screen hears the phone join');
    await phone.client.close();
  } finally {
    await closeAll(first.client, second.client, third.client);
  }
});

test('a fourth screen is refused because the room is full', async () => {
  assert.equal(MAX_SCREENS, 3);
  const room = newRoom();
  const screens = [await host(server, room), await addScreen(server, room), await addScreen(server, room)];
  const fourth = await connect(server);
  try {
    fourth.send({ t: 'host', room, add: true });
    const error = await fourth.next('error');
    assert.equal(error.reason, 'room-full');
    assert.match(error.message, new RegExp(room));
  } finally {
    await closeAll(fourth, ...screens.map((s) => s.client));
  }
});

test('a room with one screen sends phones no screen list and no screen tags', async () => {
  const room = newRoom();
  const h = await host(server, room);
  const phone = await join(server, room);
  try {
    h.client.send({ t: 'all', channel: 'demo', body: 1, retain: 'state' });
    h.client.send({ t: 'to', phoneId: phone.phoneId, channel: 'demo', body: 2 });
    assert.deepEqual(await phone.client.next('all'), { t: 'all', channel: 'demo', body: 1, retain: 'state' });
    assert.deepEqual(await phone.client.next('to'), { t: 'to', phoneId: phone.phoneId, channel: 'demo', body: 2 });
    assert.deepEqual(phone.client.messages.find((m) => m.t === 'screen'), { t: 'screen', channel: LIBRARY_CHANNEL, number: h.number });
    const late = await join(server, room);
    assert.deepEqual(await late.client.next('all'), { t: 'all', channel: 'demo', body: 1, retain: 'state' });
    await late.client.close();
  } finally {
    await closeAll(h.client, phone.client);
  }
});

test('with several screens each message to the phones carries the screen that sent it, and each screen keeps its own retained messages', async () => {
  const room = newRoom();
  const first = await host(server, room);
  const second = await addScreen(server, room);
  const phone = await join(server, room);
  try {
    first.client.send({ t: 'all', channel: 'loupe:phone', body: { size: 30 }, retain: 'marker-frame' });
    second.client.send({ t: 'all', channel: 'loupe:phone', body: { size: 50 }, retain: 'marker-frame' });
    second.client.send({ t: 'to', phoneId: phone.phoneId, channel: 'loupe:phone', body: { color: '#f00' } });
    // The two screens send on their own sockets, so their messages may arrive in either order.
    const both = [await phone.client.next('all'), await phone.client.next('all')].sort((x, y) => x.screen - y.screen);
    assert.deepEqual(both, [
      { t: 'all', channel: 'loupe:phone', body: { size: 30 }, retain: 'marker-frame', screen: first.number },
      { t: 'all', channel: 'loupe:phone', body: { size: 50 }, retain: 'marker-frame', screen: second.number },
    ]);
    assert.deepEqual(await phone.client.next('to'), { t: 'to', phoneId: phone.phoneId, channel: 'loupe:phone', body: { color: '#f00' }, screen: second.number });

    // A phone that joins later gets both, each from its own screen; one screen's removal leaves the other's.
    second.client.send({ t: 'unretain', channel: 'loupe:phone', retain: 'marker-frame' });
    await barrier(second.client, room);
    const late = await join(server, room);
    first.client.send({ t: 'all', channel: 'demo', body: 'after' });
    const marker = await late.client.waitFor((m) => m.t === 'all' && m.body === 'after');
    const replay = late.client.messages.slice(0, late.client.messages.indexOf(marker)).filter((m) => m.t === 'all');
    assert.deepEqual(replay, [{ t: 'all', channel: 'loupe:phone', body: { size: 30 }, retain: 'marker-frame', screen: first.number }]);
    await late.client.close();
  } finally {
    await closeAll(first.client, second.client, phone.client);
  }
});

test('a phone\'s message reaches the screen it names, and the first screen when it names none or one the room does not hold', async () => {
  const room = newRoom();
  const first = await host(server, room);
  const second = await addScreen(server, room);
  const third = await addScreen(server, room);
  const phone = await join(server, room);
  try {
    phone.client.send({ t: 'up', channel: 'demo', body: 'to-third', screen: third.number });
    phone.client.send({ t: 'up', channel: 'demo', body: 'to-second', screen: second.number });
    phone.client.send({ t: 'up', channel: 'demo', body: 'untagged' });
    phone.client.send({ t: 'up', channel: 'demo', body: 'unknown', screen: 999 });
    assert.deepEqual(await third.client.next('up'), { t: 'up', channel: 'demo', body: 'to-third', from: phone.phoneId });
    assert.deepEqual(await second.client.next('up'), { t: 'up', channel: 'demo', body: 'to-second', from: phone.phoneId });
    assert.equal((await first.client.next('up')).body, 'untagged');
    assert.equal((await first.client.next('up')).body, 'unknown');
    await barrier(phone.client, room);
    for (const s of [second, third]) assert.equal(s.client.messages.filter((m) => m.t === 'up').length, 1, 'each screen got only its own message');
  } finally {
    await closeAll(first.client, second.client, third.client, phone.client);
  }
});

test('a screen that leaves keeps its number through its grace period, comes back to it, and frees it afterwards', async () => {
  const clock = createManualClock();
  const local = await startTestServer({ graceMs: 1000, timers: clock });
  const room = newRoom();
  try {
    const first = await host(local, room);
    const phone = await join(local, room);
    const second = await addScreen(local, room);
    const update = await phone.client.next('screen');
    assert.deepEqual(update.screens, [first.number, second.number], 'the phone hears the second screen join');
    assert.equal((await second.client.next('joined')).phoneId, phone.phoneId, 'the new screen hears the phones already in the room');

    // The second screen drops: the room still has a screen, so the phone keeps going.
    local.dropConnections((c) => c.number === second.number);
    await until(() => second.client.closed, 2000, 'the second screen dropped');
    phone.client.send({ t: 'up', channel: 'demo', body: 'while-gone', screen: second.number });
    await barrier(phone.client, room);
    const back = await addScreen(local, room, { number: second.number });
    assert.equal(back.number, second.number, 'the screen comes back to its own number');
    assert.equal((await back.client.next('up')).body, 'while-gone', 'and gets the message kept for it');

    // It drops again and its grace period ends: its number is free and the phone hears it.
    local.dropConnections((c) => c.number === second.number);
    await until(() => back.client.closed, 2000, 'the second screen dropped again');
    clock.advance(1000);
    assert.deepEqual((await phone.client.next('screen')).screens, [first.number]);
    const other = await host(local, newRoom());
    assert.equal(other.number, second.number, 'the freed number is the lowest free one again');

    // A screen that joins the room now gets a new number and a new place.
    const third = await addScreen(local, room);
    assert.deepEqual((await phone.client.next('screen')).screens, [first.number, third.number]);
    assert.equal(phone.client.messages.some((m) => m.t === 'host-left'), false, 'the phone never lost the room\'s screens');
    await closeAll(first.client, phone.client, other.client, third.client);
  } finally {
    await local.close();
  }
});

test('the phones lose the screen only when every screen of the room is gone, and get it back with the first one', async () => {
  const room = newRoom();
  const local = await startTestServer({ graceMs: 5000 });
  try {
    const first = await host(local, room);
    const second = await addScreen(local, room);
    const phone = await join(local, room);
    local.dropConnections((c) => c.role === 'host' && c.number === first.number);
    await until(() => first.client.closed, 2000, 'the first screen dropped');
    await barrier(second.client, room);
    assert.equal(phone.client.messages.some((m) => m.t === 'host-left'), false, 'one screen is still there');
    local.dropConnections((c) => c.role === 'host');
    await phone.client.next('host-left');
    const late = await join(local, room);
    assert.equal(late.client.messages.find((m) => m.t === 'welcome').hostGone, true, 'a phone joining now learns that every screen is gone');
    const firstBack = await host(local, room);
    assert.equal(firstBack.number, first.number, 'a plain host message brings back the room\'s first screen');
    await phone.client.next('host-back');
    await late.client.next('host-back');
    await closeAll(firstBack.client, phone.client, late.client);
  } finally {
    await local.close();
  }
});

test('room clients: a second screen joins with addScreen, comes back to its own number after a drop, and a full room stops a screen', async () => {
  const url = `ws://127.0.0.1:${server.port}/ws`;
  const room = newRoom();
  const make = (options) => {
    const c = createRoomClient({ url, role: 'host', roomId: room, appChannel: 'demo', backoffMin: 20, backoffMax: 80, ...options });
    c.log = [];
    for (const name of ['screen', 'status', 'error', 'stopped']) c.on(name, (value) => c.log.push({ name, value }));
    c.start();
    return c;
  };
  const first = make({});
  await until(() => first.screenNumber !== null, 2000, 'the first screen hosts');
  const second = make({ addScreen: true });
  const third = make({ addScreen: true });
  try {
    await until(() => second.screenNumber !== null && third.screenNumber !== null, 2000, 'the other screens join');
    assert.equal(new Set([first.screenNumber, second.screenNumber, third.screenNumber]).size, 3);
    const number = second.screenNumber;
    server.dropConnections((c) => c.number === number);
    await until(() => second.log.filter((e) => e.name === 'screen').length === 2, 4000, 'the second screen is back');
    assert.equal(second.screenNumber, number, 'it is back at its own number');
    assert.equal(second.state, 'connected');

    const fourth = make({ addScreen: true });
    await until(() => fourth.state === 'stopped', 2000, 'the fourth screen stops');
    assert.equal(fourth.log.find((e) => e.name === 'error').value.reason, 'room-full');
    assert.ok(fourth.log.some((e) => e.name === 'status' && e.value === 'room-full'));
  } finally {
    first.close();
    second.close();
    third.close();
  }
});
