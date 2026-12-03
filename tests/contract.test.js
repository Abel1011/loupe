// App contract: a wrong app shape is reported at once, naming every fault.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateApp, DEFAULT_SCENE, LIBRARY_CHANNEL } from '../lib/index.js';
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
