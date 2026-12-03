// Tilt_Reading of `tilt` (Feature_Logic_Module), through loadFeatureLogic.
// Gravity vectors are built from a known roll and pitch for the player's
// view of the screen, then turned into the phone's own axes for the screen
// orientation, as a phone held that way would report them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, float, pick } from '../rng.js';

const { tiltFromGravity } = await loadFeatureLogic('tilt');

const RAD = Math.PI / 180;
const ANGLES = [0, 90, 180, 270];

/** Gravity of magnitude `mag` for a known roll and pitch, as the phone reports it at that screen angle. */
function gravityFor(roll, pitch, angle, mag = 9.81) {
  const d = {
    x: -Math.sin(roll * RAD) * Math.cos(pitch * RAD) * mag,
    y: Math.cos(roll * RAD) * Math.cos(pitch * RAD) * mag,
    z: Math.sin(pitch * RAD) * mag,
  };
  if (angle === 90) return { x: d.y, y: -d.x, z: d.z };
  if (angle === 180) return { x: -d.x, y: -d.y, z: d.z };
  if (angle === 270) return { x: -d.y, y: d.x, z: d.z };
  return d;
}

const clamp90 = (v) => Math.max(-90, Math.min(90, v));

// **Validates: Requirements 17.5, 17.13**
test('tilt: Property 26, the reading is within 1 degree of the known roll and pitch', async () => {
  await forAll(
    26,
    (rng) => ({
      roll: float(rng, -80, 80),
      pitch: float(rng, -80, 80),
      angle: pick(rng, ANGLES),
      mag: float(rng, 8, 11),
      ref: rng() < 0.5 ? null : { roll: float(rng, -80, 80), pitch: float(rng, -80, 80), mag: float(rng, 8, 11) },
    }),
    300,
    ({ roll, pitch, angle, mag, ref }) => {
      const reference = ref && gravityFor(ref.roll, ref.pitch, angle, ref.mag);
      const got = tiltFromGravity(gravityFor(roll, pitch, angle, mag), angle, reference);
      const wantRoll = clamp90(roll - (ref?.roll ?? 0));
      const wantPitch = clamp90(pitch - (ref?.pitch ?? 0));
      assert.ok(Math.abs(got.roll - wantRoll) <= 1, `roll ${got.roll} for ${wantRoll}`);
      assert.ok(Math.abs(got.pitch - wantPitch) <= 1, `pitch ${got.pitch} for ${wantPitch}`);
      assert.ok(Math.abs(got.roll) <= 90 && Math.abs(got.pitch) <= 90);
    },
  );
});

test('tilt: portrait and landscape name the same angles as 0 and 90', () => {
  const g = gravityFor(20, -30, 90);
  assert.deepEqual(tiltFromGravity(g, 'landscape'), tiltFromGravity(g, 90));
  assert.deepEqual(tiltFromGravity(g, 'portrait'), tiltFromGravity(g, 0));
});

test('tilt: examples a person can check', () => {
  const near = (got, want) => assert.ok(Math.abs(got - want) < 1e-9, `${got} is not ${want}`);
  // Upright portrait phone: no roll, no pitch.
  let t = tiltFromGravity({ x: 0, y: 9.81, z: 0 }, 0);
  near(t.roll, 0);
  near(t.pitch, 0);
  // Turned clockwise by 30 degrees: roll +30.
  t = tiltFromGravity({ x: -9.81 * Math.sin(30 * RAD), y: 9.81 * Math.cos(30 * RAD), z: 0 }, 0);
  near(t.roll, 30);
  // Lying face up: pitch +90.
  near(tiltFromGravity({ x: 0, y: 0, z: 9.81 }, 0).pitch, 90);
  // Landscape (angle 90): the phone's right side up is the upright pose.
  t = tiltFromGravity({ x: 9.81, y: 0, z: 0 }, 90);
  near(t.roll, 0);
  near(t.pitch, 0);
});

test('tilt: a reading equal to the reference is zero, in any orientation', () => {
  for (const angle of ANGLES) {
    const g = gravityFor(33, -41, angle);
    const t = tiltFromGravity(g, angle, g);
    assert.equal(t.roll, 0);
    assert.equal(t.pitch, 0);
  }
});

test('tilt: bad input is refused', () => {
  assert.throws(() => tiltFromGravity(null, 0), TypeError);
  assert.throws(() => tiltFromGravity({ x: 0, y: NaN, z: 0 }, 0), TypeError);
  assert.throws(() => tiltFromGravity({ x: 0, y: 1, z: 0 }, 45), TypeError);
  assert.throws(() => tiltFromGravity({ x: 0, y: 1, z: 0 }, 0, { x: 1 }), TypeError);
});
