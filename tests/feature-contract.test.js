// App contract, `features` list: valid lists are normalized and their required
// Features are added first; faulty lists are reported in one error.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateApp, loadFeatureLogic, FEATURE_REGISTRY } from '../lib/index.js';
import { forAll, appObject, bool, int, pick, shuffle, string } from './rng.js';

// Feature names an app may list (the Simulator-only ones are turned on there).
const APP_FEATURES = Object.keys(FEATURE_REGISTRY).filter((name) => !FEATURE_REGISTRY[name].simulatorOnly);

/** One entry as an author would write it: a name, `{ name }` or `{ name, options }`. */
function featureEntry(rng, name) {
  const form = int(rng, 0, 2);
  if (form === 0) return name;
  if (form === 1) return { name };
  const options = {};
  for (let i = int(rng, 0, 3); i > 0; i--) options[string(rng, 1, 6)] = pick(rng, [int(rng, 0, 99), string(rng), bool(rng)]);
  return { name, options };
}

/** Every Feature `name` needs, itself included. */
function closure(name, out = new Set()) {
  if (out.has(name)) return out;
  out.add(name);
  for (const req of FEATURE_REGISTRY[name].requires) closure(req, out);
  return out;
}

test('Feature: loupe-features, Property 1: Contract normalises valid feature lists and expands requires', async () => {
  await forAll(1601, (rng) => {
    const app = appObject(rng);
    // Sometimes no list at all, otherwise a shuffled subset of distinct names.
    if (bool(rng, 0.9)) {
      const names = shuffle(rng, APP_FEATURES).slice(0, int(rng, 0, APP_FEATURES.length));
      app.features = names.map((name) => featureEntry(rng, name));
    }
    return app;
  }, 300, (app) => {
    const { features } = validateApp({ default: app });
    assert.ok(Array.isArray(features), 'features is an array');
    const listed = (app.features ?? []).map((item) => (typeof item === 'string' ? { name: item } : item));

    // Each entry is { name, options }, and no name appears twice.
    const names = features.map((f) => f.name);
    assert.equal(new Set(names).size, names.length, 'no duplicate name');
    for (const f of features) {
      assert.deepEqual(Object.keys(f).sort(), ['name', 'options']);
      assert.equal(typeof f.options, 'object');
      assert.ok(f.options !== null && !Array.isArray(f.options), 'options is a plain object');
    }

    // The list holds exactly the listed Features and everything they require.
    const expected = new Set();
    for (const { name } of listed) closure(name, expected);
    assert.deepEqual(new Set(names), expected);

    // Listed options are kept; Features added for `requires` get {}.
    for (const f of features) {
      const own = listed.find((item) => item.name === f.name);
      assert.deepEqual(f.options, own?.options ?? {}, `options of ${f.name}`);
    }

    // Every required Feature comes before the Feature that requires it.
    features.forEach((f, i) => {
      for (const req of FEATURE_REGISTRY[f.name].requires) {
        const at = names.indexOf(req);
        assert.ok(at !== -1 && at < i, `${req} comes before ${f.name}`);
      }
    });
  });
});

test('showcase brings layer3d first; picture-tracking adds nothing', () => {
  const app = { ...appObject(() => 0.5), features: ['showcase', 'picture-tracking'] };
  const { features } = validateApp({ default: app });
  assert.deepEqual(features, [
    { name: 'layer3d', options: {} },
    { name: 'showcase', options: {} },
    { name: 'picture-tracking', options: {} },
  ]);
});

// Faulty values for the generators below.
const NOT_ARRAYS = ['draw', 5, true, null, {}, { name: 'draw' }, () => {}];
const BAD_SHAPES = [5, null, true, [], {}, { name: 7 }, { options: {} }, () => {}];
const BAD_OPTIONS = [[], 'fast', 3, null, () => {}];

