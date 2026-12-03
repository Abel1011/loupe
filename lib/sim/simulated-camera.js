// Simulated phone camera: renders what a phone would see of the screen page,
// through a perspective the author controls, with an optional occluding hand.
// It offers the same frame source as the real camera, so the real lens code
// runs unchanged. Frames are gray.

import { renderFrame } from './frame-generator.js';
import { solveHomography } from '../core/geometry/homography.js';
import { toGray } from '../lens/camera.js';

export const DEFAULT_VIEW = Object.freeze({ x: 0, y: 0, distance: 1.25, yaw: 0, pitch: 0, roll: 0 });

/**
 * Homography from screen-picture pixels (srcW x srcH) to phone-picture
 * pixels (width x height) for a view { x, y, distance, yaw, pitch, roll }.
 * The screen is 1 unit wide; the camera looks at it from `distance` units.
 */
export function viewHomography(view, srcW, srcH, width, height) {
  const aspect = srcH / srcW;
  const f = 0.9 * Math.min(width, height) * 1.25;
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
 * createSimulatedCamera({ getScreenCanvas, doc, width, height })
 * getScreenCanvas() returns the screen page's canvas (or null while loading).
 * The phone picture defaults to 540 x 960 (portrait).
 */
export function createSimulatedCamera({ getScreenCanvas, doc, width = 540, height = 960, sourceLongSide = 960 }) {
  let view = { ...DEFAULT_VIEW };
  let occlusion = null; // { x, y, w, h } in phone-picture pixels
  let index = 0;
  const source = doc.createElement('canvas');
  const sg = source.getContext('2d', { willReadFrequently: true });
  const pictures = [doc.createElement('canvas'), doc.createElement('canvas')];
  let srcGray = null;
  return {
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    getView: () => ({ ...view }),
    setView(partial) {
      view = { ...view, ...partial };
    },
    getOcclusion: () => (occlusion ? { ...occlusion } : null),
    setOcclusion(rect) {
      occlusion = rect ? { ...rect } : null;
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
      const picture = pictures[index % 2];
      if (picture.width !== width || picture.height !== height) {
        picture.width = width;
        picture.height = height;
      }
      const pg = picture.getContext('2d');
      const img = pg.createImageData(width, height);
      for (let i = 0, j = 0; i < frame.gray.length; i++, j += 4) {
        const v = frame.gray[i];
        img.data[j] = v;
        img.data[j + 1] = v;
        img.data[j + 2] = v;
        img.data[j + 3] = 255;
      }
      pg.putImageData(img, 0, 0);
      return { index: index++, picture, gray: frame.gray, width, height };
    },
  };
}
