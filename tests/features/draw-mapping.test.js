// Property 9: Drawing maps touches under the finger.
// **Validates: Requirements 9.2, 9.3**
//
// The pure logic of `draw` is reached through loadFeatureLogic, the way an app
// author reaches Feature logic from tests. Homographies come from the seeded
// generator; zoomed and frozen views are built the way the lens builds them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic, mapPoint, solveHomography, DEFAULT_SCENE } from '../../lib/index.js';
import { forAll, float, bool, homography } from '../rng.js';

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW = { width: 960, height: 540 };
const draw = await loadFeatureLogic('draw');

const multiply = (a, b) => {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) out[r * 3 + c] = a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c];
  return out;
};
/** Zoom by z about a CSS point, as the lens view does. */
const zoomAbout = (z, c) => [z, 0, c.x * (1 - z), 0, z, c.y * (1 - z), 0, 0, 1];

/** A view of the scene: the live Homography, maybe zoomed, maybe a frozen one from another moment. */
function viewOf(rng) {
  const make = () => homography(rng, { sceneW: W, sceneH: H, width: VIEW.width, height: VIEW.height, solve: solveHomography }).H;
  const live = make();
  const frozen = bool(rng, 0.3) ? make() : null;
  const zoom = bool(rng, 0.5) ? float(rng, 1, 6) : 1;
  const center = { x: float(rng, 0, VIEW.width), y: float(rng, 0, VIEW.height) };
  const base = frozen ?? live;
  const Hcss = zoom === 1 ? base : multiply(zoomAbout(zoom, center), base);
  const touches = Array.from({ length: 8 }, () => ({ x: float(rng, 0, VIEW.width), y: float(rng, 0, VIEW.height) }));
  return { Hcss, touches, zoom, frozen: Boolean(frozen) };
}

test('a touch maps to the scene point drawn under the finger, zoomed and frozen views included', async () => {
  await forAll(9001, viewOf, 300, ({ Hcss, touches }) => {
    for (const touch of touches) {
      const p = draw.touchToScene(Hcss, touch);
      assert.ok(p, 'a scene point');
      const back = mapPoint(Hcss, p);
      assert.ok(Math.hypot(back.x - touch.x, back.y - touch.y) < 1e-6, 'maps back onto the touch');
      // The Stroke point is rounded to 0.1 units; it still lands within 1 CSS px of the finger.
      const sent = { x: draw.roundUnits(p.x), y: draw.roundUnits(p.y) };
      const shown = mapPoint(Hcss, sent);
      const miss = Math.hypot(shown.x - touch.x, shown.y - touch.y);
      assert.ok(miss <= 1, `the rounded point is ${miss.toFixed(3)} CSS px from the finger`);
    }
  });
});

test('without a Homography, or with one that cannot be inverted, a touch has no scene point', () => {
  assert.equal(draw.touchToScene(null, { x: 10, y: 10 }), null);
  assert.equal(draw.touchToScene([0, 0, 0, 0, 0, 0, 0, 0, 0], { x: 10, y: 10 }), null);
  assert.equal(draw.touchToScene([1, 0, 0, 0, 1, 0, 0, 0, 1], { x: NaN, y: 1 }), null);
});

test('points are added only while the camera tracks the screen or a frozen frame that did', () => {
  const live = { frozen: false, frozenTracked: false };
  assert.equal(draw.canAddPoints({ tracking: true, view: live }), true);
  assert.equal(draw.canAddPoints({ tracking: false, view: live }), false, 'Tracking_Lost, Frozen_View off');
  assert.equal(draw.canAddPoints({ tracking: false, view: { frozen: true, frozenTracked: true } }), true, 'Frozen_View of a tracked frame');
  assert.equal(draw.canAddPoints({ tracking: true, view: { frozen: true, frozenTracked: false } }), false, 'Frozen_View of a frame without the screen');
});
