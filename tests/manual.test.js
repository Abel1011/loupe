// tests/manual.html: the page that lists the Test_Apps to try by hand. Every link
// points at a Test_App that exists and is valid, the page mentions every Feature
// that has a Test_App, and the server serves it as a static file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { validateApp, FEATURE_REGISTRY } from '../lib/index.js';
import { startServer } from '../server.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(ROOT, 'tests', 'manual.html'), 'utf8');
const links = [...html.matchAll(/href="(\/screen\?app=([^"&]+))"/g)].map((m) => ({ href: m[1], app: m[2] }));

test('manual.html has one screen link per Test_App, each to an app file that exists', () => {
  assert.ok(links.length >= 17, `${links.length} links`);
  assert.equal(new Set(links.map((l) => l.app)).size, links.length, 'no app is listed twice');
  for (const { app } of links) {
    assert.match(app, /^\/tests\/apps\/[a-z0-9-]+-app\.js$/);
    assert.ok(existsSync(path.join(ROOT, app)), `${app} exists`);
  }
});

test('every linked app passes the app contract', async () => {
  for (const { app } of links) {
    const mod = await import(pathToFileURL(path.join(ROOT, app)).href);
    assert.doesNotThrow(() => validateApp(mod), app);
  }
});

test('the page mentions every Feature that has a Test_App', () => {
  const named = Object.keys(FEATURE_REGISTRY).filter((name) => existsSync(path.join(ROOT, 'tests', 'apps', `${name}-app.js`)));
  assert.ok(named.length >= 15);
  for (const name of named) assert.ok(html.includes(name), `manual.html mentions ${name}`);
  for (const name of named) assert.ok(links.some((l) => l.app === `/tests/apps/${name}-app.js`), `${name} has a link`);
});

test('the links pass the public parameter on, with the name startScreen reads', () => {
  assert.match(html, /get\('public'\)/);
  assert.match(html, /&public=/);
});

test('the server serves manual.html as a static file', async () => {
  const server = await startServer({ port: 0, quiet: true });
  try {
    const res = await fetch(`${server.url}/tests/manual.html`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(await res.text(), /Loupe manual checks/);
  } finally {
    await server.close();
  }
});
