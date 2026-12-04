// Wand Gyro_Bridge: keeps the Wand_Pointer moving with the phone's rotation
// while the camera does not see the screen. Pure: runs in Node with no
// browser globals.
//
// While the camera sees the screen, each Homography calibrates the bridge: it
// keeps that Homography (scene -> lens CSS px), the camera's focal length and
// principal point in CSS px, and the phone's orientation at that moment. When
// the screen is lost the phone is taken to turn about its camera, not to walk
// (a wrist that glances away), so the view moves by the rotation-only
// Homography K Mᵀ K⁻¹, where M turns the camera's directions now into those of
// the calibration. The Wand_Pointer is where the view centre's ray meets the
// screen's plane, for up to GYRO_MAX_MS after the last calibration.
//
// Readings and axes are those of the layer3d Gyro_Bridge
// (lib/core/features/layer3d/gyro.js), whose helpers this reuses: orientation
// readings when one came after the calibration, else the integrated rotation
// rates. When the pointer's source switches between camera and gyroscope the
// two may disagree a little, so the pointer slides to the new one over
// SLIDE_MS instead of jumping.

import { orientationMatrix, cameraFromDevice, rotationFromVector } from '../layer3d/gyro.js';
import { mul3, transpose3 } from '../layer3d/pose.js';
import { resolveFocalLength } from '../layer3d/index.js';
import { invert3, multiply3, mapPoint, homogeneousW } from '../../geometry/homography.js';

/** The gyroscope carries the Wand_Pointer this long after the camera last saw the screen (ms). */
export const GYRO_MAX_MS = 60000;
/** A switch between camera and gyroscope slides the Wand_Pointer over this long (ms). */
export const SLIDE_MS = 300;
/** Rotation readings older than this do not count: the sensor has stopped (ms). */
export const READING_FRESH_MS = 500;
/** A bridged Wand_Pointer further than this many scene widths from the scene centre is pulled back along its direction. */
export const FAR_SCENES = 20;

const RAD = Math.PI / 180;
const IDENTITY = Object.freeze([1, 0, 0, 0, 1, 0, 0, 0, 1]);
const finite = (...values) => values.every((v) => typeof v === 'number' && Number.isFinite(v));
const isMatrix = (m) => Array.isArray(m) && m.length === 9 && m.every((v) => finite(v));

/**
 * cssCamera({ Hdetection, Hcss, width, height, f }) -> { f, cx, cy } or null
 * The camera's focal length and principal point in lens CSS px, from the
 * Homography pair the lens gives to onHomography: Hcss is Hdetection followed
 * by a scale and shift into CSS px. `f` is the focal length in
 * Detection_Picture px; without it the layer3d default field of view is used.
 */
export function cssCamera({ Hdetection, Hcss, width, height, f = null } = {}) {
  if (!isMatrix(Hdetection) || !isMatrix(Hcss) || !(width > 0) || !(height > 0)) return null;
  const inv = invert3(Hdetection);
  if (!inv) return null;
  const toCss = multiply3(Hcss, inv);
  if (!finite(toCss[8]) || Math.abs(toCss[8]) < 1e-12) return null;
  const scale = (Math.abs(toCss[0]) + Math.abs(toCss[4])) / 2 / Math.abs(toCss[8]);
  const centre = mapPoint(toCss, { x: width / 2, y: height / 2 });
  const focal = f > 0 ? f : resolveFocalLength({ width, height }).f;
  if (!finite(scale, centre.x, centre.y) || scale <= 0) return null;
  return { f: focal * scale, cx: centre.x, cy: centre.y };
}

/**
 * createPointerBridge({ scene, maxGyroMs, slideMs, freshMs, screenAngle }) -> bridge
 *   calibrate({ H, camera }, time)  the camera sees the screen: H is the
 *                                   Homography scene -> lens CSS px, camera
 *                                   is { f, cx, cy } from cssCamera
 *   orientation(reading, time)      a { alpha, beta, gamma } reading in degrees
 *   motion(reading, time)           a { rotationRate: { alpha, beta, gamma }, interval } reading (deg/s, ms)
 *   setScreenAngle(a)               the screen orientation, 0, 90, 180 or 270
 *   update(aim, centre, time) -> { mode, pointer, H, gyroMs }
 *     aim      the camera's Aim_Point in scene units, or null when the camera
 *              does not see the screen
 *     centre   the view centre in lens CSS px (what the wand points with)
 *     mode     'camera'  the camera's Aim_Point
 *              'gyro'    the Aim_Point turned by the phone's rotation since
 *                        the last calibration
 *              'none'    no Wand_Pointer: no calibration, no fresh rotation
 *                        readings, more than maxGyroMs without the camera, or
 *                        the phone points away from the screen's plane
 *     pointer  the Wand_Pointer { x, y } in scene units (it may lie outside
 *              the scene), sliding for slideMs after a switch, or null
 *     H        the Homography scene -> lens CSS px of the view now, or null
 *     gyroMs   time on the gyroscope (0 unless mode is 'gyro')
 *   clearPointer()   forgets the Wand_Pointer shown last, so the next one
 *                    does not slide (the wand was turned off)
 *   reset()          forgets the calibration and every reading
 *   hasReadings      true while rotation readings keep coming (as of the last update)
 * Times are in ms on one clock (the lens uses its frame time).
 */
