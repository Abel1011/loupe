// The wand gesture classifiers (Feature_Logic_Module of `wand`), through
// loadFeatureLogic. Each property builds timed sample streams that meet a
// gesture's threshold, or stay below it, and feeds them to the detector one
// sample at a time, as the lens does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, float, int, pick, bool } from '../rng.js';

const {
  createFlickDetector, createTwistDetector, createShakeDetector, rollFromHomography,
  FLICK_SPEED, FLICK_MAX_MS, TWIST_DEGREES, TWIST_MS, SHAKE_STRENGTH, SHAKE_MS,
} = await loadFeatureLogic('wand');

const RAD = Math.PI / 180;
const feed = (detector, samples) => samples.map((s) => detector.push(s)).filter(Boolean);

// ---- generators ---------------------------------------------------------------

const DIRECTIONS = { right: 0, down: 90, left: 180, up: 270 }; // scene y grows downwards

/** Aim samples: `steps` = [{ dt, speed (scene widths per second), angle (deg) }], from a start point. */
function aimPath(start, steps, sceneWidth, t0 = 1000) {
  const out = [{ t: t0, ...start }];
  let { x, y } = start;
  let t = t0;
  for (const { dt, speed, angle } of steps) {
    const d = ((speed * sceneWidth) / 1000) * dt;
    x += Math.cos(angle * RAD) * d;
    y += Math.sin(angle * RAD) * d;
    t += dt;
    out.push({ t, x, y });
  }
  return out;
}

function slowSteps(rng, n, angle = null) {
  return Array.from({ length: n }, () => ({ dt: int(rng, 10, 40), speed: float(rng, 0, FLICK_SPEED * 0.9), angle: angle ?? float(rng, 0, 360) }));
}

/** A fast swing of under FLICK_MAX_MS, near one of the four directions, between slow parts. */
function flickStream(rng) {
  const sceneWidth = int(rng, 400, 4000);
  const name = pick(rng, Object.keys(DIRECTIONS));
  const angle = DIRECTIONS[name] + float(rng, -30, 30);
  const dt = int(rng, 10, 40);
  const fast = Array.from({ length: int(rng, 1, Math.floor((FLICK_MAX_MS - 1) / dt)) }, () => ({ dt, speed: float(rng, FLICK_SPEED * 1.1, FLICK_SPEED * 4), angle }));
  const steps = [...slowSteps(rng, int(rng, 0, 5)), ...fast, ...slowSteps(rng, int(rng, 1, 5))];
  return { sceneWidth, name, samples: aimPath({ x: float(rng, 0, sceneWidth), y: float(rng, 0, sceneWidth / 2) }, steps, sceneWidth) };
}

/** Streams that must give no Flick: a steady aim, a smooth slow move, or a fast move held FLICK_MAX_MS or longer. */
function quietAimStream(rng) {
  const sceneWidth = int(rng, 400, 4000);
  const start = { x: float(rng, 0, sceneWidth), y: float(rng, 0, sceneWidth / 2) };
  const kind = pick(rng, ['steady', 'smooth', 'sustained']);
  let steps;
  if (kind === 'steady') {
    steps = Array.from({ length: int(rng, 5, 60) }, () => ({ dt: int(rng, 10, 40), speed: float(rng, 0, 0.05), angle: float(rng, 0, 360) }));
  } else if (kind === 'smooth') {
    const speed = float(rng, 0.05, FLICK_SPEED * 0.95);
    const angle = float(rng, 0, 360);
    steps = Array.from({ length: int(rng, 5, 60) }, () => ({ dt: int(rng, 10, 40), speed, angle }));
  } else {
    const dt = int(rng, 10, 40);
    const n = Math.ceil(FLICK_MAX_MS / dt) + int(rng, 0, 10);
    const speed = float(rng, FLICK_SPEED * 1.1, FLICK_SPEED * 3);
    const angle = float(rng, 0, 360);
    steps = [...slowSteps(rng, int(rng, 0, 3)), ...Array.from({ length: n }, () => ({ dt, speed, angle })), ...slowSteps(rng, int(rng, 1, 3))];
  }
  return { kind, sceneWidth, samples: aimPath(start, steps, sceneWidth) };
}

