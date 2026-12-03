// Feature_Logic_Module of `layer3d`: the pure Phone_Pose and Gyro_Bridge code,
// reached by loadFeatureLogic('layer3d'). Runs in Node with no browser globals.
// `measure` reuses the pose code (for example viewAngleDeg for the steepest
// tracked angle).

export {
  DEFAULT_FOV_DEG, defaultFocalLength, poseFromHomography, makePose, projectionFromPose, rotationAngleDeg, poseError, viewAngleDeg,
  quaternionFromMatrix, matrixFromQuaternion, slerp, cameraCentre,
} from './pose.js';
export { HIDE_AFTER_MS, BLEND_MS, createGyroBridge, orientationMatrix, cameraFromDevice, rotationFromVector } from './gyro.js';

import { DEFAULT_FOV_DEG, defaultFocalLength } from './pose.js';

const OPTION_NAMES = ['fovDeg', 'focalLength'];

/**
 * checkOptions(options) -> { fovDeg, focalLength } (each a number or null).
 *   fovDeg       field of view across the longer side of the camera picture, degrees (10 to 170)
 *   focalLength  focal length in Detection_Picture pixels (> 0)
 * Throws for an unknown option, a value out of range, or both options at once.
 */
export function checkOptions(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('layer3d: options must be an object');
  const unknown = Object.keys(options).filter((k) => !OPTION_NAMES.includes(k));
  if (unknown.length) throw new TypeError(`layer3d: unknown option ${unknown.map((k) => `"${k}"`).join(', ')} (known: fovDeg, focalLength)`);
  const { fovDeg = null, focalLength = null } = options;
  if (fovDeg !== null && !(typeof fovDeg === 'number' && fovDeg >= 10 && fovDeg <= 170)) throw new RangeError('layer3d: fovDeg must be a number of degrees from 10 to 170');
  if (focalLength !== null && !(typeof focalLength === 'number' && Number.isFinite(focalLength) && focalLength > 0)) {
    throw new RangeError('layer3d: focalLength must be a positive number of Detection_Picture pixels');
  }
  if (fovDeg !== null && focalLength !== null) throw new TypeError('layer3d: give fovDeg or focalLength, not both');
  return { fovDeg, focalLength };
}

/**
 * resolveFocalLength({ width, height, camera, fovDeg, focalLength }) -> { f, source }
 * The Focal_Length in Detection_Picture pixels for a width x height picture:
 *   camera       the camera's own focal length in those pixels (the Simulator gives it), else
 *   focalLength  the `focalLength` option, else
 *   fovDeg       the `fovDeg` option across the longer side, else
 *   the 68 degree default across the longer side.
 * source is 'camera', 'focalLength', 'fovDeg' or 'default'.
 */
export function resolveFocalLength({ width, height, camera = null, fovDeg = null, focalLength = null } = {}) {
  if (camera > 0) return { f: camera, source: 'camera' };
  if (focalLength > 0) return { f: focalLength, source: 'focalLength' };
  if (fovDeg > 0) return { f: defaultFocalLength(width, height, fovDeg), source: 'fovDeg' };
  return { f: defaultFocalLength(width, height, DEFAULT_FOV_DEG), source: 'default' };
}
