// Feature_Logic_Module of `tilt`: the Tilt_Reading from gravity, pure and
// runnable in Node.
//
// Gravity is the accelerationIncludingGravity of the phone in device axes
// (x right, y up the display, z out of the display), as a phone at rest
// reports it: the reading points up, so an upright portrait phone gives
// (0, 9.81, 0) and a phone lying face up gives (0, 0, 9.81).
//
// Seen from the player holding the phone with the display facing them:
//   roll   steering-wheel turn about the axis out of the display; turning
//          the phone clockwise is positive.
//   pitch  forward lean; the top of the phone moving away from the player
//          (the display turning up) is positive.
// For display-frame gravity (x', y', z) the two are
//   roll  = atan2(-x', y'),   pitch = atan2(z, hypot(x', y')),
// that is, g = G * (-sin(roll) cos(pitch), cos(roll) cos(pitch), sin(pitch)).
// Both are clamped to -90..90 degrees.

/** Display angles the phone can be held at, as screen.orientation.angle reports them. */
export const SCREEN_ANGLES = Object.freeze([0, 90, 180, 270]);

const DEG = 180 / Math.PI;

/**
 * The screen angle (0, 90, 180 or 270) for an orientation given as one of
 * those numbers or as 'portrait' (0) or 'landscape' (90). Anything else
 * throws a TypeError.
 */
export function screenAngleOf(orientation) {
  if (orientation === 'portrait') return 0;
  if (orientation === 'landscape') return 90;
  if (SCREEN_ANGLES.includes(orientation)) return orientation;
  throw new TypeError('tilt: orientation must be 0, 90, 180, 270, "portrait" or "landscape"');
}

function isGravity(g) {
  return Boolean(g) && [g.x, g.y, g.z].every((v) => typeof v === 'number' && Number.isFinite(v));
}

/** Gravity in the axes of the display as the player sees it (x right, y up), for a screen angle. */
export function displayGravity(g, orientation = 0) {
  const angle = screenAngleOf(orientation);
  if (angle === 90) return { x: -g.y, y: g.x, z: g.z };
  if (angle === 180) return { x: -g.x, y: -g.y, z: g.z };
  if (angle === 270) return { x: g.y, y: -g.x, z: g.z };
  return { x: g.x, y: g.y, z: g.z };
}

const clamp90 = (v) => Math.max(-90, Math.min(90, v));

/** Roll and pitch of one gravity vector in the display frame, in degrees, with no reference. */
function absolute(g) {
  const flat = Math.hypot(g.x, g.y);
  if (flat === 0 && g.z === 0) return { roll: 0, pitch: 0 };
  return { roll: flat === 0 ? 0 : Math.atan2(-g.x, g.y) * DEG, pitch: Math.atan2(g.z, flat) * DEG };
}

/**
 * tiltFromGravity(g, orientation, reference) -> { roll, pitch }
 *   g            gravity { x, y, z } in device axes (any magnitude above 0)
 *   orientation  0 | 90 | 180 | 270, or 'portrait' | 'landscape' (default 0)
 *   reference    gravity { x, y, z } at the calibration, or null for none
 * Returns the roll and pitch in degrees, each from -90 to 90, of the phone
 * for that screen orientation, relative to the reference when given (the
 * reference is read for the same orientation). Without a reference the
 * result is relative to an upright phone. Throws a TypeError for a gravity
 * that is not three finite numbers.
 */
export function tiltFromGravity(g, orientation = 0, reference = null) {
  if (!isGravity(g)) throw new TypeError('tilt: gravity must be { x, y, z } of finite numbers');
  if (reference != null && !isGravity(reference)) throw new TypeError('tilt: reference must be { x, y, z } of finite numbers or null');
  const now = absolute(displayGravity(g, orientation));
  if (reference == null) return { roll: clamp90(now.roll), pitch: clamp90(now.pitch) };
  const base = absolute(displayGravity(reference, orientation));
  return { roll: clamp90(now.roll - base.roll), pitch: clamp90(now.pitch - base.pitch) };
}
