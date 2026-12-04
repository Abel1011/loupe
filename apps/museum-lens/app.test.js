// Tests of Museum Lens. They check the app contract and the rules of logic.js
// (cards per language, which objects fade, who holds what, khipu knots, layout
// numbers) through public exports only. Written as a model for authors: a
// small seeded generator and forAll live in this file, so the test imports
// only lib/index.js and the app's own files.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateApp, loadThree } from '../../lib/index.js';
import app from './app.js';
import {
  OBJECT_IDS, LANGUAGE_CODES, OBJECT_COLOURS, KHIPU_TABLE, CARD_BOOK, HINTS, PUT_BACK_MESSAGES, LANGUAGE_NAMES,
  cardFor, fadeState, createHolderBook, takeOut, returnObject, release, holderOf, heldIdOf, isOnShelf,
  knotsFor, numberFromKnots, plateWidth, cardWidth, actionLabel,
} from './logic.js';
import { buildAmphora, buildRosetta, buildKhipu, buildCase } from './models.js';

// ---- a small seeded generator ---------------------------------------------------

function createRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (list) => list[Math.floor(next() * list.length)],
    float: (lo, hi) => lo + next() * (hi - lo),
  };
}

/** Runs `check(value, i)` on `count` generated values; a failure names the seed and the iteration. */
function forAll(seed, gen, count, check) {
  const rng = createRng(seed);
  for (let i = 0; i < count; i++) {
    const value = gen(rng);
    try {
      check(value, i);
    } catch (error) {
      error.message = `seed ${seed}, iteration ${i}, value ${JSON.stringify(value)}: ${error.message}`;
      throw error;
    }
  }
}

const COUNT = 200;
const PHONES = ['p1', 'p2', 'p3'];
const randomText = (rng) => {
  const alphabet = 'abcXYZ  éñ-0123·';
  let s = '';
  for (let i = rng.int(0, 8); i > 0; i--) s += alphabet[rng.int(0, alphabet.length - 1)];
  return s;
};

// ---- fixed data ----------------------------------------------------------------

test('the Khipu table holds the 14 numbers in order, and each Object has its colour', () => {
  assert.deepEqual([...KHIPU_TABLE], [437, 201, 52, 316, 1, 120, 75, 9, 248, 63, 405, 18, 290, 7]);
  assert.deepEqual({ ...OBJECT_COLOURS }, { amphora: '#e08a4a', rosetta: '#b9c0c8', khipu: '#e3c27a' });
  assert.deepEqual([...OBJECT_IDS], ['amphora', 'rosetta', 'khipu']);
  assert.deepEqual([...LANGUAGE_CODES], ['en', 'es', 'pt', 'fr']);
});

test('the English cards have the names and dates of the plates', () => {
  assert.deepEqual(cardFor('amphora', 'en'), { name: 'Greek amphora', date: '≈ 530 BC · Athens', text: CARD_BOOK.amphora.en.text });
  assert.equal(cardFor('rosetta', 'en').name, 'Rosetta Stone');
  assert.equal(cardFor('rosetta', 'en').date, '196 BC · Egypt');
  assert.equal(cardFor('khipu', 'en').name, 'Inca khipu');
  assert.equal(cardFor('khipu', 'en').date, '≈ 1400–1532 · Andes');
  assert.equal(cardFor('khipu', 'fr').name, 'Quipu inca');
  assert.equal(cardFor('rosetta', 'pt').name, 'Pedra de Roseta');
});

test('every card text fits in 280 characters (fixed data)', () => {
  for (const id of OBJECT_IDS) for (const lang of LANGUAGE_CODES) assert.ok(CARD_BOOK[id][lang].text.length <= 280, `${id} ${lang}`);
});

test('hints, put-back messages and language names exist for the four languages', () => {
  for (const lang of LANGUAGE_CODES) {
    assert.ok(HINTS[lang].length > 0);
    assert.ok(PUT_BACK_MESSAGES[lang]('X').includes('X'));
    assert.ok(LANGUAGE_NAMES[lang].length > 0);
  }
  assert.equal(PUT_BACK_MESSAGES.en('Rosetta Stone'), 'Put the Rosetta Stone back first');
  assert.equal(PUT_BACK_MESSAGES.fr('Quipu inca'), "Remettez d'abord : Quipu inca");
  assert.equal(HINTS.pt, 'Toque num objeto para tirá-lo');
});

