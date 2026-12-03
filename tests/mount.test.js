// Mounting and stopping: a framework component can render the screen, the
// lens and the simulator into its own element and take them away again.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { startScreen, startLens, startSimulator, roomUrl, buildJoinUrl } from '../lib/index.js';
import counterApp from './apps/counter-app.js';
import { startTestServer, host, join, until } from './helpers.js';
import { createFakeWindow, createFakeDocument } from './fake-dom.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let server;

before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// A fake page served by the test server, with an empty element to mount into.
function page(options) {
  const { win, doc } = createFakeWindow(options);
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

// Apps named by path are read from the project folder instead of over HTTP.
const importFromProject = (url) => import(pathToFileURL(path.join(ROOT, new URL(url).pathname)).href);

function nothingLeft(p) {
  assert.deepEqual(p.root.children, [], 'every element is removed');
  assert.deepEqual(Object.keys(p.root.dataset), [], 'every data attribute is removed');
  assert.ok(!p.root.style.position && !p.root.style.overflow, 'the element style is restored');
  assert.equal(p.win.pendingFrames, 0, 'no animation frame is scheduled');
  assert.equal(p.win.listenerCount, 0, 'no window listener is left');
}

test('the screen mounts into an element, hosts a room, and stop() removes everything', async () => {
  const p = page();
  const screen = await startScreen({ root: p.root, app: counterApp, location: p.location, search: p.search });
  assert.equal(screen.ok, true);
  assert.ok(p.root.querySelector('canvas.loupe-screen-canvas'));
  assert.ok(p.root.querySelector('div.loupe-join'));
  assert.equal(p.root.dataset.room, screen.roomId);
  assert.equal(p.root.style.position, 'relative');
  await until(() => screen.client.state === 'connected', 2000, 'the screen hosts its room');
  p.win.runFrames(3);
  assert.equal(p.win.pendingFrames, 1, 'one frame at a time');
  const phone = await join(server, screen.roomId);
  screen.stop();
  nothingLeft(p);
  await phone.client.next('host-left', 2000);
  p.win.runFrames(2);
  assert.equal(p.win.pendingFrames, 0, 'the draw loop stays stopped');
  screen.stop(); // a second stop does nothing
  await phone.client.close();
});

test('the join link can point to a lens page of the app\'s own', async () => {
  const p = page();
  const screen = await startScreen({
    root: p.root, app: counterApp, location: p.location, search: p.search,
    publicUrl: 'https://game.example.com', lensPath: '/play/lens',
  });
  const url = new URL(screen.joinUrl);
  assert.equal(url.origin, 'https://game.example.com');
  assert.equal(url.pathname, '/play/lens');
  assert.equal(url.searchParams.get('room'), screen.roomId);
  assert.equal(url.searchParams.has('app'), false, 'an app passed as a module needs no app parameter');
  screen.stop();
  nothingLeft(p);
});

test('the relay can be another server than the one serving the page', async () => {
  const p = page();
  const elsewhere = { ...p.location, origin: 'http://127.0.0.1:1', host: '127.0.0.1:1', href: 'http://127.0.0.1:1/' };
  const screen = await startScreen({ root: p.root, app: counterApp, location: elsewhere, search: p.search, relay: server.url });
  await until(() => screen.client.state === 'connected', 2000, 'connected to the relay');
  screen.stop();
  nothingLeft(p);
  assert.equal(roomUrl({ protocol: 'https:', host: 'a.test' }, 'https://relay.example.com'), 'wss://relay.example.com/ws');
  assert.equal(roomUrl({ protocol: 'http:', host: 'a.test' }, 'ws://localhost:3000/ws'), 'ws://localhost:3000/ws');
  assert.equal(roomUrl({ protocol: 'https:', host: 'a.test:8443' }), 'wss://a.test:8443/ws');
});

test('the lens mounts into an element, joins the room, and stop() removes its canvas and touch listeners', async () => {
  const p = page();
  const screen = await host(server, 'mount-lens');
  const lens = await startLens({ root: p.root, app: counterApp, room: 'mount-lens', location: p.location, search: p.search, frameSource: { grab: () => null } });
  assert.equal(lens.ok, true);
  const joined = await screen.client.next('joined', 2000);
  const canvas = p.root.querySelector('canvas.loupe-lens-canvas');
  assert.ok(canvas.listenerCount >= 4, 'touch listeners on the canvas');
  p.win.runFrames(2);
  lens.stop();
  nothingLeft(p);
  assert.equal(canvas.listenerCount, 0, 'touch listeners are removed');
  assert.equal((await screen.client.next('left', 2000)).phoneId, joined.phoneId, 'the room link is closed');
  await screen.client.close();
});

test('the lens opens the camera itself when no frame source is given, and stop() closes it', async () => {
  const p = page();
  const screen = await host(server, 'mount-camera');
  const lens = await startLens({ root: p.root, app: counterApp, room: 'mount-camera', location: p.location, search: p.search });
  assert.equal(lens.ok, true);
  const video = p.root.querySelector('video');
  assert.ok(video && video.hidden, 'a hidden video holds the camera stream');
  assert.equal(p.win.tracks.length, 1);
  lens.stop();
  nothingLeft(p);
  assert.equal(p.win.tracks[0].stopped, true, 'the camera track is stopped');
  assert.equal(video.srcObject, null);
  await screen.client.close();
});

test('a lens that cannot start says why, and stop() removes the message', async () => {
  const denied = page({ camera: { ok: false, name: 'NotAllowedError' } });
  const lens = await startLens({ root: denied.root, app: counterApp, room: 'x', location: denied.location, search: denied.search });
  assert.equal(lens.ok, false);
  assert.match(lens.error, /permission/i);
  assert.ok(denied.root.querySelector('div.loupe-error'));
  lens.stop();
  nothingLeft(denied);

  const noRoom = page();
  const missing = await startLens({ root: noRoom.root, app: counterApp, location: noRoom.location, search: noRoom.search, frameSource: { grab: () => null } });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /room/);
  missing.stop();
  nothingLeft(noRoom);
});

