// Logic of the `sharp` Feature that runs in Node: the Sharp_Copy constants,
// its pixel size, and the versioned parts and scene change check shared with
// `picture-tracking` (lib/core/features/parts.js). Pure: no browser globals.
//
// Every Sharp_Copy is 1600 px on its longer side, JPEG at quality 0.82, split
// into as many parts as it needs. There is no part cap and no lower-quality
// fallback.

export { splitParts, joinParts, createPartCollector, staleKeys, sceneHash, sceneChanged } from '../parts.js';

/** Pixels on the longer side of every Sharp_Copy. */
export const SHARP_LONG_SIDE = 1600;
/** JPEG quality of every Sharp_Copy. */
export const SHARP_QUALITY = 0.82;
/** Most base64 characters in one part (45,000 bytes of JPEG). */
export const SHARP_PART_CHARS = 60000;
/** Parts are retained under `sc:0`, `sc:1`, ... */
export const SHARP_KEY_PREFIX = 'sc:';
/** Size of the gray picture whose hash tells whether the scene changed. */
export const CHECK_WIDTH = 64;
export const CHECK_HEIGHT = 36;
/** Least time between two scene checks, so at most one copy per second (ms). */
export const CHECK_EVERY_MS = 1000;

/**
 * The pixel size of a Sharp_Copy of a W×H scene: SHARP_LONG_SIDE on the
 * longer side, the other side scaled to keep the aspect (at least 1 px).
 */
export function sharpSize(W, H) {
  if (!(Number.isFinite(W) && W > 0 && Number.isFinite(H) && H > 0)) {
    throw new TypeError(`sharpSize: the scene size must be positive numbers, got ${W}×${H}`);
  }
  const k = SHARP_LONG_SIDE / Math.max(W, H);
  return W >= H
    ? { width: SHARP_LONG_SIDE, height: Math.max(1, Math.round(H * k)) }
    : { width: Math.max(1, Math.round(W * k)), height: SHARP_LONG_SIDE };
}

/** Rec. 601 gray (0–255) of RGBA pixels, as a Uint8Array of w×h values. */
export function grayOf(rgba, w, h) {
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) {
    gray[i] = Math.round(0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2]);
  }
  return gray;
}

const CHUNK = 0x8000;

/** Base64 text of bytes (a Uint8Array). */
export function bytesToBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += CHUNK) text += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  return btoa(text);
}

/** Bytes of base64 text; throws on text that is not base64. */
export function base64ToBytes(text) {
  const raw = atob(text);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}