test('the big button label follows tracking, aim and what the phone holds', () => {
  assert.equal(actionLabel({ tracking: true, aimed: 'amphora', aimedTaken: false, heldId: null }), 'Pull out');
  assert.equal(actionLabel({ tracking: true, aimed: 'amphora', aimedTaken: true, heldId: null }), 'In use');
  assert.equal(actionLabel({ tracking: true, aimed: null, aimedTaken: false, heldId: null }), 'Aim at an object');
  assert.equal(actionLabel({ tracking: true, aimed: null, aimedTaken: false, heldId: 'khipu' }), 'Back');
  assert.equal(actionLabel({ tracking: false, aimed: 'amphora', aimedTaken: false, heldId: 'khipu' }), 'Point at the screen');
});

// ---- Properties 1 to 5: cardFor ------------------------------------------------

test('Property 1: every object has a complete card in every language', () => {
  for (const id of OBJECT_IDS) {
    for (const lang of LANGUAGE_CODES) {
      const c = cardFor(id, lang);
      for (const key of ['name', 'date', 'text']) assert.ok(typeof c[key] === 'string' && c[key].length > 0, `${id} ${lang} ${key}`);
    }
  }
});

test('Property 2: a language outside the four gives the English card', () => {
  forAll(11, (rng) => ({ id: rng.pick(OBJECT_IDS), lang: randomText(rng) }), COUNT, ({ id, lang }) => {
    if (LANGUAGE_CODES.includes(lang)) return;
    assert.deepEqual(cardFor(id, lang), cardFor(id, 'en'));
  });
  for (const lang of [undefined, null, 5, {}, '', 'de']) assert.deepEqual(cardFor('khipu', lang), cardFor('khipu', 'en'));
});

test('Property 3: the three card names differ within a language', () => {
  for (const lang of LANGUAGE_CODES) {
    const names = OBJECT_IDS.map((id) => cardFor(id, lang).name);
    assert.equal(new Set(names).size, names.length, lang);
  }
});

test('Property 4: a card text is never over 280 characters', () => {
  forAll(12, (rng) => ({ id: rng.pick(OBJECT_IDS), lang: rng.pick(LANGUAGE_CODES) }), COUNT, ({ id, lang }) => {
    assert.ok(cardFor(id, lang).text.length <= 280);
  });
});

test('Property 5: an unknown object is refused by name', () => {
  forAll(13, (rng) => `thing-${randomText(rng)}`, COUNT, (value) => {
    assert.throws(() => cardFor(value, 'en'), (error) => error instanceof TypeError && error.message.includes(value));
  });
  assert.throws(() => cardFor(undefined, 'en'), /undefined/);
});

// ---- Property 6: fadeState ------------------------------------------------------

test('Property 6: fadeState marks exactly the other two objects, and none when nothing is held', () => {
  for (const held of OBJECT_IDS) {
    const state = fadeState(held);
    assert.deepEqual(Object.keys(state).sort(), [...OBJECT_IDS].sort());
    for (const id of OBJECT_IDS) assert.equal(state[id], id !== held, `${held} held, ${id}`);
  }
  const none = { amphora: false, rosetta: false, khipu: false };
  assert.deepEqual(fadeState(null), none);
  forAll(14, (rng) => rng.pick([randomText(rng), rng.int(0, 9), undefined, {}, [], true]), COUNT, (value) => {
    if (OBJECT_IDS.includes(value)) return;
    assert.deepEqual(fadeState(value), none);
  });
});

// ---- Properties 7 to 9: the holder book -----------------------------------------

const randomAction = (rng) => ({ kind: rng.pick(['take', 'return', 'release']), phone: rng.pick(PHONES), id: rng.pick(OBJECT_IDS) });
const apply = (book, a) => (a.kind === 'take' ? takeOut(book, a.phone, a.id) : a.kind === 'return' ? returnObject(book, a.phone, a.id) : release(book, a.phone));

