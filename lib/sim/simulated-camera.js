// Simulated phone camera: renders what a phone would see of the screen page,
// through a perspective the author controls, with an optional occluding hand.
// It offers the same frame source as the real camera, so the real lens code
// runs unchanged. Frames are gray.

import { renderFrame } from './frame-generator.js';
import { solveHomography, invert3, mapPoint, homogeneousW, multiply3 } from '../core/geometry/homography.js';
import { toGray } from '../lens/camera.js';
import { simFocalLength, viewRotation, truePose as computeTruePose } from '../core/sim/true-pose.js';

const KEPT_POSES = 16; // True_Poses kept for the most recent frames

export const DEFAULT_VIEW = Object.freeze({ x: 0, y: 0, distance: 1.25, yaw: 0, pitch: 0, roll: 0 });

/**
 * Pose presets of the Simulator's buttons:
 * facing the screen, close to its top-left corner, at a steep angle, and far.
 */
export const VIEW_PRESETS = Object.freeze({
  front: Object.freeze({ ...DEFAULT_VIEW }),
  corner: Object.freeze({ x: -0.36, y: -0.26, distance: 0.35, yaw: 0.2, pitch: -0.15, roll: 0.3 }),
  steep: Object.freeze({ x: 0, y: 0, distance: 1.25, yaw: 1, pitch: 0.17, roll: 0.1 }),
  far: Object.freeze({ ...DEFAULT_VIEW, distance: 2.6 }),
});

/**
 * The view after a hand turns the phone about its own camera, the way a wrist
 * does (the view controls turn the screen about its centre instead):
 *   up         radians about the camera's x axis; positive aims higher
 *   right      radians about the camera's y axis; positive aims further right
 *   clockwise  radians about the view axis; positive turns the phone clockwise
 *              as the player sees its display
 */
export function turnInPlace(view, { up = 0, right = 0, clockwise = 0 } = {}) {
  // The camera turns by Q, so a screen point R p + t lands at Q (R p + t).
  const R = viewRotation(view);
  const Q = multiply3(rotZ(-clockwise), multiply3(rotY(-right), rotX(-up)));
  const M = multiply3(Q, R);
  const t = [-view.x, -view.y, view.distance];
  const qt = [0, 1, 2].map((r) => Q[r * 3] * t[0] + Q[r * 3 + 1] * t[1] + Q[r * 3 + 2] * t[2]);
  // M = Rz(roll) Rx(pitch) Ry(yaw): its last row is (-cos p sin y, sin p, cos p cos y).
  return {
    ...view,
    x: -qt[0],
    y: -qt[1],
    distance: qt[2],
    yaw: Math.atan2(-M[6], M[8]),
    pitch: Math.asin(Math.max(-1, Math.min(1, M[7]))),
    roll: Math.atan2(-M[1], M[4]),
  };
}

/**
 * A hand's small, slow tremor added to a view at `time` (ms): a few
 * thousandths of a screen width and about a degree (the Simulator's
 * "Hand shake" box).
 */
export function handTremor(view, time) {
  const s = (rate, phase) => Math.sin((time / 1000) * rate + phase);
  return {
    ...view,
    x: view.x + 0.006 * (s(1.3, 0) + 0.5 * s(3.1, 1)),
    y: view.y + 0.006 * (s(1.7, 2) + 0.5 * s(2.9, 3)),
    yaw: view.yaw + 0.012 * s(0.9, 4),
    pitch: view.pitch + 0.012 * s(1.1, 5),
    roll: view.roll + 0.02 * s(0.7, 6),
  };
}

/**
 * Where the phone picture (width x height) falls on the screen picture
 * (srcW x srcH) for a view: its four corners in screen-picture pixels,
 * clockwise from the top left, or null when part of the picture looks past
 * the plane of the screen. The Simulator draws it over the screen.
 */
export function viewOutline(view, srcW, srcH, width, height) {
  const H = viewHomography(view, srcW, srcH, width, height);
  const back = H && invert3(H);
  if (!back) return null;
  const corners = [[0, 0], [width, 0], [width, height], [0, height]].map(([x, y]) => ({ x, y }));
  const signs = corners.map((p) => Math.sign(homogeneousW(back, p)));
  if (!signs.every((s) => s !== 0 && s === signs[0])) return null;
  return corners.map((p) => mapPoint(back, p));
}

function rotX(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [1, 0, 0, 0, c, -s, 0, s, c];
}

function rotY(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, 0, s, 0, 1, 0, -s, 0, c];
}

function rotZ(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

/**
 * Homography from screen-picture pixels (srcW x srcH) to phone-picture
 * pixels (width x height) for a view { x, y, distance, yaw, pitch, roll }.
 * The screen is 1 unit wide; the camera looks at it from `distance` units.
 */
export function viewHomography(view, srcW, srcH, width, height) {
  const aspect = srcH / srcW;
  const f = simFocalLength(width, height);
  const { yaw, pitch, roll } = view;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const project = (u, v) => {
    // Screen point in world units, centred on the screen.
    let X = u - 0.5;
    let Y = (v - 0.5) * aspect;
    let Z = 0;
    // Yaw about Y, then pitch about X, then roll about the view axis.
    [X, Z] = [X * cy + Z * sy, -X * sy + Z * cy];
    [Y, Z] = [Y * cp - Z * sp, Y * sp + Z * cp];
    [X, Y] = [X * cr - Y * sr, X * sr + Y * cr];
    X -= view.x;
    Y -= view.y;
    Z += view.distance;
    return { x: width / 2 + (f * X) / Z, y: height / 2 + (f * Y) / Z };
  };
  const pairs = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([u, v]) => ({ from: { x: u * srcW, y: v * srcH }, to: project(u, v) }));
  const result = solveHomography(pairs);
  return result.ok ? result.H : null;
}