test('an app that breaks the contract is reported, and stop() removes the report', async () => {
  const p = page();
  const screen = await startScreen({ root: p.root, app: { default: { id: '' } }, location: p.location, search: p.search });
  assert.equal(screen.ok, false);
  assert.match(screen.error, /Invalid app/);
  assert.ok(p.root.querySelector('div.loupe-error'));
  screen.stop();
  nothingLeft(p);
});

test('the simulator mounts the screen and a simulated phone, and stop() removes both and every listener', async () => {
  const screen = await host(server, 'mount-sim');
  const p = page();
  // The screen page inside the simulator's iframe, as far as the simulator looks at it.
  const inner = createFakeDocument();
  inner.body.dataset.room = 'mount-sim';
  p.win.iframeDocument = inner;
  const sim = await startSimulator({
    root: p.root, app: '/tests/apps/counter-app.js', location: p.location, search: p.search, importModule: importFromProject,
  });
  assert.equal(sim.ok, true);
  assert.equal(sim.lens.ok, true, sim.lens.error);
  assert.ok(p.root.querySelector('iframe'));
  assert.ok(p.root.querySelector('canvas.loupe-lens-canvas'), 'the real lens runs in the simulated phone');
  assert.ok(p.win.listenerCount > 0, 'pointer listeners on the window');
  await screen.client.next('joined', 2000);
  sim.stop();
  nothingLeft(p);
  await screen.client.next('left', 2000);
  await screen.client.close();
});

test('the join URL can leave out the app and use another lens path', () => {
  const { url } = buildJoinUrl({ ownOrigin: 'http://localhost:3000', roomId: 'r1', lensPath: '/lens/' });
  assert.equal(url, 'http://localhost:3000/lens/?room=r1');
});
