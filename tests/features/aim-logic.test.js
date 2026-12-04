// The Feature_Logic_Module of `aim`: the options checked by name, the Aim_Modes
// and the arrows step. Pure logic, run in Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AIM_MODES, ARROWS, parseAimOptions, nextMode, clampToScene, arrowStep, samePoint, ARROW_BOOST, ARROW_RAMP_MS, MAX_STEP_S,
} from '../../lib/core/features/aim/index.js';

const SCENE = { width: 1920, height: 1080 };

test('aim: with no options both Aim_Modes are offered, phone first, with the crosshair drawn', () => {
  assert.deepEqual(parseAimOptions({}, SCENE), { mode: 'phone', modes: ['phone', 'arrows'], speed: 0.22 * 1920, crosshair: true });
  assert.deepEqual([...AIM_MODES], ['phone', 'arrows']);
});

test('aim: the start mode, the offered modes, the speed and the crosshair option are taken as given', () => {
  assert.deepEqual(parseAimOptions({ mode: 'arrows', speed: 300, crosshair: false }, SCENE), { mode: 'arrows', modes: ['phone', 'arrows'], speed: 300, crosshair: false });
  assert.deepEqual(parseAimOptions({ modes: ['arrows'] }, SCENE).mode, 'arrows', 'one mode is also the start mode');
  assert.deepEqual(parseAimOptions({ modes: ['arrows', 'phone'] }, SCENE).modes, ['arrows', 'phone']);
});

test('aim: a wrong option is refused with an error that names it', () => {
  const cases = [
    [{ colour: 'red' }, /unknown option "colour"/],
    [{ mode: 'mouse' }, /option mode must be "phone" or "arrows"/],
    [{ modes: [] }, /option modes must be a non-empty list/],
    [{ modes: ['phone', 'phone'] }, /option modes .* without repeats/],
    [{ modes: 'phone' }, /option modes/],
    [{ mode: 'arrows', modes: ['phone'] }, /option mode "arrows" is not one of modes/],
    [{ speed: 0 }, /option speed must be a positive number/],
    [{ speed: '200' }, /option speed/],
    [{ crosshair: 'yes' }, /option crosshair must be true or false/],
  ];
  for (const [options, message] of cases) assert.throws(() => parseAimOptions(options, SCENE), (e) => e instanceof TypeError && message.test(e.message), JSON.stringify(options));
  assert.throws(() => parseAimOptions(null, SCENE), /options must be an object/);
});

test('aim: the tool goes through the offered modes in order and comes back to the first', () => {
  assert.equal(nextMode(['phone', 'arrows'], 'phone'), 'arrows');
  assert.equal(nextMode(['phone', 'arrows'], 'arrows'), 'phone');
  assert.equal(nextMode(['arrows'], 'arrows'), 'arrows');
});

test('aim: there is one arrow per direction, each a unit step', () => {
  assert.deepEqual(ARROWS.map((a) => a.dir), ['up', 'down', 'left', 'right']);
  for (const a of ARROWS) assert.equal(Math.hypot(a.dx, a.dy), 1, a.dir);
});

test('aim: a held arrow moves the crosshair at the speed, faster after a long hold, and two arrows move along the diagonal', () => {
  const point = { x: 960, y: 540 };
  assert.deepEqual(arrowStep({ point, held: ['right'], dt: 0.01, heldMs: 0, speed: 400, scene: SCENE }), { x: 964, y: 540 });
  assert.deepEqual(arrowStep({ point, held: ['up'], dt: 0.01, heldMs: ARROW_RAMP_MS, speed: 400, scene: SCENE }), { x: 960, y: 540 - 4 * ARROW_BOOST });
  const diagonal = arrowStep({ point, held: new Set(['down', 'left']), dt: 0.01, heldMs: 0, speed: 400, scene: SCENE });
  assert.ok(Math.abs(Math.hypot(diagonal.x - 960, diagonal.y - 540) - 4) < 1e-9, 'the same speed along the diagonal');
  assert.ok(diagonal.x < 960 && diagonal.y > 540);
  assert.deepEqual(arrowStep({ point, held: ['left', 'right'], dt: 0.01, speed: 400, scene: SCENE }), point, 'opposite arrows cancel');
  assert.deepEqual(arrowStep({ point, held: [], dt: 0.01, speed: 400, scene: SCENE }), point);
});

test('aim: a stalled frame moves the crosshair one short step, and the crosshair stays on the scene', () => {
  const moved = arrowStep({ point: { x: 960, y: 540 }, held: ['right'], dt: 2, speed: 100, scene: SCENE });
  assert.equal(moved.x, 960 + 100 * MAX_STEP_S);
  assert.deepEqual(arrowStep({ point: { x: 1, y: 1 }, held: ['up', 'left'], dt: 0.05, speed: 1000, scene: SCENE }), { x: 0, y: 0 });
  assert.deepEqual(clampToScene({ x: 5000, y: -3 }, SCENE), { x: 1920, y: 0 });
});

test('aim: two Aim_Points are the same when both are null or have the same x and y', () => {
  assert.equal(samePoint(null, null), true);
  assert.equal(samePoint(null, { x: 1, y: 2 }), false);
  assert.equal(samePoint({ x: 1, y: 2 }, { x: 1, y: 2 }), true);
  assert.equal(samePoint({ x: 1, y: 2 }, { x: 1, y: 3 }), false);
});
