// Inside the Body: the App contract, the pure logic and the pages.
//
// - Property tests (tests/rng.js forAll, fixed seeds) for the layer from the distance, the
//   mirrored pairs, the hit test, the text lookup and the screen's record of the phones.
// - The App's handlers with a stub api and a fake canvas: the layer follows the pose, a tap
//   opens and closes a part's card, the rail picks a layer.
// - A real Screen_Page and Lens_Page in fake windows: the rail's six buttons, their labels in
//   the phone's language, and a press that reaches the screen's record.
// Each test is tagged with the design property it checks (.kiro/specs/inside-the-body/design.md).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { validateApp, startScreen, startLens, MESSAGE_LIMIT, byteLength } from '../../lib/index.js';
import * as appModule from './app.js';
import { lensView, screenViewers, describeReaders, SCENE } from './app.js';
import { LAYERS, ALL_PARTS, PART_IDS } from './anatomy.js';
import {
  LAYER_IDS, MODES, BODY_HEIGHT, FAR_BODIES, BODIES_PER_LAYER, viewMessage, depthFromDistance, layerIndex, targetDepth, approachDepth, mirrorX, mirrorShape,
  hitPart, partContains, partBounds, textFor, partText, parseView, layerCounts,
} from './logic.js';
import { UI, PARTS, LANGUAGES, SCREEN } from './texts.js';
import { forAll, int, float, pick, string, bool } from '../../tests/rng.js';
import { startTestServer, until } from '../../tests/helpers.js';
import { createFakeWindow } from '../../tests/fake-dom.js';

const app = appModule.default;
const CODES = LANGUAGES.map(([code]) => code);
const WAIT = 5000;

/** A 2D context of the fake DOM: it accepts every drawing call and paints nothing. */
const fakeCanvas = () => createFakeWindow().doc.createElement('canvas').getContext('2d');

/** A lens api double: a pose at `distance` scene units (or none), a view centred on `aim`, and the rail's buttons. */
function stubLens({ distance = null, language = 'en', aim = { x: 800, y: 450 } } = {}) {
  const sent = [];
  const buttons = [];
  const listeners = [];
  let code = language;
  const api = {
    scene: { ...SCENE },
    features: { language: { language: () => code, onChange: (fn) => listeners.push(fn) } },
    sendToHost: (body) => sent.push(body),
    buttonSlot: (spec) => {
      buttons.push(spec);
      return () => buttons.splice(buttons.indexOf(spec), 1);
    },
    tracking: () => true,
    pose: () => (distance === null ? null : { distance }),
    viewCenter: () => aim,
    toCss: (p) => p,
    toScene: (p) => p,
  };
  return {
    api, sent, buttons,
    setDistance(d) { distance = d; },
    setLanguage(c) { code = c; for (const fn of listeners) fn(c); },
    labels: () => buttons.map((b) => b.label),
    press: (label) => buttons.find((b) => b.label === label).onPress(),
  };
}

/** Draws the lens for `ms` of time in 33 ms frames. */
function runLens(stub, g, ms, start = 0) {
  for (let t = start; t <= start + ms; t += 33) app.lens.draw(g, stub.api, t);
  return start + ms + 33;
}

/** A point strictly inside a part's own shape (found on a grid), for taps and aims. */
function pointOn(part, parts) {
  const b = partBounds(part);
  for (let y = b.y0; y <= b.y1; y += 1) for (let x = b.x0; x <= b.x1; x += 1) if (hitPart(parts, x, y) === part) return { x, y };
  return null;
}

// ---- contract ------------------------------------------------------------------------------