/** Roll samples (degrees, wrapped to -180..180) turning by `total` degrees over `duration` ms. */
function rollStream(rng, total, duration) {
  const start = float(rng, -180, 180);
  const out = [];
  let t = 500;
  // A still part first, then the turn, then still again.
  // At least one sample before the turn starts, so the stream holds the whole turn.
  for (let i = int(rng, 1, 4); i > 0; i--) out.push({ t: (t += int(rng, 10, 40)), angle: start });
  const t0 = t;
  for (;;) {
    t = Math.min(t0 + duration, t + int(rng, 10, 40));
    const a = start + (total * (t - t0)) / duration;
    out.push({ t, angle: ((((a + 180) % 360) + 360) % 360) - 180 });
    if (t >= t0 + duration) break;
  }
  return out;
}

/** Acceleration samples on one axis: peaks of alternating sign, `gap` ms apart, quiet in between. */
function shakeStream(rng, { peaks, strength, gap, axis }) {
  const out = [];
  let t = 200;
  let sign = bool(rng) ? 1 : -1;
  const sample = (v) => ({ t, x: 0, y: 0, z: 0, [axis]: v });
  for (let i = int(rng, 0, 3); i > 0; i--) {
    out.push(sample(float(rng, -4, 4)));
    t += 16;
  }
  for (let i = 0; i < peaks; i++) {
    out.push(sample(sign * strength()));
    const next = t + gap();
    for (t += 16; t < next; t += 16) out.push(sample(float(rng, -4, 4)));
    t = next;
    sign = -sign;
  }
  return out;
}

// ---- Property 11 ----------------------------------------------------------------

// **Validates: Requirements 10.4, 10.14**
test('wand: Property 11, a short fast swing that slows is a Flick in its direction; a steady aim, a smooth move or a long fast move is not', async () => {
  await forAll(1101, flickStream, 300, ({ sceneWidth, name, samples }) => {
    const found = feed(createFlickDetector({ sceneWidth }), samples);
    assert.equal(found.length, 1, `one Flick, got ${found.length}`);
    assert.equal(found[0].kind, 'flick');
    assert.equal(found[0].direction, name);
    assert.ok(found[0].speed > FLICK_SPEED, `speed ${found[0].speed} widths/s`);
  });
  await forAll(1102, quietAimStream, 300, ({ sceneWidth, samples }) => {
    assert.deepEqual(feed(createFlickDetector({ sceneWidth }), samples), []);
  });
});

// **Validates: Requirements 10.5, 10.14**
test('wand: Property 11, a turn of more than 45 degrees within 400 ms is a Wand_Twist in its direction; smaller or slower turns are not', async () => {
  await forAll(
    1103,
    (rng) => ({ direction: pick(rng, ['ccw', 'cw']), size: float(rng, TWIST_DEGREES + 1, 170), duration: int(rng, 20, TWIST_MS - 20), rng }),
    300,
    ({ direction, size, duration, rng }) => {
      const samples = rollStream(rng, direction === 'ccw' ? size : -size, duration);
      const found = feed(createTwistDetector(), samples);
      assert.ok(found.length >= 1, 'a Wand_Twist');
      assert.ok(found.every((g) => g.kind === 'twist' && g.direction === direction), JSON.stringify(found));
      assert.ok(Math.abs(found[0].angle) > TWIST_DEGREES);
    },
  );
  await forAll(
    1104,
    (rng) => {
      const sign = bool(rng) ? 1 : -1;
      if (bool(rng)) return { kind: 'small', total: sign * float(rng, 0, TWIST_DEGREES - 1), duration: int(rng, 20, 2000), rng };
      // Slow: any 400 ms of the turn stays under 45 degrees.
      const rate = float(rng, 0.01, (TWIST_DEGREES - 2) / (TWIST_MS + 40)); // degrees per ms
      const duration = int(rng, 500, 4000);
      return { kind: 'slow', total: sign * rate * duration, duration, rng };
    },
    300,
    ({ total, duration, rng }) => {
      assert.deepEqual(feed(createTwistDetector(), rollStream(rng, total, duration)), []);
    },
  );
});

