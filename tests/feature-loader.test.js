// Property 3: the Feature_Loader imports exactly the page's Features, in
// order, and cleans up fully.
//
// Each run starts the Screen_Page or the Lens_Page with an App whose
// `features` list is generated from the seeded RNG. A spying `importFeature`
// records every name the page asks for and returns a probe Feature for it.
// The test then checks, through the page handle and the App's own setup:
// - only the listed Features that run on this page were imported, in the
//   normalized list order (required Features first), each once;
// - the imports and starts all happened before the App's setup;
// - `api.features` holds a key for each started Feature and nothing else;
// - after stop() every probe stopped, in reverse order, and nothing the
//   Features or the page added is left (elements, listeners, timers, frames,
//   room subscriptions).
// A last test imports lib/index.js and every Test_App in a fresh Node process
// and checks that no Feature_Module and no three.js file was loaded.
//
// **Validates: Requirements 2.1, 2.2, 2.4, 2.6, 2.8, 22.2**
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startScreen, startLens, FEATURE_REGISTRY, DEFAULT_SCENE } from '../lib/index.js';
import { createProbeFeature } from './features/probe-feature.js';
import { startTestServer, host } from './helpers.js';
import { createFakeWindow } from './fake-dom.js';
import { forAll, int, bool, shuffle } from './rng.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNS = 100;

// Feature_Names an App may list ("realistic-camera" belongs to the Simulator).
const LISTABLE = Object.keys(FEATURE_REGISTRY).filter((name) => !FEATURE_REGISTRY[name].simulatorOnly);

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

/** A generated `features` list: some Feature_Names, as plain names or { name, options }. */
function featuresList(rng) {
  const names = shuffle(rng, LISTABLE).slice(0, int(rng, 0, 6));
  return names.map((name) => (bool(rng) ? name : { name, options: { n: int(rng, 0, 9) } }));
}

/**
 * What the page should start, worked out from the registry alone: every
 * listed Feature with the Features it requires placed first, then only the
 * ones whose registry `pages` include `page`.
 */
function expectedStarts(list, page) {
  const out = [];
  const place = (name) => {
    if (out.includes(name)) return;
    for (const req of FEATURE_REGISTRY[name].requires) place(req);
    out.push(name);
  };
  for (const item of list) place(typeof item === 'string' ? item : item.name);
  return out.filter((name) => FEATURE_REGISTRY[name].pages.includes(page));
}