test('Feature: inside-the-body, Property 7: the module follows the App contract and the template rules', async () => {
  validateApp(appModule);
  validateApp(app);
  assert.equal(app.id, 'inside-the-body');
  assert.deepEqual(app.scene, { width: 1600, height: 900 });
  assert.equal(typeof app.screen.background, 'string');
  const names = app.features.map((f) => (typeof f === 'string' ? f : f.name));
  assert.deepEqual(names, ['thumb', 'aim', 'language', 'zoom', 'numbers']);
  assert.deepEqual(app.features[1].options, { mode: 'phone', modes: ['phone'] });
  // Every view message is small JSON.
  for (const layer of LAYER_IDS) for (const id of [null, ...PART_IDS]) {
    const body = viewMessage(layer, id);
    assert.deepEqual(body, { type: 'view', layer, part: id });
    assert.ok(byteLength(JSON.stringify(body)) < Math.min(MESSAGE_LIMIT, 200));
  }
  // The screen and the lens draw on a canvas that paints nothing, without throwing.
  const g = fakeCanvas();
  const screenApi = { scene: { ...SCENE }, features: { language: { languages: () => [{ code: 'es', phones: 2 }] } }, phoneColor: () => '#ff0' };
  app.screen.setup(screenApi);
  app.screen.onMessage({ type: 'view', layer: 'organs', part: 'heart' }, { from: 'p1' }, screenApi);
  app.screen.draw(g, screenApi, 0);
  const stub = stubLens({ distance: 2000 });
  app.lens.setup(stub.api);
  runLens(stub, g, 2000);
  for (const layer of LAYER_IDS) {
    stub.press(UI.en[layer]);
    runLens(stub, g, 300);
  }
});

// ---- layer from distance ----------------------------------------------------------------------

test('Feature: inside-the-body, Property 1: the layer follows the distance, muscles far and bones close', async () => {
  assert.equal(depthFromDistance(FAR_BODIES * BODY_HEIGHT), 0);
  assert.equal(depthFromDistance(BODY_HEIGHT), 4);
  assert.equal(depthFromDistance(NaN), null);
  assert.equal(targetDepth('auto', undefined), null);
  await forAll(101, (rng) => ({ a: float(rng, 0, 6000), b: float(rng, 0, 6000), mode: pick(rng, MODES), depth: float(rng, 0, 4), dt: float(rng, 0, 400) }), 300, ({ a, b, mode, depth, dt }) => {
    const da = depthFromDistance(a), db = depthFromDistance(b);
    assert.ok(da >= 0 && da <= 4, 'the depth stays between muscles and bones');
    if (a < b) assert.ok(da >= db, 'closer is never shallower');
    if (a >= FAR_BODIES * BODY_HEIGHT) assert.equal(LAYER_IDS[layerIndex(da)], 'muscles');
    if (a <= BODY_HEIGHT) assert.equal(LAYER_IDS[layerIndex(da)], 'bones');
    const target = targetDepth(mode, a);
    if (mode === 'auto') assert.equal(target, da);
    else assert.equal(target, LAYER_IDS.indexOf(mode), 'a chosen layer ignores the distance');
    const next = approachDepth(depth, target, dt);
    assert.ok(Math.abs(next - target) <= Math.abs(depth - target) + 1e-12, 'the crossfade moves towards the target');
    assert.ok(Math.min(depth, target) - 1e-12 <= next && next <= Math.max(depth, target) + 1e-12, 'without overshooting');
  });
});

test('Feature: inside-the-body, Property 1: the lens shows muscles from afar and bones up close, and the rail overrides it', () => {
  const g = fakeCanvas();
  const stub = stubLens({ distance: 3 * BODY_HEIGHT });
  app.lens.setup(stub.api);
  let t = runLens(stub, g, 1500);
  assert.equal(lensView(stub.api).layer, 'muscles');
  assert.deepEqual(stub.sent.at(-1), { type: 'view', layer: 'muscles', part: null });
  stub.setDistance(0.9 * BODY_HEIGHT);
  t = runLens(stub, g, 2500, t);
  assert.equal(lensView(stub.api).layer, 'bones');
  assert.deepEqual(stub.sent.at(-1), { type: 'view', layer: 'bones', part: null });
  stub.press(UI.en.vessels);
  assert.equal(lensView(stub.api).layer, 'vessels', 'a chosen layer applies at once');
  runLens(stub, g, 1500, t);
  assert.equal(lensView(stub.api).layer, 'vessels', 'and stays while the phone is close');
  assert.ok(Math.abs(lensView(stub.api).depth - 1) < 0.01, 'the crossfade settles on the chosen layer');
});

// ---- mirrored pairs ---------------------------------------------------------------------------

