// Feature: loupe-features, thumb layout. Pure logic, reached through
// loadFeatureLogic('thumb'), the way an author tests a Feature's logic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, int, pick } from '../rng.js';

const { thumbLayout } = await loadFeatureLogic('thumb');
const EPS = 1e-6;

const centre = (b) => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 });
const overlap = (a, b) => a.left < b.left + b.width - EPS && b.left < a.left + a.width - EPS && a.top < b.top + b.height - EPS && b.top < a.top + a.height - EPS;
const inside = (b, w, h) => b.left >= -EPS && b.top >= -EPS && b.left + b.width <= w + EPS && b.top + b.height <= h + EPS;

/** Phone-like views: portrait or landscape, with 0 to 9 buttons and 0 to 8 tools. */
function scenario(rng) {
  const portrait = rng() < 0.5;
  return {
    viewW: portrait ? int(rng, 360, 520) : int(rng, 640, 1100),
    viewH: portrait ? int(rng, 560, 1000) : int(rng, 360, 600),
    holdingSide: pick(rng, ['left', 'right']),
    buttonCount: int(rng, 0, 9),
    toolCount: int(rng, 0, 8),
  };
}

test('Feature: loupe-features, Property 13: Thumb layout keeps buttons reachable, large enough and non-overlapping', async () => {
  // **Validates: Requirements 11.1, 11.2, 11.3, 11.9**
  await forAll(1313, scenario, 300, (s) => {
    const { big, arcs, tools } = thumbLayout(s);
    const edgeDistance = (b) => (s.holdingSide === 'right' ? s.viewW - centre(b).x : centre(b).x);

    // 11.1: the Big_Button's centre is in the lowest 25% and within 30% of the width from its edge.
    assert.ok(centre(big).y >= 0.75 * s.viewH - EPS, 'big button in the lowest quarter');
    assert.ok(edgeDistance(big) <= 0.3 * s.viewW + EPS, 'big button near the holding edge');
    // 11.2
    assert.ok(big.width >= 72 && big.height >= 72);
    assert.ok(inside(big, s.viewW, s.viewH));

    // 11.3: one Arc_Button per extra button, each at least 48 x 48, in view, none overlapping.
    assert.equal(arcs.length, Math.max(s.buttonCount - 1, 0));
    for (const a of arcs) {
      assert.ok(a.width >= 48 && a.height >= 48);
      assert.ok(inside(a, s.viewW, s.viewH), 'arc button in view');
      assert.equal(overlap(a, big), false, 'arc button clear of the big button');
    }
    for (let i = 0; i < arcs.length; i++) {
      for (let j = i + 1; j < arcs.length; j++) assert.equal(overlap(arcs[i], arcs[j]), false, `arc buttons ${i} and ${j}`);
    }

    // 11.4: the Tool_Column runs along the holding edge, above the buttons, clear of them.
    assert.equal(tools.length, s.toolCount);
    const buttons = s.buttonCount > 0 ? [big, ...arcs] : [];
    for (const t of tools) {
      assert.ok(t.width >= 48 && t.height >= 48);
      assert.ok(inside(t, s.viewW, s.viewH), 'tool in view');
      for (const b of buttons) assert.equal(overlap(t, b), false, 'tool clear of the buttons');
    }
    for (let i = 0; i < tools.length; i++) {
      for (let j = i + 1; j < tools.length; j++) assert.equal(overlap(tools[i], tools[j]), false, `tools ${i} and ${j}`);
    }
    if (tools.length) assert.ok(edgeDistance(tools[0]) <= 0.3 * s.viewW, 'the column starts at the holding edge');

    // 11.6: the other hand is the mirror image.
    const other = thumbLayout({ ...s, holdingSide: s.holdingSide === 'left' ? 'right' : 'left' });
    const mirror = (b) => ({ ...b, left: s.viewW - b.left - b.width });
    const same = (a, b) => ['left', 'top', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) < 1e-6);
    assert.ok(same(other.big, mirror(big)));
    arcs.forEach((a, i) => assert.ok(same(other.arcs[i], mirror(a))));
    tools.forEach((t, i) => assert.ok(same(other.tools[i], mirror(t))));
  });
});

test('thumbLayout: examples on a 400 x 800 phone', () => {
  const right = thumbLayout({ viewW: 400, viewH: 800, holdingSide: 'right', buttonCount: 3, toolCount: 2 });
  assert.ok(right.big.left > 200, 'right hand: big button on the right half');
  assert.equal(right.arcs.length, 2);
  const left = thumbLayout({ viewW: 400, viewH: 800, holdingSide: 'left', buttonCount: 3, toolCount: 2 });
  assert.ok(left.big.left < 200, 'left hand: big button on the left half');
  assert.throws(() => thumbLayout({ viewW: 0, viewH: 800 }), RangeError);
  assert.throws(() => thumbLayout({ viewW: 400, viewH: 800, holdingSide: 'up' }), RangeError);
});
