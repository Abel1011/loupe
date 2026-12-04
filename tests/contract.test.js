// App contract: a wrong app shape is reported at once, naming every fault.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateApp, DEFAULT_SCENE, DEFAULT_LOOK, LIBRARY_CHANNEL } from '../lib/index.js';
import { forAll, appObject, int, pick } from './rng.js';

// Ways to break an app, each with the property name the error must mention.
const BREAKS = [
  [(a) => { delete a.id; }, 'id'],
  [(a) => { a.id = ''; }, 'id'],
  [(a) => { a.id = 42; }, 'id'],
  [(a) => { a.id = LIBRARY_CHANNEL; }, 'id'],
  [(a) => { delete a.screen; }, 'screen'],
  [(a) => { delete a.screen.setup; }, 'screen.setup'],
  [(a) => { a.screen.draw = 'draw'; }, 'screen.draw'],
  [(a) => { a.screen.onJoin = 1; }, 'screen.onJoin'],
  [(a) => { delete a.lens; }, 'lens'],
  [(a) => { delete a.lens.draw; }, 'lens.draw'],
  [(a) => { a.lens.onTap = {}; }, 'lens.onTap'],
  [(a) => { a.lens.onScreenChange = 'switch'; }, 'lens.onScreenChange'],
  [(a) => { a.lens.look = 'green'; }, 'lens.look'],
  [(a) => { a.scene = { width: -1, height: 100 }; }, 'scene.width'],
  [(a) => { a.scene = { width: 100, height: 'tall' }; }, 'scene.height'],
  [(a) => { a.meta = 'x'; }, 'meta'],
];

test('Feature: loupe-core, Property 25: Contract validation accepts valid apps and names every fault', async () => {
  await forAll(9001, (rng) => {
    const app = appObject(rng);
    const breaks = [];
    const n = int(rng, 0, 3);
    for (let i = 0; i < n; i++) breaks.push(pick(rng, BREAKS));
    return { app, breaks };
  }, 300, ({ app, breaks }) => {
    const valid = validateApp({ default: app });
    assert.equal(valid.id, app.id);
    assert.deepEqual(valid.scene, app.scene ?? DEFAULT_SCENE);
    if (breaks.length === 0) return;
    // Drop breaks that another break hides: a missing `screen` hides
    // `screen.setup`, and only the last `scene` break survives.
    const names = breaks.map(([, name]) => name);
    const kept = breaks.filter(([, name], i) => {
      const top = name.split('.')[0];
      if (name.includes('.') && top !== 'scene' && names.includes(top)) return false;
      if (top === 'scene') return names.findLastIndex((n) => n.startsWith('scene')) === i;
      return true;
    });
    const broken = { ...app, screen: { ...app.screen }, lens: { ...app.lens } };
    for (const [apply] of kept) apply(broken);
    assert.throws(() => validateApp({ default: broken }), (error) => {
      for (const [, name] of kept) {
        assert.match(error.message, new RegExp(`(^|[ ;:])${name.replace('.', '\\.')}:`), `message names ${name}`);
      }
      return true;
    });
  });
});

test('a module without a default export is rejected', () => {
  assert.throws(() => validateApp({ notDefault: 1 }), /default export/);
});

test('screen.paper and screen.background are optional CSS colours, a cream paper and a dark background by default, and a wrong value is named', () => {
  const noop = () => {};
  const app = (screen = {}) => ({ id: 'looks', screen: { setup: noop, draw: noop, ...screen }, lens: { setup: noop, draw: noop } });

  // Without them the strip is a soft cream (#ece6d8) and the letterbox is dark (#10141c), and the App's own object is not changed.
  assert.deepEqual(validateApp({ default: app() }).look, { paper: '#ece6d8', background: '#10141c' });
  assert.deepEqual(DEFAULT_LOOK, { paper: '#ece6d8', background: '#10141c' });

  // Either one, or both; the value is kept as given (trimmed).
  assert.deepEqual(validateApp({ default: app({ paper: '#f5f0e6' }) }).look, { paper: '#f5f0e6', background: '#10141c' });
  assert.deepEqual(validateApp({ default: app({ background: ' rgb(10, 20, 30) ' }) }).look, { paper: '#ece6d8', background: 'rgb(10, 20, 30)' });
  assert.deepEqual(validateApp({ default: app({ paper: '#eee', background: '#102030' }) }).look, { paper: '#eee', background: '#102030' });

  // Not a colour string: the error names the property.
  for (const [key, value] of [['paper', 42], ['paper', ''], ['paper', '   '], ['background', {}], ['background', null], ['paper', ['#fff']]]) {
    assert.throws(() => validateApp({ default: app({ [key]: value }) }), new RegExp(`screen\\.${key}: expected a CSS colour string`), `${key} = ${JSON.stringify(value)}`);
  }
  // Both wrong: both are named.
  assert.throws(() => validateApp({ default: app({ paper: 1, background: 2 }) }), /screen\.paper:.*screen\.background:/);
});

test('lens.onScreenChange and lens.look are optional, and an App with them is valid', () => {
  const noop = () => {};
  const app = { id: 'lens-extras', screen: { setup: noop, draw: noop }, lens: { setup: noop, draw: noop, onScreenChange: noop, look: { accent: '#ffd54a' } } };
  const checked = validateApp({ default: app });
  assert.equal(checked.lens.onScreenChange, noop);
  assert.deepEqual(checked.lens.look, { accent: '#ffd54a' });
});