export function createPointerBridge({ scene, maxGyroMs = GYRO_MAX_MS, slideMs = SLIDE_MS, freshMs = READING_FRESH_MS, screenAngle = 0 } = {}) {
  if (!scene || !finite(scene.width, scene.height) || scene.width <= 0 || scene.height <= 0) {
    throw new TypeError('createPointerBridge: scene must have a positive width and height');
  }
  const sceneCentre = { x: scene.width / 2, y: scene.height / 2 };
  let calibration = null; // { H, camera, front, time }
  let anchor = null; // device-to-Earth rotation at the calibration
  let latest = null; // latest orientation reading as a matrix
  let latestAfterAnchor = false;
  let integrated = IDENTITY.slice(); // device rotation since the calibration, from the rates
  let rateCount = 0;
  let readAt = null; // time of the last rotation reading
  let fresh = false;
  let angle = 0;
  let mode = 'none';
  let shown = null; // the Wand_Pointer given last
  let slide = null; // { from, start }

  const setScreenAngle = (a) => {
    angle = a === 90 || a === 180 || a === 270 ? a : 0;
  };
  setScreenAngle(screenAngle);

  // The device's rotation since the calibration, in device axes.
  function relative() {
    if (anchor && latestAfterAnchor && latest) return mul3(transpose3(anchor), latest);
    if (rateCount > 0) return integrated;
    return IDENTITY;
  }

  // The view now: K Mᵀ K⁻¹ H, with M = C D C turning camera directions now into those at the calibration.
  function viewHomography() {
    const { f, cx, cy } = calibration.camera;
    const C = cameraFromDevice(angle);
    const M = mul3(C, mul3(relative(), C));
    const K = [f, 0, cx, 0, f, cy, 0, 0, 1];
    const Kinv = [1 / f, 0, -cx / f, 0, 1 / f, -cy / f, 0, 0, 1];
    return multiply3(mul3(K, mul3(transpose3(M), Kinv)), calibration.H);
  }

  // Where the view centre's ray meets the screen's plane, or null when it points away from it.
  function aimThrough(H, centre) {
    const inv = invert3(H);
    if (!inv) return null;
    const p = mapPoint(inv, centre);
    if (!finite(p.x, p.y)) return null;
    // Points in front of the camera keep the sign of w the screen had at the calibration.
    if (Math.sign(homogeneousW(H, p)) !== calibration.front) return null;
    const dx = p.x - sceneCentre.x;
    const dy = p.y - sceneCentre.y;
    const far = FAR_SCENES * scene.width;
    const d = Math.hypot(dx, dy);
    if (d <= far) return p;
    return { x: sceneCentre.x + (dx / d) * far, y: sceneCentre.y + (dy / d) * far };
  }

  return {
    calibrate(view, time) {
      if (!view || !isMatrix(view.H) || !view.camera || !finite(view.camera.f, view.camera.cx, view.camera.cy, time) || view.camera.f <= 0) return false;
      calibration = { H: view.H.slice(), camera: { ...view.camera }, front: Math.sign(homogeneousW(view.H, sceneCentre)) || 1, time };
      anchor = latest;
      latestAfterAnchor = false;
      integrated = IDENTITY.slice();
      rateCount = 0;
      return true;
    },
    orientation(reading, time) {
      const M = orientationMatrix(reading ?? {});
      if (!M || !finite(time)) return;
      readAt = time;
      latest = M;
      if (!anchor && calibration) {
        // The first reading after a calibration without one: the phone has not turned since.
        anchor = M;
        latestAfterAnchor = false;
      } else {
        latestAfterAnchor = Boolean(anchor);
      }
    },
    motion(reading, time) {
      const r = reading?.rotationRate;
      if (!r || !finite(r.alpha, r.beta, r.gamma, time)) return;
      readAt = time;
      const dt = reading.interval > 0 ? reading.interval / 1000 : 0;
      if (!dt) return;
      integrated = mul3(integrated, rotationFromVector([r.beta * RAD * dt, r.gamma * RAD * dt, r.alpha * RAD * dt]));
      rateCount++;
    },
    setScreenAngle,
    update(aim, centre, time) {
      fresh = readAt !== null && time - readAt <= freshMs;
      let next = null;
      let nextMode = 'none';
      let H = null;
      let gyroMs = 0;
      if (aim && finite(aim.x, aim.y)) {
        next = { x: aim.x, y: aim.y };
        nextMode = 'camera';
        H = calibration ? calibration.H.slice() : null;
      } else if (calibration && fresh && time - calibration.time <= maxGyroMs && centre && finite(centre.x, centre.y)) {
        H = viewHomography();
        next = aimThrough(H, centre);
        if (next) {
          nextMode = 'gyro';
          gyroMs = Math.max(0, time - calibration.time);
        }
      }
      if (nextMode !== mode) {
        slide = mode !== 'none' && nextMode !== 'none' && shown ? { from: shown, start: time } : null;
        mode = nextMode;
      }
      if (!next) {
        shown = null;
        slide = null;
        return { mode, pointer: null, H, gyroMs };
      }
      let p = next;
      if (slide) {
        const k = (time - slide.start) / slideMs;
        if (k >= 1 || !(slideMs > 0)) slide = null;
        else {
          const e = Math.max(0, k) * Math.max(0, k) * (3 - 2 * Math.max(0, k)); // smoothstep: starts and ends gently
          p = { x: slide.from.x + (next.x - slide.from.x) * e, y: slide.from.y + (next.y - slide.from.y) * e };
        }
      }
      shown = p;
      return { mode, pointer: { ...p }, H, gyroMs };
    },
    clearPointer() {
      mode = 'none';
      shown = null;
      slide = null;
    },
    reset() {
      calibration = null;
      anchor = null;
      latest = null;
      latestAfterAnchor = false;
      integrated = IDENTITY.slice();
      rateCount = 0;
      readAt = null;
      fresh = false;
      mode = 'none';
      shown = null;
      slide = null;
    },
    get hasReadings() {
      return fresh;
    },
  };
}