/** A fake page served by the test server, with an empty element to mount into. */
function fakePage() {
  const { win, doc } = createFakeWindow();
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

/**
 * An App listing `features`, and a log the test reads afterwards: the names
 * the page imported, the Features started and stopped, and what the App's
 * setup saw.
 */
function probedApp(features, p) {
  const log = { imported: [], started: [], stopped: [], setup: null };
  const importFeature = async (name) => {
    log.imported.push(name);
    const probe = createProbeFeature({ document: p.doc, window: p.win });
    // Wrap the probe so the log records start and stop order by name.
    return {
      probe,
      start(context, options) {
        const { api, stop } = probe.start(context, options);
        log.started.push(name);
        return {
          api,
          stop() {
            log.stopped.push(name);
            stop();
          },
        };
      },
    };
  };
  const setup = (api) => {
    log.setup = { imported: [...log.imported], started: [...log.started], features: Object.keys(api.features) };
  };
  const app = {
    id: 'loader',
    scene: { ...DEFAULT_SCENE },
    features,
    screen: { setup, draw() {} },
    lens: { setup, draw() {} },
  };
  return { app, log, importFeature };
}

/** Wraps importFeature so the test keeps every module (and its probe) it returned. */
function keeping(importFeature) {
  const modules = [];
  const wrapped = async (name) => {
    const mod = await importFeature(name);
    modules.push(mod);
    return mod;
  };
  return { wrapped, modules };
}

/** The checks shared by both pages, on one started page handle. */
function checkLoaded({ handle, log, list, page }) {
  const expected = expectedStarts(list, page);
  assert.deepEqual(log.imported, expected, 'imports exactly the page\'s Features, in list order');
  assert.deepEqual(log.started, expected, 'starts them in list order');
  assert.ok(log.setup, 'the App\'s setup ran');
  assert.deepEqual(log.setup.started, expected, 'every Feature started before the App\'s setup');
  assert.deepEqual(log.setup.features.sort(), [...expected].sort(), 'api.features in setup holds the started Features only');
  assert.deepEqual(Object.keys(handle.features).sort(), [...expected].sort(), 'handle.features holds the started Features only');
  assert.deepEqual(handle.results.map((r) => [r.name, r.ok]), expected.map((name) => [name, true]));
}

/** After stop(): reverse order, and nothing left behind. */
function checkStopped({ log, modules, p, baseline }) {
  assert.deepEqual(log.stopped, [...log.started].reverse(), 'Features stop in reverse start order');
  for (const { probe } of modules) {
    assert.deepEqual(probe.live, { elements: 0, listeners: 0, timers: 0, subscriptions: 0, hooks: 0 }, 'the Feature removed what it added');
    for (const run of probe.runs) assert.equal(run.element?.parentNode ?? null, null, 'the Feature\'s element is gone');
  }
  assert.equal(p.win.listenerCount, baseline.listeners, 'no window listener left');
  assert.equal(p.win.pendingFrames, 0, 'no animation frame left');
  assert.equal(p.root.children.length, 0, 'the mount is empty');
}

test('screen: the loader imports exactly the screen Features, in order, and cleans up fully', async () => {
  await forAll(31, featuresList, RUNS, async (list) => {
    const p = fakePage();
    const { app, log, importFeature } = probedApp(list, p);
    const { wrapped, modules } = keeping(importFeature);
    const baseline = { listeners: p.win.listenerCount };
    const screen = await startScreen({ root: p.root, app, location: p.location, search: p.search, importFeature: wrapped });
    assert.equal(screen.ok, true, screen.error);
    try {
      checkLoaded({ handle: screen, log, list, page: 'screen' });
    } finally {
      screen.stop();
    }
    checkStopped({ log, modules, p, baseline });
  });
});

test('lens: the loader imports exactly the lens Features, in order, and cleans up fully', async () => {
  const room = 'feature-loader';
  const screen = await host(server, room);
  try {
    await forAll(32, featuresList, RUNS, async (list) => {
      const p = fakePage();
      const { app, log, importFeature } = probedApp(list, p);
      const { wrapped, modules } = keeping(importFeature);
      const baseline = { listeners: p.win.listenerCount };
      const lens = await startLens({
        root: p.root, app, room, location: p.location, search: p.search,
        frameSource: { grab: () => null }, importFeature: wrapped,
      });
      assert.equal(lens.ok, true, lens.error);
      try {
        checkLoaded({ handle: lens, log, list, page: 'lens' });
      } finally {
        lens.stop();
      }
      checkStopped({ log, modules, p, baseline });
    });
  } finally {
    await screen.client.close();
  }
});

test('an App without features imports no Feature_Module on either page', async () => {
  const room = 'feature-loader-none';
  const screenHost = await host(server, room);
  for (const page of ['screen', 'lens']) {
    const p = fakePage();
    const { app, log, importFeature } = probedApp(undefined, p);
    const start = page === 'screen' ? startScreen : startLens;
    const handle = await start({
      root: p.root, app, room, location: p.location, search: p.search,
      frameSource: { grab: () => null }, importFeature,
    });
    assert.equal(handle.ok, true, handle.error);
    assert.deepEqual(log.imported, [], `${page}: nothing imported`);
    assert.deepEqual(log.setup.features, [], `${page}: api.features is empty`);
    handle.stop();
  }
  await screenHost.client.close();
});

// Runs in a fresh Node process: records every module URL the loader resolves
// while lib/index.js and the Test_Apps are imported, and prints them as JSON.
const IMPORT_PROBE = `
import { registerHooks } from 'node:module';
const urls = [];
registerHooks({
  resolve(specifier, context, next) {
    const result = next(specifier, context);
    urls.push(result.url);
    return result;
  },
});
for (const file of JSON.parse(process.env.LOUPE_IMPORTS)) await import(file);
process.stdout.write(JSON.stringify(urls));
`;

test('importing lib/index.js or a Test_App loads no Feature_Module and no three.js file', async () => {
  const appsDir = path.join(ROOT, 'tests', 'apps');
  const apps = readdirSync(appsDir).filter((n) => n.endsWith('.js')).map((n) => path.join(appsDir, n));
  const files = [path.join(ROOT, 'lib', 'index.js'), ...apps].map((f) => pathToFileURL(f).href);
  const stdout = await new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['--input-type=module', '-e', IMPORT_PROBE],
      { cwd: ROOT, env: { ...process.env, LOUPE_IMPORTS: JSON.stringify(files) } },
      (error, out, err) => (error ? reject(new Error(`${error.message}\n${err}`)) : resolve(out)),
    );
  });
  const loaded = JSON.parse(stdout).filter((u) => u.startsWith('file:')).map((u) => path.relative(ROOT, fileURLToPath(u)).split(path.sep).join('/'));
  for (const file of files) assert.ok(loaded.includes(path.relative(ROOT, fileURLToPath(file)).split(path.sep).join('/')), `the probe saw ${file}`);
  assert.ok(loaded.includes('lib/ui/feature-loader.js'), 'the probe follows imports below lib/index.js');
  const offending = loaded.filter((f) => f.startsWith('lib/features/') || f.startsWith('lib/vendor/three/'));
  assert.deepEqual(offending, [], 'no Feature_Module or three.js file was imported');
});