/** An id that starts with "loupe" in a random letter case, valid otherwise. */
function reservedId(rng) {
  const head = [...'loupe'].map((c) => (bool(rng) ? c.toUpperCase() : c)).join('');
  return head + pick(rng, ['', '-', '_', '.']) + string(rng, 0, 8);
}

/**
 * A faulty app: a `features` value that is not an array, or a list mixing
 * valid entries with faulty ones, and sometimes a reserved id. Returns the
 * app and what the error must name.
 */
function faultyApp(rng) {
  const app = appObject(rng);
  const expect = { reservedId: false, notArray: false, faults: [], valid: [] };
  if (bool(rng, 0.4)) {
    app.id = reservedId(rng);
    expect.reservedId = true;
  }
  if (bool(rng, 0.15)) {
    app.features = pick(rng, NOT_ARRAYS);
    expect.notArray = true;
    return { app, expect };
  }
  const pool = shuffle(rng, APP_FEATURES);
  const used = [];
  const list = [];
  for (let n = int(rng, 1, 8); n > 0; n--) {
    const kind = pick(rng, ['valid', 'valid', 'shape', 'options', 'unknown', 'realistic', 'twice']);
    const i = list.length;
    if (kind === 'valid' && pool.length) {
      const name = pool.pop();
      used.push(name);
      list.push(featureEntry(rng, name));
      expect.valid.push(i);
    } else if (kind === 'options' && pool.length) {
      // A known name that no other entry uses, with options that are not a plain object.
      list.push({ name: pool.pop(), options: pick(rng, BAD_OPTIONS) });
      expect.faults.push({ i });
    } else if (kind === 'unknown') {
      const name = `no-${string(rng, 1, 8)}`;
      list.push(bool(rng) ? name : { name });
      expect.faults.push({ i, text: `"${name}"` });
    } else if (kind === 'realistic') {
      list.push(bool(rng) ? 'realistic-camera' : { name: 'realistic-camera' });
      expect.faults.push({ i, text: 'turned on in the Simulator' });
    } else if (kind === 'twice' && used.length) {
      const name = pick(rng, used);
      list.push(featureEntry(rng, name));
      expect.faults.push({ i, text: `"${name}" is listed twice` });
    } else {
      list.push(pick(rng, BAD_SHAPES));
      expect.faults.push({ i });
    }
  }
  // Every generated app has at least one fault.
  if (!expect.reservedId && !expect.faults.length) {
    expect.faults.push({ i: list.length, text: 'turned on in the Simulator' });
    list.push('realistic-camera');
  }
  app.features = list;
  return { app, expect };
}

test('Feature: loupe-features, Property 2: Contract rejects every faulty feature list and reserved id in one error', async () => {
  await forAll(1602, faultyApp, 300, ({ app, expect }) => {
    let error;
    try {
      validateApp({ default: app });
    } catch (e) {
      error = e;
    }
    assert.ok(error instanceof Error, 'validateApp throws');
    const { message } = error;
    assert.ok(message.startsWith('Invalid app: '), message);
    // The id is named only when it is reserved, and the reason is given.
    assert.equal(message.includes('id:'), expect.reservedId, message);
    assert.equal(message.includes('reserved for the library'), expect.reservedId, message);
    if (expect.notArray) assert.ok(message.includes('features: expected an array'), message);
    // Every faulty entry is named, with its reason where it has a fixed one.
    for (const { i, text } of expect.faults) {
      assert.ok(message.includes(`features[${i}]`), `names features[${i}]: ${message}`);
      if (text) assert.ok(message.includes(text), `says ${text}: ${message}`);
    }
    // Valid entries are not named.
    for (const i of expect.valid) assert.ok(!message.includes(`features[${i}]`), `does not name features[${i}]: ${message}`);
  });
});

test('loadFeatureLogic rejects unknown Feature names', async () => {
  for (const name of ['nope', '', 'Draw', '../contract', 'draw/../../index', undefined, 7]) {
    await assert.rejects(loadFeatureLogic(name), /Unknown feature/, `rejects ${String(name)}`);
  }
});