const randomShape = (rng) => {
  const xy = () => [float(rng, 0, 1600), float(rng, 0, 900)];
  const cmd = () => pick(rng, [
    () => ['L', ...xy()], () => ['C', ...xy(), ...xy(), ...xy()], () => ['E', ...xy(), float(rng, 1, 30), float(rng, 1, 30), float(rng, -3, 3)], () => ['R', ...xy(), float(rng, 1, 40), float(rng, 1, 40), 3],
  ])();
  const d = [['M', ...xy()], ...Array.from({ length: int(rng, 1, 5) }, cmd), ['Z']];
  const s = { d, axis: float(rng, -3, 3) };
  if (bool(rng)) s.w = float(rng, 1, 12);
  if (bool(rng)) s.marrow = [...xy(), ...xy()];
  if (bool(rng)) s.deco = [[['M', ...xy()], ['L', ...xy()]]];
  return s;
};
const near = (a, b) => (typeof a === 'number' ? Math.abs(a - b) < 1e-9 : Array.isArray(a) ? a.every((v, i) => near(v, b[i])) : a && typeof a === 'object' ? Object.keys(a).every((k) => near(a[k], b[k])) : a === b);

test('Feature: inside-the-body, Property 2: mirroring is its own inverse and paired parts are symmetric', async () => {
  await forAll(202, randomShape, 200, (s) => {
    assert.ok(near(mirrorShape(mirrorShape(s)), s), 'mirroring twice gives the shape back');
  });
  const paired = LAYERS.flatMap((l) => l.parts.filter((p) => p.paired));
  assert.ok(paired.length >= 30);
  await forAll(203, (rng) => {
    const part = pick(rng, paired), b = partBounds(part);
    return { id: part.id, x: float(rng, b.x0 - 5, b.x1 + 5), y: float(rng, b.y0 - 5, b.y1 + 5) };
  }, 400, ({ id, x, y }) => {
    const part = ALL_PARTS.find((p) => p.id === id);
    assert.equal(partContains(part, mirrorX(x), y), partContains(part, x, y), 'the mirrored point is on the part as well');
  });
});

// ---- hit test -------------------------------------------------------------------------------------

test('Feature: inside-the-body, Property 3: the hit test gives the front-most part under the point', async () => {
  await forAll(303, (rng) => ({ layer: int(rng, 0, 4), x: float(rng, 580, 1020), y: float(rng, 30, 900), tol: pick(rng, [0, 4, 6]) }), 600, ({ layer, x, y, tol }) => {
    const parts = LAYERS[layer].parts;
    const hit = hitPart(parts, x, y, tol);
    const under = parts.filter((p) => partContains(p, x, y));
    const reaching = parts.filter((p) => partContains(p, x, y, tol));
    if (under.length) assert.equal(hit, under.at(-1), 'the last part drawn right under the point wins');
    else if (reaching.length) assert.equal(hit, reaching.at(-1), 'else the last part within the tolerance');
    else assert.equal(hit, null);
  });
  for (const layer of LAYERS) for (const part of layer.parts) {
    assert.ok(pointOn(part, layer.parts), `${part.id} can be aimed at in the ${layer.id} layer`);
  }
  assert.equal(hitPart(LAYERS[0].parts, 100, 100), null, 'outside the body there is nothing');
  assert.equal(hitPart(LAYERS[0].parts, NaN, 10), null);
});

