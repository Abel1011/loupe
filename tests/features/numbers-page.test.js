// The `numbers` Feature, through the screen and lens page handles, what a
// person does (pressing the `#` control) and what the panel shows. The real
// Feature module is loaded by the pages; nothing is replaced.
//
// To test a Feature of your own the same way: start the page with a fake
// window (tests/fake-dom.js) and your Test_App, press its controls with
// element.click(), and move time with node:test's mock timers for the one
// timer it needs, enabled only after the page has started.
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { startScreen, startLens, loadFeatureLogic } from '../../lib/index.js';
import numbersApp from '../apps/numbers-app.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';
import { keyboardOf } from './screen-keys.js';

const VIEW_W = 960;
const VIEW_H = 540;
const STEP_MS = 250; // the panel refreshes at least every 500 ms; one step is well inside that

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

function page() {
  const { win, doc } = createFakeWindow();
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

let roomCount = 0;
const nextRoom = () => `numbers-${process.pid}-${++roomCount}`;

async function startScreenPage() {
  const p = page();
  // A wide view leaves side margins for the screen buttons, so no warning is logged.
  p.root.clientWidth = 1600;
  p.root.clientHeight = 700;
  p.win.innerWidth = 1600;
  p.win.innerHeight = 700;
  const press = keyboardOf(p.win);
  const screen = await startScreen({ root: p.root, app: numbersApp, location: p.location, search: p.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  return { p, handle: screen, press, control: () => p.doc.body.findAll('loupe-screen-button')[0] };
}

async function startLensPage() {
  const p = page();
  const room = nextRoom();
  const screen = await host(server, room);
  // The lens sees no pictures: the panel needs none.
  const frameSource = { picture: p.doc.createElement('canvas'), grab: () => null };
  const lens = await startLens({ root: p.root, app: numbersApp, room, location: p.location, search: p.search, frameSource });
  assert.equal(lens.ok, true, lens.error);
  return {
    p, handle: lens, control: () => p.doc.body.findAll('loupe-tool')[0],
    async close() {
      lens.stop();
      await screen.client.close();
    },
  };
}

const panelOf = (p) => p.doc.body.querySelector('.loupe-numbers');
const rows = (p) => panelOf(p).children.map((row) => row.textContent);

/** Runs fn with the interval timer under the test's control. */
async function withTimers(fn) {
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    await fn();
  } finally {
    mock.timers.reset();
  }
}

test('formatMetric writes one row with the name, the value and the unit', async () => {
  const { formatMetric } = await loadFeatureLogic('numbers');
  assert.equal(formatMetric({ name: 'detectMs', value: 3.256, unit: 'ms' }).text, 'detect ms: 3.26 ms');
  assert.equal(formatMetric({ name: 'fps', value: 60, unit: 'frames/s' }).text, 'fps: 60 frames/s');
  assert.equal(formatMetric({ name: 'phones', value: 0, unit: '' }).text, 'phones: 0');
  assert.equal(formatMetric({ name: 'trackingSource', value: 'markers', unit: '' }).text, 'tracking source: markers');
  assert.equal(formatMetric({ name: 'x', value: NaN, unit: 'px' }).text, 'x: - px');
  assert.equal(formatMetric({ name: 'x', value: 'a'.repeat(100) }).value.length, 40);
});

test('screen: the panel starts closed, opens and closes with the # button', async () => {
  const { p, handle, control } = await startScreenPage();
  try {
    assert.equal(handle.results[0].ok, true);
    assert.equal(control().textContent, '#');
    assert.equal(panelOf(p), null, 'the panel starts closed');
    control().click();
    assert.ok(panelOf(p), 'one press opens it');
    control().click();
    assert.equal(panelOf(p), null, 'the next press closes it');
  } finally {
    handle.stop();
  }
});

test('screen: the D key opens and closes the panel, but not while typing in a field or with Ctrl held', async () => {
  const { p, handle, press } = await startScreenPage();
  try {
    press('d');
    assert.ok(panelOf(p), 'D opens the panel');
    press('D');
    assert.equal(panelOf(p), null, 'and closes it again, with Caps Lock too');
    press('d', { target: p.doc.createElement('input') });
    press('d', { target: p.doc.createElement('textarea') });
    press('d', { ctrlKey: true });
    assert.equal(panelOf(p), null, 'keys meant for something else leave the panel alone');
    press('d');
    assert.equal(handle.features.numbers.open, true, 'the Feature_Api follows the key');
    handle.stop();
    press('d');
    assert.equal(panelOf(p), null, 'after stop() the key does nothing');
  } finally {
    handle.stop();
  }
});

test('screen: the open panel lists the baseline screen numbers with their units', async () => {
  const { p, handle, control } = await startScreenPage();
  try {
    control().click();
    const entries = handle.metrics.entries();
    assert.ok(entries.length >= 4);
    assert.deepEqual(rows(p).length, entries.length);
    const text = rows(p).join('\n');
    for (const name of ['fps', 'phones', 'marker size', 'room messages']) assert.ok(text.includes(name), `${name} is listed`);
    for (const e of entries.filter((x) => x.unit)) assert.ok(text.includes(e.unit), `unit ${e.unit} is shown`);
  } finally {
    handle.stop();
  }
});

test('screen: the panel follows the numbers at least twice per second, and not after it closes', async () => {
  const { p, handle, control } = await startScreenPage();
  try {
    await withTimers(async () => {
      control().click();
      handle.metrics.set('probe', 1, 'u');
      mock.timers.tick(STEP_MS);
      assert.ok(rows(p).includes('probe: 1 u'), 'a new number appears within a quarter second');
      handle.metrics.set('probe', 2, 'u');
      mock.timers.tick(STEP_MS);
      assert.ok(rows(p).includes('probe: 2 u'), 'and the next change a quarter second later');
      const panel = panelOf(p);
      control().click();
      handle.metrics.set('probe', 3, 'u');
      mock.timers.tick(STEP_MS * 4);
      assert.equal(panelOf(p), null);
      assert.equal(panel.children.some((r) => r.textContent === 'probe: 3 u'), false, 'a closed panel is no longer updated');
    });
  } finally {
    handle.stop();
  }
});

test('screen: stop() removes the button and the panel', async () => {
  const { p, handle, control } = await startScreenPage();
  await withTimers(async () => {
    control().click();
    assert.ok(panelOf(p));
    handle.stop();
    assert.equal(panelOf(p), null);
    assert.equal(p.doc.body.findAll('loupe-screen-button').length, 0);
    mock.timers.tick(STEP_MS * 4); // no timer left to run
    assert.equal(panelOf(p), null);
  });
});

test('lens: the panel starts closed, opens and closes with the # tool', async () => {
  const s = await startLensPage();
  try {
    assert.equal(s.handle.results[0].ok, true);
    assert.equal(s.control().textContent, '#');
    assert.equal(panelOf(s.p), null, 'the panel starts closed');
    s.control().click();
    assert.ok(panelOf(s.p), 'one press opens it');
    assert.equal(s.control().getAttribute('aria-pressed'), 'true');
    s.control().click();
    assert.equal(panelOf(s.p), null, 'the next press closes it');
    assert.equal(s.control().getAttribute('aria-pressed'), 'false');
  } finally {
    await s.close();
  }
});

test('lens: the open panel lists the baseline lens numbers with their units', async () => {
  const s = await startLensPage();
  try {
    s.control().click();
    const entries = s.handle.metrics.entries();
    assert.deepEqual(rows(s.p).length, entries.length);
    const text = rows(s.p).join('\n');
    for (const name of ['fps', 'detect ms', 'markers', 'tracking source', 'link']) assert.ok(text.includes(name), `${name} is listed`);
    for (const e of entries.filter((x) => x.unit)) assert.ok(text.includes(e.unit), `unit ${e.unit} is shown`);
  } finally {
    await s.close();
  }
});

test('lens: the panel follows the numbers at least twice per second', async () => {
  const s = await startLensPage();
  try {
    await withTimers(async () => {
      s.control().click();
      s.handle.metrics.set('probe', 1, 'px');
      mock.timers.tick(STEP_MS);
      assert.ok(rows(s.p).includes('probe: 1 px'));
      s.handle.metrics.set('probe', 2, 'px');
      mock.timers.tick(STEP_MS);
      assert.ok(rows(s.p).includes('probe: 2 px'));
    });
  } finally {
    await s.close();
  }
});

test('lens: the panel takes no touches, and stop() removes the tool and the panel', async () => {
  const s = await startLensPage();
  await withTimers(async () => {
    s.control().click();
    assert.equal(panelOf(s.p).style.pointerEvents, 'none');
    await s.close();
    assert.equal(panelOf(s.p), null);
    assert.equal(s.p.doc.body.findAll('loupe-tool').length, 0);
    mock.timers.tick(STEP_MS * 4);
    assert.equal(panelOf(s.p), null);
  });
});
