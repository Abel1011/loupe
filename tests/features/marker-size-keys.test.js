// The **+** and **−** keys of the `marker-size` Feature: a real Screen_Page in a
// fake window, with a keyboard (screen-keys.js) that presses keys the way a
// person at the screen would. The step itself is also checked on its own with
// explicit times, to show that the automatic rule goes on after a step by hand.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startScreen, loadFeatureLogic } from '../../lib/index.js';
import { stepMarkerScale } from '../../lib/features/marker-size/index.js';
import markerSizeApp from '../apps/marker-size-app.js';
import { startTestServer, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';
import { keyboardOf } from './screen-keys.js';

const { createMarkerScaleState, decideMarkerScale, SCALE_MAX, BLIND_MS, MIN_CHANGE_MS } = await loadFeatureLogic('marker-size');

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

async function startScreenPage() {
  const { win, doc } = createFakeWindow();
  win.innerWidth = 1600;
  win.innerHeight = 700;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  root.clientWidth = 1600;
  root.clientHeight = 700;
  doc.body.appendChild(root);
  const press = keyboardOf(win);
  const screen = await startScreen({ root, app: markerSizeApp, location, search: new URLSearchParams() });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  return { win, doc, screen, press, feature: screen.features['marker-size'] };
}

const close = (a, b) => Math.abs(a - b) < 1e-9;

test('the + and − keys step the Marker_Scale by 1.2 and 1.12, within 1 and 2.6, and the screen draws it', async () => {
  const { doc, screen, press, feature } = await startScreenPage();
  try {
    assert.equal(feature.scale, 1);
    press('+');
    assert.ok(close(feature.scale, 1.2), `+ grows the scale to 1.2, got ${feature.scale}`);
    assert.ok(close(screen.frame.scale, 1.2), 'and the screen shows the new size');
    press('=');
    assert.ok(close(feature.scale, 1.44), '= grows it too, for keyboards where + needs Shift');
    press('-');
    assert.ok(close(feature.scale, 1.44 / 1.12), '- shrinks it by 1.12');
    press('−');
    assert.ok(close(feature.scale, 1.44 / 1.12 / 1.12), 'and so does the minus sign');

    for (let i = 0; i < 12; i++) press('+');
    assert.equal(feature.scale, SCALE_MAX, 'it stops at 2.6');
    for (let i = 0; i < 20; i++) press('-');
    assert.equal(feature.scale, 1, 'and at 1');
    assert.equal(screen.frame.scale, 1);

    press('+', { target: doc.createElement('input') });
    press('+', { ctrlKey: true });
    press('x');
    assert.equal(feature.scale, 1, 'typing in a field, Ctrl and other keys leave it alone');
  } finally {
    screen.stop();
  }
});

test('after stop() the keys do nothing and the keyboard listener is gone', async () => {
  const { win, screen, press, feature } = await startScreenPage();
  screen.stop();
  press('+');
  assert.equal(feature.scale, 1);
  assert.equal(win.listenerCount, 0);
});

test('a step by hand counts as a change, and the automatic rule goes on from it', () => {
  const start = createMarkerScaleState();
  const down = stepMarkerScale(start, false, 0);
  assert.equal(down.changed, false, 'nothing below 1');
  assert.equal(down.state, start);

  const up = stepMarkerScale(start, true, 10000);
  assert.equal(up.changed, true);
  assert.ok(close(up.scale, 1.2));
  assert.equal(up.state.lastChange, 10000);
  assert.equal(start.scale, 1, 'the given state is not changed');

  // A phone that cannot find the Markers: the rule waits as after any change,
  // counts the blind time from the step, and then grows the Markers again.
  const blind = (state, now) => decideMarkerScale(state, { type: 'report', phoneId: 'p1', tracking: false, medianPx: 0, sinceMarkersMs: 60000, now });
  let next = blind(up.state, 10000 + MIN_CHANGE_MS - 1);
  assert.equal(next.changed, false, 'too soon after the step');
  next = blind(next.state, 10000 + BLIND_MS - 1);
  assert.equal(next.changed, false, 'blind for less than 2.5 s since the step');
  next = blind(next.state, 10000 + BLIND_MS);
  assert.equal(next.changed, true, 'then the rule grows the Markers again');
  assert.ok(close(next.scale, 1.44));
});