test('Feature: inside-the-body, Property 3: a tap opens the part\'s card and a second tap closes it', () => {
  const g = fakeCanvas();
  const stub = stubLens({ distance: 3 * BODY_HEIGHT });
  app.lens.setup(stub.api);
  runLens(stub, g, 300);
  const heart = LAYERS[2].parts.find((p) => p.id === 'heart');
  stub.press(UI.en.organs);
  const at = pointOn(heart, LAYERS[2].parts);
  app.lens.onTap({ x: at.x, y: at.y }, stub.api);
  assert.equal(lensView(stub.api).selected, 'heart');
  assert.deepEqual(stub.sent.at(-1), { type: 'view', layer: 'organs', part: 'heart' });
  runLens(stub, g, 300);
  app.lens.onTap({ x: at.x, y: at.y }, stub.api);
  assert.equal(lensView(stub.api).selected, null);
  assert.deepEqual(stub.sent.at(-1), { type: 'view', layer: 'organs', part: null });
  app.lens.onTap({ x: at.x, y: at.y }, stub.api);
  stub.press(UI.en.bones);
  assert.equal(lensView(stub.api).selected, null, 'another layer closes the card');
  // On Auto, moving closer to another layer closes the card too (Requirement 6.3).
  const organsAt = (FAR_BODIES - 2 * BODIES_PER_LAYER) * BODY_HEIGHT;
  const near = stubLens({ distance: organsAt });
  app.lens.setup(near.api);
  runLens(near, g, 2500);
  app.lens.onTap({ x: at.x, y: at.y }, near.api);
  assert.equal(lensView(near.api).selected, 'heart', 'the heart opens on Auto at the organs');
  near.setDistance(0.8 * BODY_HEIGHT);
  runLens(near, g, 2500);
  assert.equal(lensView(near.api).selected, null, 'the bones do not hold the heart, so its card closes');
  // Aiming: the crosshair on the sternum names it.
  const bones = LAYERS[4].parts, sternum = bones.find((p) => p.id === 'sternum');
  const aimStub = stubLens({ distance: 0.8 * BODY_HEIGHT, aim: pointOn(sternum, bones) });
  app.lens.setup(aimStub.api);
  runLens(aimStub, g, 2500);
  assert.equal(lensView(aimStub.api).aimed, 'sternum');
});

// ---- texts ---------------------------------------------------------------------------------------

test('Feature: inside-the-body, Property 4: every part and label has all four languages, with English as the fallback', async () => {
  assert.equal(ALL_PARTS.length, 54);
  assert.deepEqual(new Set(Object.keys(PARTS)), PART_IDS, 'one text entry per part');
  for (const id of PART_IDS) for (const code of CODES) {
    const [name, fact] = PARTS[id][code];
    assert.ok(name && fact, `${id} has a name and a fact in ${code}`);
  }
  for (const code of CODES) for (const key of [...MODES, 'hintMove', 'hintTap']) assert.ok(UI[code][key], `${key} in ${code}`);
  await forAll(404, (rng) => ({ code: pick(rng, [...CODES, string(rng, 1, 5)]), id: pick(rng, [...PART_IDS]), key: pick(rng, [...MODES, 'hintMove', 'hintTap']) }), 300, ({ code, id, key }) => {
    const known = CODES.includes(code);
    const t = partText(PARTS, id, code);
    assert.deepEqual([t.name, t.fact], PARTS[id][known ? code : 'en']);
    assert.equal(textFor(UI, code, key), UI[known ? code : 'en'][key]);
  });
  assert.equal(partText(PARTS, 'noSuchPart', 'es'), null);
});

test('Feature: inside-the-body, Property 4: the rail and the card follow the phone\'s language', () => {
  const stub = stubLens({ distance: 2000 });
  app.lens.setup(stub.api);
  assert.deepEqual(stub.labels(), MODES.map((m) => UI.en[m]));
  stub.setLanguage('pt');
  assert.deepEqual(stub.labels(), MODES.map((m) => UI.pt[m]));
  stub.setLanguage('fr');
  assert.deepEqual(stub.labels(), MODES.map((m) => UI.fr[m]));
});

// ---- the screen's record ----------------------------------------------------------------------------