test('Property 7: one holder per object and one object per holder after every action', () => {
  forAll(15, (rng) => Array.from({ length: rng.int(1, 40) }, () => randomAction(rng)), COUNT, (actions) => {
    let book = createHolderBook();
    for (const a of actions) {
      book = apply(book, a);
      for (const phone of PHONES) {
        const held = OBJECT_IDS.filter((id) => holderOf(book, id) === phone);
        assert.ok(held.length <= 1, `${phone} holds ${held}`);
        assert.equal(heldIdOf(book, phone), held[0] ?? null);
      }
    }
  });
});

test('Property 8: releasing a phone puts its object back on the shelf', () => {
  forAll(16, (rng) => ({ actions: Array.from({ length: rng.int(0, 30) }, () => randomAction(rng)), phone: rng.pick(PHONES) }), COUNT, ({ actions, phone }) => {
    let book = createHolderBook();
    for (const a of actions) book = apply(book, a);
    const held = heldIdOf(book, phone);
    book = release(book, phone);
    assert.equal(heldIdOf(book, phone), null);
    if (held !== null) assert.equal(isOnShelf(book, held), true);
  });
});

test('Property 9: taking an object out and returning it restores the book', () => {
  forAll(17, (rng) => ({ actions: Array.from({ length: rng.int(0, 30) }, () => randomAction(rng)), phone: rng.pick(PHONES), id: rng.pick(OBJECT_IDS) }), COUNT, ({ actions, phone, id }) => {
    let book = createHolderBook();
    for (const a of actions) book = apply(book, a);
    if (!isOnShelf(book, id) || heldIdOf(book, phone) !== null) return;
    const after = returnObject(takeOut(book, phone, id), phone, id);
    assert.deepEqual(after, book);
  });
});

// ---- Properties 10 to 12: knots and widths --------------------------------------

test('Property 10: knots are a round trip with digits 0 to 9, for every cord and every number', () => {
  const check = (n) => {
    const k = knotsFor(n);
    for (const key of ['hundreds', 'tens', 'units']) assert.ok(Number.isInteger(k[key]) && k[key] >= 0 && k[key] <= 9, `${n} ${key}`);
    assert.equal(numberFromKnots(k), n);
  };
  for (const n of KHIPU_TABLE) check(n);
  for (let n = 0; n <= 999; n++) check(n);
  assert.deepEqual(knotsFor(437), { hundreds: 4, tens: 3, units: 7 });
  forAll(18, (rng) => rng.pick([rng.float(-50, 2000), rng.int(1000, 5000), -1, 1.5, NaN, '12', null]), COUNT, (value) => {
    if (Number.isInteger(value) && value >= 0 && value <= 999) return;
    assert.throws(() => knotsFor(value), (error) => error instanceof TypeError && error.message.includes(String(value)));
  });
});

test('Property 11: the card width never goes over 420 or 40 percent of the view', () => {
  forAll(19, (rng) => rng.float(1, 3000), COUNT, (w) => {
    const c = cardWidth(w);
    assert.ok(c <= 420 && c <= 0.4 * w + 1e-9);
  });
});

test('Property 12: the plate width never goes under 240 or the text plus 36', () => {
  forAll(20, (rng) => rng.float(0, 800), COUNT, (t) => {
    const p = plateWidth(t);
    assert.ok(p >= 240 && p >= t + 36);
  });
});

// ---- contract and source ---------------------------------------------------------

test('Museum Lens passes the app contract with its six Features', () => {
  assert.doesNotThrow(() => validateApp(app));
  assert.equal(app.id, 'museum-lens');
  assert.deepEqual(app.scene, { width: 1600, height: 900 });
  assert.deepEqual(
    app.features.map((f) => (typeof f === 'string' ? f : f.name)),
    ['thumb', 'layer3d', 'showcase', 'language', 'zoom', 'numbers'],
  );
  const showcase = app.features.find((f) => f.name === 'showcase');
  assert.deepEqual(showcase.options, { dropButton: false, returnButton: false });
});

