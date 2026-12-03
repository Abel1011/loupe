// The Feature guard: on both pages, context.guard(fn) returns fn wrapped in
// the page guard. A throwing call is logged with the Feature's name and the
// page keeps running; after stop() a wrapped call does nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startScreen, startLens } from '../lib/index.js';
import featuresApp from './apps/features-app.js';
import { createProbeFeature } from './features/probe-feature.js';
import { startTestServer, host } from './helpers.js';
import { createFakeWindow } from './fake-dom.js';

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// A fake page served by the test server, with an empty element to mount into.
function page() {
  const { win, doc } = createFakeWindow();
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

// Collects console.error calls during fn, so the test stays silent.
async function capturingErrors(fn) {
  const logged = [];
  const original = console.error;
  console.error = (...args) => logged.push(args);
  try {
    await fn(logged);
  } finally {
    console.error = original;
  }
  return logged;
}

// What both pages must do with context.guard.
async function checkGuard({ p, started, probe }) {
  // The probe stands in for every Feature; its first run is the App's first Feature.
  const { context } = probe.runs[0];
  const name = 'clock';
  assert.throws(() => context.guard('not a function'), (e) => e instanceof TypeError && e.message.includes(name));

  const seen = [];
  const add = context.guard((a, b) => {
    seen.push([a, b]);
    return a + b;
  });
  assert.equal(typeof add, 'function', 'guard returns a function');
  assert.deepEqual(seen, [], 'guard does not call fn itself');
  assert.equal(add(2, 3), 5, 'arguments and return value pass through');
  assert.deepEqual(seen, [[2, 3]]);

  const boom = context.guard(() => {
    throw new Error('guarded boom');
  });
  const logged = await capturingErrors(() => {
    assert.equal(boom(), undefined, 'a throwing call returns undefined');
  });
  assert.equal(logged.length, 1, 'the error is logged once');
  assert.ok(String(logged[0][0]).includes(name), `the log names the Feature: ${logged[0][0]}`);
  assert.equal(logged[0][1].message, 'guarded boom');

  p.win.runFrames(2);
  assert.equal(p.win.pendingFrames, 1, 'the page keeps drawing');
  assert.equal(add(1, 1), 2, 'other wrapped calls still run');

  started.stop();
  const after = await capturingErrors(() => {
    assert.equal(add(4, 4), undefined, 'a wrapped call after stop() does nothing');
    assert.equal(boom(), undefined);
  });
  assert.equal(seen.length, 2, 'fn is not called after stop()');
  assert.equal(after.length, 0, 'nothing is logged after stop()');
}

test('screen: context.guard wraps Feature code in the page guard', async () => {
  const p = page();
  const probe = createProbeFeature({ document: p.doc, window: p.win });
  const screen = await startScreen({
    root: p.root, app: featuresApp, location: p.location, search: p.search, importFeature: async () => probe,
  });
  assert.equal(screen.ok, true, screen.error);
  await checkGuard({ p, started: screen, probe });
});

test('lens: context.guard wraps Feature code in the page guard', async () => {
  const p = page();
  const screen = await host(server, 'feature-guard');
  const probe = createProbeFeature({ document: p.doc, window: p.win });
  const lens = await startLens({
    root: p.root, app: featuresApp, room: 'feature-guard', location: p.location, search: p.search,
    frameSource: { grab: () => null }, importFeature: async () => probe,
  });
  assert.equal(lens.ok, true, lens.error);
  await checkGuard({ p, started: lens, probe });
  await screen.client.close();
});
