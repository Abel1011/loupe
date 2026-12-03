// Simulated camera frames, rendered in pure JavaScript so Node tests and the
// browser simulator feed the real detector with the same pictures.
//
// Coordinates: a pixel (i, j) covers [i, i + 1] x [j, j + 1]; its centre is at
// (i + 0.5, j + 0.5). The same rule holds for the scene picture and the camera
// picture.

import { buildMarkerFrame, markerSize } from '../markers/frame.js';
import { DICTIONARY } from '../markers/dictionary.js';
import { bitAt } from '../markers/bits.js';
import { invert3 } from '../geometry/homography.js';

function fillRect(pixels, w, h, x0, y0, x1, y1, value) {
  // Pixels whose centre lies inside [x0, x1) x [y0, y1).
  const i0 = Math.max(0, Math.ceil(x0 - 0.5));
  const i1 = Math.min(w, Math.ceil(x1 - 0.5));
  const j0 = Math.max(0, Math.ceil(y0 - 0.5));
  const j1 = Math.min(h, Math.ceil(y1 - 0.5));
  for (let j = j0; j < j1; j++) pixels.fill(value, j * w + i0, j * w + i1);
}

/**
 * Draws one marker (white quiet zone, black border, 4x4 bits) into a grayscale
 * picture. `code` is the 16-bit dictionary code; 1 bits are black.
 */
export function drawMarker(pixels, w, h, x, y, size, code) {
  const cell = size / 6;
  fillRect(pixels, w, h, x - cell, y - cell, x + size + cell, y + size + cell, 255);
  fillRect(pixels, w, h, x, y, x + size, y + size, 0);
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (!bitAt(code, r, c)) {
        const cx = x + (c + 1) * cell;
        const cy = y + (r + 1) * cell;
        fillRect(pixels, w, h, cx, cy, cx + cell, cy + cell, 255);
      }
    }
  }
}

/**
 * A grayscale scene picture with the marker frame of a block drawn on it.
 * `background` is a gray level (0-255) or a function (x, y) -> gray level.
 * Returns { pixels, width, height }.
 */
export function renderMarkerScene(sceneW, sceneH, blockIndex, background = 170) {
  const pixels = new Uint8Array(sceneW * sceneH);
  if (typeof background === 'function') {
    for (let y = 0; y < sceneH; y++) for (let x = 0; x < sceneW; x++) pixels[y * sceneW + x] = background(x, y);
  } else {
    pixels.fill(background);
  }
  for (const m of buildMarkerFrame(sceneW, sceneH, blockIndex)) {
    drawMarker(pixels, sceneW, sceneH, m.x, m.y, m.size, DICTIONARY[m.id]);
  }
  return { pixels, width: sceneW, height: sceneH, markerSize: markerSize(sceneW, sceneH) };
}

/**
 * Renders what a camera sees: the scene picture through the homography H
 * (scene -> picture), with optional occlusion rectangles in picture
 * coordinates. Each picture pixel averages samples x samples points, which
 * blurs edges the way a real camera does. Deterministic.
 *
 * occlusion: { x, y, w, h, value? } or an array of them.
 * Returns { gray, width, height }.
 */
export function renderFrame({ scenePixels, sceneW, sceneH, H, width, height, occlusion = null, outside = 60, samples = 3 }) {
  const inv = invert3(H);
  if (!inv) throw new Error('renderFrame: H is not invertible');
  const blocks = occlusion ? (Array.isArray(occlusion) ? occlusion : [occlusion]) : [];
  const gray = new Uint8Array(width * height);
  const n = samples * samples;
  const offsets = Array.from({ length: samples }, (_, k) => (k + 0.5) / samples);
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      let sum = 0;
      for (const oy of offsets) {
        const py = j + oy;
        for (const ox of offsets) {
          const px = i + ox;
          let hidden = -1;
          for (const b of blocks) {
            if (px >= b.x && px < b.x + b.w && py >= b.y && py < b.y + b.h) {
              hidden = b.value ?? 40;
              break;
            }
          }
          if (hidden >= 0) {
            sum += hidden;
            continue;
          }
          const w = inv[6] * px + inv[7] * py + inv[8];
          const X = (inv[0] * px + inv[1] * py + inv[2]) / w;
          const Y = (inv[3] * px + inv[4] * py + inv[5]) / w;
          if (w > 0 && X >= 0 && Y >= 0 && X < sceneW && Y < sceneH) {
            sum += scenePixels[Math.floor(Y) * sceneW + Math.floor(X)];
          } else {
            sum += outside;
          }
        }
      }
      gray[j * width + i] = Math.round(sum / n);
    }
  }
  return { gray, width, height };
}
