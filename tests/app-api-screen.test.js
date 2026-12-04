// The screen App api's phoneColor(phoneId), through the screen page with a
// fake window and phones joining over the real relay.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startScreen } from '../lib/index.js';
import minimalApp from './apps/minimal-app.js';
import { startTestServer, join, until } from './helpers.js';
import { createFakeWindow } from './fake-dom.js';

const PHONE = 'loupe:phone';

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// A fake page served by the test server, with an empty element to mount into.
function page(search = new URLSearchParams()) {
  const { win, doc } = createFakeWindow();
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search };
}

/** Starts the screen with an App that keeps its api and the phones it heard join. */
async function startWith(p) {
  const joined = [];
  let api = null;
  const app = {
    ...minimalApp,
    screen: {
      ...minimalApp.screen,
      setup: (a) => {
        api = a;
      },
      onJoin: (phoneId, a) => joined.push([phoneId, a.phoneColor(phoneId)]),
    },
  };
  const screen = await startScreen({ root: p.root, app, location: p.location, search: p.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  return { screen, api: () => api, joined };
}

test('the screen App api gives the Phone_Colour of each phone: the one it sent, from onJoin on, and null once the phone left', async () => {
  const p = page();
  const { screen, api, joined } = await startWith(p);
  try {
    assert.equal(api().phoneColor('nobody'), null, 'null for a phone the screen does not know');

    const a = await join(server, screen.roomId);
    const sentA = await a.client.waitFor((m) => m.t === 'to' && m.channel === PHONE);
    await until(() => joined.length === 1, 2000, 'onJoin of the first phone');
    assert.deepEqual(joined[0], [a.phoneId, sentA.body.color], 'onJoin already knows the colour the phone was sent');
    assert.equal(api().phoneColor(a.phoneId), sentA.body.color);

    const b = await join(server, screen.roomId);
    const sentB = await b.client.waitFor((m) => m.t === 'to' && m.channel === PHONE);
    await until(() => joined.length === 2, 2000, 'onJoin of the second phone');
    assert.equal(api().phoneColor(b.phoneId), sentB.body.color);
    assert.notEqual(api().phoneColor(b.phoneId), api().phoneColor(a.phoneId), 'two phones, two colours');

    await b.client.close();
    await until(() => api().phones().length === 1, 2000, 'the second phone leaves');
    assert.equal(api().phoneColor(b.phoneId), null, 'null once the phone left');
    assert.equal(api().phoneColor(a.phoneId), sentA.body.color, 'the other phone keeps its colour');
    await a.client.close();
  } finally {
    screen.stop();
  }
});

test('in a room with two screens each screen App api gives the Phone_Colour that screen sent the phone', async () => {
  const p1 = page();
  const first = await startWith(p1);
  const p2 = page(new URLSearchParams({ room: first.screen.roomId }));
  const second = await startWith(p2);
  try {
    const phone = await join(server, first.screen.roomId);
    await until(() => first.joined.length === 1 && second.joined.length === 1, 2000, 'both screens hear the phone join');
    const colorOne = first.api().phoneColor(phone.phoneId);
    const colorTwo = second.api().phoneColor(phone.phoneId);
    assert.equal(typeof colorOne, 'string');
    assert.equal(typeof colorTwo, 'string');
    const sent = [];
    await until(() => {
      sent.splice(0, sent.length, ...phone.client.messages.filter((m) => m.t === 'to' && m.channel === PHONE));
      return sent.length >= 2;
    }, 2000, 'a colour from each screen');
    const bodies = sent.map((m) => m.body.color).sort();
    assert.deepEqual(bodies, [colorOne, colorTwo].sort(), 'each screen\'s api names the colour it sent');
    await phone.client.close();
  } finally {
    first.screen.stop();
    second.screen.stop();
  }
});