test('Feature: inside-the-body, Property 5: the screen keeps one valid record per phone and forgets phones that leave', async () => {
  await forAll(505, (rng) => Array.from({ length: int(rng, 1, 30) }, () => {
    const from = pick(rng, ['a', 'b', 'c', 'd']);
    if (bool(rng, 0.15)) return { leave: from };
    const body = bool(rng, 0.8)
      ? { type: 'view', layer: pick(rng, [...LAYER_IDS, 'skin']), part: pick(rng, [null, 'heart', 'femur', 'nope', 7]) }
      : pick(rng, [null, 'text', { type: 'other' }, { type: 'view' }]);
    return { from, body };
  }), 300, (steps) => {
    const api = { scene: { ...SCENE }, features: {}, phoneColor: () => null };
    app.screen.setup(api);
    const model = new Map();
    for (const step of steps) {
      if (step.leave) { app.screen.onLeave(step.leave, api); model.delete(step.leave); continue; }
      app.screen.onMessage(step.body, { from: step.from }, api);
      const v = parseView(step.body, PART_IDS);
      if (v) model.set(step.from, v);
    }
    const record = new Map(screenViewers(api));
    assert.deepEqual(record, model);
    for (const v of record.values()) assert.ok(LAYER_IDS.includes(v.layer) && (v.part === null || PART_IDS.has(v.part)));
    const counts = layerCounts(record);
    assert.equal(Object.values(counts).reduce((s, n) => s + n, 0), record.size, 'every phone counts on one layer');
  });
  assert.equal(describeReaders([]), SCREEN.nobody);
  assert.equal(describeReaders([{ code: 'en', phones: 2 }, { code: 'es', phones: 1 }]), 'English ×2 · Español');
});

// ---- the real pages ------------------------------------------------------------------------------------

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

function page(windowOptions = {}) {
  const { win, doc } = createFakeWindow(windowOptions);
  win.innerWidth = 400;
  win.innerHeight = 800;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

test('Feature: inside-the-body, Property 6: on real pages the rail has six buttons in the phone\'s language and a press reaches the screen', async () => {
  let screenApi = null;
  const watched = { ...app, screen: { ...app.screen, setup(api) { screenApi = api; app.screen.setup(api); } } };
  const sp = page();
  const screen = await startScreen({ root: sp.root, app: watched, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  let lens = null;
  try {
    await until(() => screen.client.state === 'connected', WAIT, 'the screen hosts its room');
    const p = page();
    lens = await startLens({ root: p.root, app, room: screen.roomId, location: p.location, search: p.search });
    assert.equal(lens.ok, true, lens.error);
    await until(() => lens.client.state === 'connected', WAIT, 'the lens joins the room');
    for (const name of ['thumb', 'aim', 'language', 'zoom', 'numbers']) assert.notEqual(lens.features[name]?.state, 'unavailable', `${name} started`);
    const buttons = () => p.root.findAll('body-rail-button');
    const labels = () => buttons().map((b) => b.getAttribute('aria-label'));
    assert.deepEqual(labels(), MODES.map((m) => UI.en[m]));
    lens.features.language.setLanguage('es');
    await until(() => labels().includes(UI.es.bones), WAIT, 'the rail speaks Spanish');
    assert.deepEqual(labels(), MODES.map((m) => UI.es[m]));
    // the rail sits on the edge away from the holding thumb, and marks the chosen mode
    const rail = () => p.root.findAll('body-rail')[0];
    assert.equal(rail().className, 'body-rail', 'right hand: the rail on the left');
    lens.features.thumb.setHoldingSide('left');
    lens.features.language.setLanguage('en');
    lens.features.language.setLanguage('es');
    await until(() => rail().className === 'body-rail right', WAIT, 'left hand: the rail moves to the right');
    const classOf = (label) => buttons().find((b) => b.getAttribute('aria-label') === label).className;
    assert.match(classOf(UI.es.auto), /\bon\b/, 'Auto is the chosen mode');
    buttons().find((b) => b.getAttribute('aria-label') === UI.es.bones).click();
    await until(() => /\bon\b/.test(classOf(UI.es.bones)), WAIT, 'the chosen layer is ringed');
    assert.doesNotMatch(classOf(UI.es.auto), /\bon\b/);
    await until(() => screenViewers(screenApi).some(([, v]) => v.layer === 'bones'), WAIT, 'the screen records the phone on the bones');
    assert.deepEqual(screenViewers(screenApi).map(([, v]) => v), [{ layer: 'bones', part: null }]);
    await until(() => screenApi.features.language.languages().some((l) => l.code === 'es'), WAIT, 'the screen sees Spanish being read');
    lens.stop();
    lens = null;
    assert.deepEqual(p.root.findAll('body-rail'), [], 'the rail goes with the lens');
  } finally {
    lens?.stop();
    screen.stop();
  }
});
