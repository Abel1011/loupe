// The Touchpad movement of `wand` (Feature_Logic_Module), through
// loadFeatureLogic: relative finger movement in CSS px moves the Wand_Pointer
// by one third of the scene width per 200 CSS px (assumption A11), and the
// pointer never leaves the scene.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, float, int } from '../rng.js';

const { touchpadMove, touchpadGain, TOUCHPAD_PX_PER_THIRD } = await loadFeatureLogic('wand');

const near = (a, b, label) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), `${label}: ${a} is not ${b}`);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// **Validates: Requirements 10.11, 10.14**
test('wand: Property 12, the Touchpad moves the pointer by the fixed gain, clamped to the scene', async () => {
  await forAll(
    1201,
    (rng) => {
      const scene = { width: int(rng, 100, 4000), height: int(rng, 100, 4000) };
      return {
        scene,
        start: { x: float(rng, 0, scene.width), y: float(rng, 0, scene.height) },
        moves: Array.from({ length: int(rng, 1, 40) }, () => ({ dx: float(rng, -400, 400), dy: float(rng, -400, 400) })),
      };
    },
    300,
    ({ scene, start, moves }) => {
      const k = scene.width / 3 / 200; // scene units per CSS px, on both axes
      let pointer = start;
      let model = start;
      for (const move of moves) {
        pointer = touchpadMove(pointer, move, scene);
        model = { x: clamp(model.x + move.dx * k, 0, scene.width), y: clamp(model.y + move.dy * k, 0, scene.height) };
        near(pointer.x, model.x, 'x');
        near(pointer.y, model.y, 'y');
        assert.ok(pointer.x >= 0 && pointer.x <= scene.width && pointer.y >= 0 && pointer.y <= scene.height, 'inside the scene');
      }
    },
  );
  // Away from the edges, the travel is exactly the gain: 200 CSS px is a third of the scene width.
  await forAll(
    1202,
    (rng) => {
      const scene = { width: int(rng, 100, 4000), height: int(rng, 100, 4000) };
      const k = scene.width / 600;
      const maxDy = Math.min(TOUCHPAD_PX_PER_THIRD, scene.height / 2 / k);
      return { scene, dx: float(rng, -TOUCHPAD_PX_PER_THIRD, TOUCHPAD_PX_PER_THIRD), dy: float(rng, -maxDy, maxDy) };
    },
    300,
    ({ scene, dx, dy }) => {
      const centre = { x: scene.width / 2, y: scene.height / 2 };
      const moved = touchpadMove(centre, { dx, dy }, scene);
      near(moved.x - centre.x, (dx / 200) * (scene.width / 3), 'x travel');
      near(moved.y - centre.y, (dy / 200) * (scene.width / 3), 'y travel');
    },
  );
});

test('wand: Touchpad examples and bad input', () => {
  const scene = { width: 1920, height: 1080 };
  assert.equal(touchpadGain(1920), 3.2);
  assert.deepEqual(touchpadMove({ x: 960, y: 540 }, { dx: 200, dy: 0 }, scene), { x: 1600, y: 540 });
  assert.deepEqual(touchpadMove({ x: 1800, y: 100 }, { dx: 300, dy: -300 }, scene), { x: 1920, y: 0 });
  assert.throws(() => touchpadMove({ x: 0, y: 0 }, { dx: NaN, dy: 0 }, scene), TypeError);
  assert.throws(() => touchpadMove(null, { dx: 0, dy: 0 }, scene), TypeError);
  assert.throws(() => touchpadMove({ x: 0, y: 0 }, { dx: 0, dy: 0 }, { width: 0, height: 1 }), TypeError);
});
