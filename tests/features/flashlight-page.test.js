// The `flashlight` Feature on the Lens_Page, with the fake camera track of
// createFakeWindow: successive presses turn the Torch on and off, a camera
// without a Torch or a given frame source gives `unavailable` with a message,
// torchSupported is reached through loadFeatureLogic, and stopping the page
// leaves nothing behind.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startLens, loadFeatureLogic } from '../../lib/index.js';
import flashlightApp, { seen } from '../apps/flashlight-app.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

/** Starts the lens with the `flashlight` Feature; `frameSource` is given to skip the camera. */
async function startSession(room, { camera = { ok: true, torch: true }, frameSource = null } = {}) {
  const { win, doc } = createFakeWindow({ camera });
  win.innerWidth = 960;
  win.innerHeight = 540;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  const screen = await host(server, room);
  const lens = await startLens({
    root, app: flashlightApp, room, location, search: new URLSearchParams(),
    ...(frameSource ? { frameSource: frameSource(doc) } : {}),
  });
  assert.equal(lens.ok, true, lens.error);
  const api = lens.features.flashlight;
  const find = (selector) => root.querySelector(selector);
  return {
    win, root, screen, lens, api,
    button: () => find('button.loupe-permission-button'),
    message: () => find('div.loupe-permission-message'),
    track: () => win.tracks.find((t) => t.kind === 'video'),
    press() {
      this.button().click();
    },
    async close() {
      lens.stop();
      await screen.client.close();
    },
  };
}

test('flashlight: the first press turns the Torch on and the next press turns it off, again and again', async () => {
  const s = await startSession('flashlight-toggle');
  try {
    assert.equal(s.api.state, 'off');
    assert.equal(seen.api, s.api);
    assert.equal(s.track().torch, false);
    assert.deepEqual(s.track().constraints, [], 'nothing is asked on start');

    for (let round = 0; round < 2; round++) {
      s.press();
      await until(() => s.api.state === 'on', 2000, 'the Torch turns on');
      assert.equal(s.track().torch, true);
      assert.equal(s.button().disabled, false, 'the button can be pressed to turn it off');

      s.press();
      await until(() => s.api.state === 'off', 2000, 'the Torch turns off');
      assert.equal(s.track().torch, false);
    }
    assert.deepEqual(
      s.track().constraints,
      [true, false, true, false].map((torch) => ({ advanced: [{ torch }] })),
      'the Torch is switched through the camera track with applyConstraints',
    );
  } finally {
    await s.close();
  }
});

test('flashlight: a camera without a Torch gives unavailable with a message, and the page keeps running', async () => {
  const s = await startSession('flashlight-none', { camera: { ok: true } });
  try {
    s.press();
    await until(() => s.api.state === 'unavailable', 2000, 'the flashlight is unavailable');
    assert.match(s.message().textContent, /Flashlight is not available on this phone/);
    assert.equal(s.message().hidden, false);
    assert.equal(s.track().torch, false);
    assert.equal(s.lens.ok, true);
  } finally {
    await s.close();
  }
});

test('flashlight: frames from a given frame source give unavailable with a message', async () => {
  const s = await startSession('flashlight-source', {
    frameSource: (doc) => ({ picture: doc.createElement('canvas'), grab: () => null }),
  });
  try {
    s.press();
    await until(() => s.api.state === 'unavailable', 2000, 'the flashlight is unavailable');
    assert.match(s.message().textContent, /Flashlight is not available on this phone/);
    assert.equal(s.win.tracks.length, 0, 'no camera was opened');
  } finally {
    await s.close();
  }
});

test('torchSupported is true only for capabilities that list the Torch', async () => {
  const { torchSupported } = await loadFeatureLogic('flashlight');
  assert.equal(torchSupported({ torch: true }), true);
  assert.equal(torchSupported({ torch: true, zoom: { min: 1, max: 4 } }), true);
  for (const none of [{}, { torch: false }, { torch: 'yes' }, null, undefined, 'torch', 7]) {
    assert.equal(torchSupported(none), false, `no Torch for ${JSON.stringify(none)}`);
  }
});

test('flashlight: stopping the page turns the Torch off and removes the Feature elements', async () => {
  const s = await startSession('flashlight-stop');
  const track = s.track();
  s.press();
  await until(() => s.api.state === 'on', 2000, 'the Torch turns on');
  assert.equal(track.torch, true);
  await s.close();
  assert.equal(track.torch, false, 'the Torch is off');
  assert.equal(track.stopped, true, 'and the camera is released');
  assert.equal(s.root.querySelector('div.loupe-flashlight'), null);
  assert.equal(s.root.querySelector('button.loupe-permission-button'), null);
});