// **Validates: Requirements 10.6, 10.14**
test('wand: Property 11, three strong reversals within 1 second are a Shake; weak, fewer or slower reversals are not', async () => {
  await forAll(
    1105,
    (rng) => ({ axis: pick(rng, ['x', 'y', 'z']), peaks: int(rng, 4, 7), rng }),
    300,
    ({ axis, peaks, rng }) => {
      const samples = shakeStream(rng, { peaks, axis, strength: () => float(rng, SHAKE_STRENGTH + 0.5, 30), gap: () => int(rng, 60, 300) });
      const found = feed(createShakeDetector(), samples);
      assert.ok(found.length >= 1, 'a Shake');
      assert.equal(found[0].kind, 'shake');
      assert.equal(found[0].axis, axis);
      assert.ok(found[0].strength > SHAKE_STRENGTH);
    },
  );
  await forAll(
    1106,
    (rng) => ({ axis: pick(rng, ['x', 'y', 'z']), kind: pick(rng, ['weak', 'few', 'slow']), rng }),
    300,
    ({ axis, kind, rng }) => {
      const options = {
        weak: { peaks: int(rng, 4, 12), strength: () => float(rng, 3, SHAKE_STRENGTH - 0.5), gap: () => int(rng, 60, 300) },
        // One smooth move (one reversal) or a move and back (two).
        few: { peaks: int(rng, 1, 3), strength: () => float(rng, SHAKE_STRENGTH + 0.5, 30), gap: () => int(rng, 60, 300) },
        // Three reversals take more than 1 second.
        slow: { peaks: int(rng, 4, 8), strength: () => float(rng, SHAKE_STRENGTH + 0.5, 30), gap: () => int(rng, SHAKE_MS / 2 + 20, 900) },
      }[kind];
      assert.deepEqual(feed(createShakeDetector(), shakeStream(rng, { axis, ...options })), []);
    },
  );
});

// ---- examples ---------------------------------------------------------------------

test('wand: examples a person can check', () => {
  // A swing to the right across half of a 1920 wide scene in 99 ms, then a stop.
  const flick = createFlickDetector({ sceneWidth: 1920 });
  const got = feed(flick, [
    { t: 0, x: 400, y: 500 }, { t: 33, x: 720, y: 505 }, { t: 66, x: 1040, y: 510 }, { t: 99, x: 1360, y: 512 }, { t: 132, x: 1362, y: 512 },
  ]);
  assert.equal(got.length, 1);
  assert.equal(got[0].direction, 'right');
  assert.ok(Math.abs(got[0].speed - (Math.hypot(960, 12) / 99) * 1000 / 1920) < 1e-9);

  // A quarter turn counter-clockwise in 300 ms, across the ±180 wrap.
  const twist = feed(createTwistDetector(), [{ t: 0, angle: 170 }, { t: 100, angle: -170 }, { t: 200, angle: -150 }, { t: 300, angle: -100 }]);
  assert.equal(twist.length, 1);
  assert.equal(twist[0].direction, 'ccw');

  // Four strong pushes back and forth on x, 150 ms apart.
  const shake = feed(createShakeDetector(), [15, -15, 15, -15].map((x, i) => ({ t: i * 150, x, y: 0, z: 0 })));
  assert.equal(shake.length, 1);
  assert.equal(shake[0].axis, 'x');

  // Roll from a Homography: a scene turned 30 degrees clockwise in the view means the phone turned 30 degrees counter-clockwise.
  const c = Math.cos(30 * RAD);
  const s = Math.sin(30 * RAD);
  assert.ok(Math.abs(rollFromHomography([c, -s, 10, s, c, 20, 0, 0, 1], { width: 1920, height: 1080 }) - 30) < 1e-9);
  assert.equal(rollFromHomography(null, { width: 1920, height: 1080 }), null);
});

test('wand: Twist from Homography roll follows the phone like the motion sensor', () => {
  const scene = { width: 1920, height: 1080 };
  const twist = createTwistDetector();
  const found = [];
  for (let i = 0; i <= 10; i++) {
    const a = -6 * i * RAD; // the scene turns counter-clockwise in the view: the phone turns clockwise
    const H = [Math.cos(a) * 0.4, -Math.sin(a) * 0.4, 400, Math.sin(a) * 0.4, Math.cos(a) * 0.4, 300, 0, 0, 1];
    const g = twist.push({ t: i * 33, angle: rollFromHomography(H, scene) });
    if (g) found.push(g);
  }
  assert.equal(found.length, 1);
  assert.equal(found[0].direction, 'cw');
});
