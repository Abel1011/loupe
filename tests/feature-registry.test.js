// Feature_Registry, Feature_Channels and the Phone_Colour palette.
// The registry and the channels are checked through lib/index.js, the way an
// app author sees them. The palette has no public export yet: it is pure
// lib/core logic, so the test imports it directly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEATURE_REGISTRY, featureChannel, validateApp, LIBRARY_CHANNEL } from '../lib/index.js';
import { PHONE_COLORS, phoneColor } from '../lib/core/features/palette.js';
import { forAll, appObject, createRng } from './rng.js';

// Assumption A1: every Feature_Name an app can list, plus the Simulator-only
// `realistic-camera`.
const A1_NAMES = [
  'layer3d', 'draw', 'wand', 'thumb', 'zoom', 'sharp', 'marker-size',
  'picture-tracking', 'faint-markers', 'mic', 'tilt', 'flashlight', 'clock',
  'showcase', 'class-mode', 'numbers', 'measure', 'language', 'aim',
];
const PAGES = ['screen', 'lens', 'simulator'];
// The library channel that carries the Phone_Colour (design A2).
const PHONE_CHANNEL = 'loupe:phone';

test('the registry lists every A1 Feature_Name with its requires and pages', () => {
  assert.deepEqual(Object.keys(FEATURE_REGISTRY).sort(), [...A1_NAMES, 'realistic-camera'].sort());
  for (const [name, entry] of Object.entries(FEATURE_REGISTRY)) {
    assert.ok(Array.isArray(entry.requires), `${name}.requires is a list`);
    for (const req of entry.requires) assert.ok(Object.hasOwn(FEATURE_REGISTRY, req), `${name} requires known ${req}`);
    assert.ok(entry.pages.length > 0, `${name} runs on at least one page`);
    for (const page of entry.pages) assert.ok(PAGES.includes(page), `${name} page ${page}`);
  }
  assert.ok(Object.isFrozen(FEATURE_REGISTRY));
});

test('showcase requires layer3d and picture-tracking requires no Feature', () => {
  assert.deepEqual([...FEATURE_REGISTRY.showcase.requires], ['layer3d']);
  assert.deepEqual([...FEATURE_REGISTRY['picture-tracking'].requires], []);
});

test('realistic-camera runs only in the Simulator', () => {
  assert.equal(FEATURE_REGISTRY['realistic-camera'].simulatorOnly, true);
  assert.deepEqual([...FEATURE_REGISTRY['realistic-camera'].pages], ['simulator']);
});

test('faint-markers, picture-tracking and measure run on the screen and the lens', () => {
  for (const name of ['faint-markers', 'picture-tracking', 'measure']) {
    assert.ok(FEATURE_REGISTRY[name].pages.includes('screen'), `${name} on screen`);
    assert.ok(FEATURE_REGISTRY[name].pages.includes('lens'), `${name} on lens`);
  }
});

test('each Feature has its own channel loupe:<name>, apart from the library channels', () => {
  assert.equal(featureChannel('draw'), 'loupe:draw');
  const channels = Object.keys(FEATURE_REGISTRY).map(featureChannel);
  assert.equal(new Set(channels).size, channels.length);
  for (const ch of channels) {
    assert.notEqual(ch, LIBRARY_CHANNEL);
    assert.notEqual(ch, PHONE_CHANNEL);
  }
});

test('no valid App id equals a Feature_Channel', async () => {
  const channels = new Set(Object.keys(FEATURE_REGISTRY).map(featureChannel));
  // A Feature_Channel used as an id is rejected.
  for (const id of channels) {
    const app = appObject(createRng(1800));
    app.id = id;
    assert.throws(() => validateApp({ default: app }), /Invalid app: .*id/);
  }
  // Every id the contract accepts is outside the Feature_Channels.
  await forAll(1801, (rng) => appObject(rng), 200, (app) => {
    const { id } = validateApp({ default: app });
    assert.ok(!channels.has(id), `id ${id}`);
    assert.notEqual(id, PHONE_CHANNEL);
  });
});

test('the palette has at least 8 distinct Phone_Colours', () => {
  assert.ok(PHONE_COLORS.length >= 8);
  assert.equal(new Set(PHONE_COLORS.map((c) => c.toLowerCase())).size, PHONE_COLORS.length);
  const first8 = Array.from({ length: 8 }, (_, i) => phoneColor(i));
  assert.equal(new Set(first8).size, 8);
  assert.equal(phoneColor(PHONE_COLORS.length), phoneColor(0));
});
