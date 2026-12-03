// Test apps: every app under tests/apps follows the app contract, and
// importing one starts no work (it touches no browser globals).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { validateApp } from '../lib/index.js';

const dir = new URL('./apps/', import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith('.js'));

test('there are test apps', () => {
  assert.ok(files.includes('minimal-app.js') && files.includes('counter-app.js'));
});

for (const file of files) {
  test(`${file} passes the app contract and has no side effects on import`, async () => {
    // Node has no window or document: a module that used them at import would throw here.
    assert.equal(typeof globalThis.window, 'undefined');
    const mod = await import(new URL(file, dir));
    const app = validateApp(mod);
    assert.ok(app.id);
  });
}

test('the counter app counts gestures per phone and keeps them retained', () => {
  return import(new URL('counter-app.js', dir)).then(({ default: app }) => {
    const sent = [];
    const api = { scene: { width: 1920, height: 1080 }, sendRetained: (key, body) => sent.push({ key, body: structuredClone(body) }) };
    app.screen.setup(api);
    app.screen.onJoin('p1', api);
    app.screen.onMessage({ type: 'tap' }, { from: 'p1', retained: null }, api);
    app.screen.onMessage({ type: 'pinch', scale: 1.5 }, { from: 'p2', retained: null }, api);
    const last = sent.at(-1);
    assert.equal(last.key, 'state');
    assert.equal(last.body.taps, 1);
    assert.equal(last.body.perPhone.p1.taps, 1);
    assert.equal(last.body.perPhone.p2.lastScale, 1.5);
  });
});