/**
 * createSimulatedCamera({ getScreenCanvas, getSceneGeometry, doc, width, height })
 * getScreenCanvas() returns the screen page's canvas (or null while loading).
 * getSceneGeometry(canvas) optionally returns where the scene sits in that
 * canvas: { width, height, scale, offsetX, offsetY } (scene units to canvas
 * pixels: x = offsetX + scale * u), so each frame's True_Pose carries the
 * scene Homography. The phone picture defaults to 540 x 960 (portrait);
 * setSize(width, height) turns it, for example to 960 x 540 (landscape).
 *
 * Frame filters (addFilter) change every frame before it is handed out, so
 * the lens analyses and shows the changed picture. A filter gets
 * { gray, width, height, index, view, truePose } and either changes `gray` in
 * place or returns a new Uint8Array of the same length.
 */
export function createSimulatedCamera({ getScreenCanvas, getSceneGeometry = null, doc, width = 540, height = 960, sourceLongSide = 960 }) {
  let view = { ...DEFAULT_VIEW };
  let occlusion = null; // { x, y, w, h } in phone-picture pixels
  let index = 0;
  const source = doc.createElement('canvas');
  const sg = source.getContext('2d', { willReadFrequently: true });
  const pictures = [doc.createElement('canvas'), doc.createElement('canvas')];
  let srcGray = null;
  let filters = [];
  const poses = new Map(); // frame index -> True_Pose
  let latestPose = null;

  const sceneOf = (screen, sw, sh) => {
    if (typeof getSceneGeometry !== 'function') return null;
    let g = null;
    try {
      g = getSceneGeometry(screen);
    } catch {
      g = null;
    }
    if (!g || !(g.width > 0 && g.height > 0 && g.scale > 0) || !Number.isFinite(g.offsetX) || !Number.isFinite(g.offsetY)) return null;
    const kx = sw / screen.width;
    const ky = sh / screen.height;
    return { width: g.width, height: g.height, toSource: { sx: g.scale * kx, sy: g.scale * ky, ox: g.offsetX * kx, oy: g.offsetY * ky } };
  };

  const applyFilters = (gray, info) => {
    let out = gray;
    for (const fn of filters) {
      try {
        const next = fn({ ...info, gray: out });
        if (next instanceof Uint8Array && next.length === out.length) out = next;
      } catch (error) {
        console.error('Loupe simulator: a frame filter failed', error);
      }
    }
    return out;
  };

  return {
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    /** Changes the phone picture's size, as a phone turned to landscape (960 x 540) or back (540 x 960); from the next frame on. */
    setSize(w, h) {
      if (!(Number.isInteger(w) && w > 0 && Number.isInteger(h) && h > 0)) throw new TypeError('setSize needs two positive integers');
      width = w;
      height = h;
    },
    getView: () => ({ ...view }),
    setView(partial) {
      view = { ...view, ...partial };
    },
    getOcclusion: () => (occlusion ? { ...occlusion } : null),
    setOcclusion(rect) {
      occlusion = rect ? { ...rect } : null;
    },
    /** Adds a frame filter (see above); returns remove(). Filters run in the order they were added. */
    addFilter(fn) {
      if (typeof fn !== 'function') throw new TypeError('addFilter needs a function');
      const entry = (info) => fn(info);
      filters = [...filters, entry];
      return () => {
        filters = filters.filter((f) => f !== entry);
      };
    },
    get filterCount() {
      return filters.length;
    },
    /** True_Pose of the frame with this index (one of the recent frames), or of the latest frame. */
    truePose(frameIndex) {
      if (frameIndex === undefined || frameIndex === null) return latestPose;
      return poses.get(frameIndex) ?? null;
    },
    grab() {
      const screen = getScreenCanvas();
      if (!screen || !screen.width || !screen.height) return null;
      const scale = sourceLongSide / Math.max(screen.width, screen.height);
      const sw = Math.max(1, Math.round(screen.width * scale));
      const sh = Math.max(1, Math.round(screen.height * scale));
      if (source.width !== sw || source.height !== sh) {
        source.width = sw;
        source.height = sh;
      }
      sg.drawImage(screen, 0, 0, sw, sh);
      const rgba = sg.getImageData(0, 0, sw, sh).data;
      if (!srcGray || srcGray.length !== sw * sh) srcGray = new Uint8Array(sw * sh);
      toGray(rgba, srcGray);
      const H = viewHomography(view, sw, sh, width, height);
      if (!H) return null;
      const frame = renderFrame({ scenePixels: srcGray, sceneW: sw, sceneH: sh, H, width, height, occlusion, outside: 70, samples: 2 });
      const pose = computeTruePose(view, { width, height, sourceW: sw, sourceH: sh, scene: sceneOf(screen, sw, sh) });
      if (pose) pose.index = index;
      poses.set(index, pose);
      if (poses.size > KEPT_POSES) poses.delete(poses.keys().next().value);
      latestPose = pose;
      const gray = filters.length ? applyFilters(frame.gray, { width, height, index, view: { ...view }, truePose: pose }) : frame.gray;
      const picture = pictures[index % 2];
      if (picture.width !== width || picture.height !== height) {
        picture.width = width;
        picture.height = height;
      }
      const pg = picture.getContext('2d');
      const img = pg.createImageData(width, height);
      for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
        const v = gray[i];
        img.data[j] = v;
        img.data[j + 1] = v;
        img.data[j + 2] = v;
        img.data[j + 3] = 255;
      }
      pg.putImageData(img, 0, 0);
      return { index: index++, picture, gray, width, height, truePose: pose };
    },
  };
}