test('the app files name no three.js module, and logic.js is pure', () => {
  for (const file of ['app.js', 'models.js', 'logic.js']) {
    const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    assert.equal(/vendor\/three/.test(source), false, `${file} names vendor/three`);
  }
  const logic = readFileSync(new URL('./logic.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  assert.equal(/^\s*import\s/m.test(logic), false, 'logic.js imports nothing');
  assert.equal(/\b(window|document|navigator|localStorage)\b/.test(logic), false, 'logic.js uses no browser global');
});

test('the models build without throwing', async (t) => {
  const THREE = await loadThree();
  // A minimal document: canvases hand out a context that accepts every drawing call.
  const ctx = new Proxy(function noop() {}, {
    get: (target, key) => (key === 'canvas' ? undefined : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => ({ addColorStop() {} }) : target),
    set: () => true,
    apply: () => undefined,
  });
  const doc = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
  // three.js reads canvases only to upload them, which does not happen without a renderer.
  for (const [name, build] of [['amphora', buildAmphora], ['rosetta', buildRosetta], ['khipu', (T, d) => buildKhipu(T, KHIPU_TABLE, d)], ['case', buildCase]]) {
    await t.test(name, () => {
      const group = build(THREE, doc);
      assert.ok(group instanceof THREE.Object3D);
    });
  }
});

test('the big button reads "In use" on the empty place of an object in another hand, and "Pull out" takes an object on the shelf', async () => {
  const THREE = await loadThree();
  const ctx = new Proxy(function noop() {}, {
    get: (target, key) => (key === 'measureText' ? () => ({ width: 100 }) : key === 'createLinearGradient' || key === 'createRadialGradient' ? () => ({ addColorStop() {} }) : target),
    set: () => true,
    apply: () => undefined,
  });
  // A view of 800 x 450 CSS px that shows the scene at half size, so its centre is the scene point (800, 450).
  const win = { innerWidth: 800, innerHeight: 450, devicePixelRatio: 1 };
  const doc = { defaultView: win, createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => ctx, parentNode: null }) };
  const half = (p) => ({ x: p.x / 2, y: p.y / 2 });
  const states = { amphora: 'rest', rosetta: 'taken', khipu: 'rest' };
  const asked = [];
  const buttons = [];
  const api = {
    document: doc,
    addElement(el) {
      el.parentNode = { clientWidth: 800, clientHeight: 450 };
      return () => {};
    },
    tracking: () => true,
    toCss: half,
    buttonSlot(spec) {
      buttons.push(spec);
      return () => buttons.splice(buttons.indexOf(spec), 1);
    },
    features: {
      layer3d: { THREE, webgl: true, state: 'on', add() {}, project: half },
      showcase: { add: (id, object, rest) => object.position.set(rest.x, rest.y, rest.z), holding: () => null, stateOf: (id) => states[id], ask: (id) => asked.push(id), giveBack() {} },
      language: { language: () => 'en', onChange: () => () => {} },
    },
  };
  app.lens.setup(api);
  app.lens.draw(ctx, api, 1);
  assert.deepEqual(buttons.map((b) => b.label), ['In use'], 'the Rosetta Stone is in another hand');
  buttons[0].onPress();
  assert.deepEqual(asked, [], '"In use" does nothing');
  states.rosetta = 'rest';
  app.lens.draw(ctx, api, 2);
  assert.deepEqual(buttons.map((b) => b.label), ['Pull out']);
  buttons[0].onPress();
  assert.deepEqual(asked, ['rosetta']);
});

test('importing the app starts no work', async () => {
  let frames = 0;
  const saved = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = () => {
    frames++;
    return 0;
  };
  try {
    const fresh = await import(`./app.js?fresh=${Date.now()}`);
    assert.equal(typeof fresh.default.lens.setup, 'function');
    assert.equal(frames, 0, 'no frame was asked for on import');
  } finally {
    globalThis.requestAnimationFrame = saved;
  }
});
