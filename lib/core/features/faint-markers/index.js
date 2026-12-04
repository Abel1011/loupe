// Pure logic of the `faint-markers` Feature, reached through
// loadFeatureLogic('faint-markers'): the Faint_Contrast check of the two App
// colours, the default colours, the Detector options the lens sets, and the
// scene pixels of a Faint_Markers frame for detection tests.
//
// Faint_Contrast is the difference in Rec. 601 luma (0.299 R + 0.587 G +
// 0.114 B, 0 to 255) between the light and the dark colour. Luma is computed
// in thousandths with integers, so the check against 32 is exact.

import { DETECTOR_DEFAULTS } from '../../markers/detector.js';
import { buildMarkerFrame, markerSize, stripDepth } from '../../markers/frame.js';
import { DICTIONARY } from '../../markers/dictionary.js';
import { drawMarker } from '../../sim/render-frame.js';

/** The lowest Faint_Contrast accepted, in gray levels. */
export const FAINT_MIN_CONTRAST = 32;

/** How far the default light colour sits from the dark one, in levels per channel. */
export const FAINT_DEFAULT_CONTRAST = 36;

/**
 * The colours used when the App gives none and has the default background
 * (#10141c): the background itself and the background lifted by 36 levels.
 */
export const FAINT_DEFAULT_COLORS = Object.freeze({ dark: '#10141c', light: '#343840' });

const hex2 = (v) => v.toString(16).padStart(2, '0');
const toHex = ({ r, g, b }) => `#${hex2(r)}${hex2(g)}${hex2(b)}`;
const shift = ({ r, g, b }, d) => {
  const c = (v) => Math.max(0, Math.min(255, v + d));
  return { r: c(r), g: c(g), b: c(b) };
};

/**
 * colorsFromBackground(background) -> { dark, light } as '#rrggbb'
 * Faint colours that blend into the App's background. A dark background
 * (luma below 150) is the dark colour and is lifted by 36 levels for the light
 * one; a light background is the light colour and is lowered by 36 levels for
 * the dark one. Dark surroundings (a screen bezel, a dim room) then never look
 * darker than the Markers to the phone's local threshold, which is why dark
 * backgrounds give the best range.
 */
export function colorsFromBackground(background) {
  const bg = parseColor(background);
  const levels = FAINT_DEFAULT_CONTRAST;
  if (luma1000(bg) < 150000) return { dark: toHex(bg), light: toHex(shift(bg, levels)) };
  return { dark: toHex(shift(bg, -levels)), light: toHex(bg) };
}

/**
 * The Detector options the lens part sets for Faint_Markers: the Detector
 * defaults, set explicitly. They are never lower than 15 (minContrast) and 8
 * (minEdgeContrast), whatever the defaults are.
 */
export const FAINT_DETECTOR_OPTIONS = Object.freeze({
  minContrast: Math.max(15, DETECTOR_DEFAULTS.minContrast),
  minEdgeContrast: Math.max(8, DETECTOR_DEFAULTS.minEdgeContrast),
  offset: DETECTOR_DEFAULTS.offset,
});

const OPTION_KEYS = new Set(['dark', 'light']);

/**
 * parseColor(css) -> { r, g, b } with integers 0 to 255.
 * Accepts '#rgb', '#rrggbb' and 'rgb(r, g, b)'. Throws a TypeError naming the
 * colour for anything else.
 */
export function parseColor(css) {
  if (typeof css !== 'string') throw new TypeError(`faint-markers: expected a CSS colour string, got ${String(css)}`);
  const s = css.trim().toLowerCase();
  let m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s);
  if (m) return { r: parseInt(m[1] + m[1], 16), g: parseInt(m[2] + m[2], 16), b: parseInt(m[3] + m[3], 16) };
  m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(s);
  if (m) return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
  m = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(s);
  if (m) {
    const [r, g, b] = [m[1], m[2], m[3]].map(Number);
    if (r <= 255 && g <= 255 && b <= 255) return { r, g, b };
  }
  throw new TypeError(`faint-markers: "${css}" is not a colour I can read; use #rgb, #rrggbb or rgb(r, g, b)`);
}

const luma1000 = ({ r, g, b }) => 299 * r + 587 * g + 114 * b;

/** Rec. 601 luma of a CSS colour, 0 to 255. */
export function luma(css) {
  return luma1000(parseColor(css)) / 1000;
}

/** Faint_Contrast of a pair: luma(light) - luma(dark), in gray levels (negative when dark is the lighter one). */
export function faintContrast(dark, light) {
  return (luma1000(parseColor(light)) - luma1000(parseColor(dark))) / 1000;
}

/**
 * checkFaintColors(dark, light) -> { dark, light, contrast }
 * Throws an error naming both colours and the measured Faint_Contrast when it
 * is below FAINT_MIN_CONTRAST.
 */
export function checkFaintColors(dark, light) {
  const contrast = faintContrast(dark, light);
  if (luma1000(parseColor(light)) - luma1000(parseColor(dark)) < FAINT_MIN_CONTRAST * 1000) {
    throw new RangeError(
      `faint-markers: the colours dark "${dark}" and light "${light}" have a Faint_Contrast of ${contrast} gray levels; ` +
      `at least ${FAINT_MIN_CONTRAST} is needed (the light colour's luma minus the dark colour's)`,
    );
  }
  return { dark, light, contrast };
}

/**
 * faintColors(options, background) -> { dark, light, contrast }
 * The Feature options: { dark, light } (both or neither). Without colours it
 * gives colorsFromBackground(background), or FAINT_DEFAULT_COLORS when no
 * background is given. Throws for unknown options, a missing colour, an
 * unreadable colour or a Faint_Contrast below 32.
 */
export function faintColors(options = {}, background = null) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('faint-markers: options must be an object { dark, light }');
  }
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) throw new TypeError(`faint-markers: unknown option "${key}"; the options are dark and light`);
  }
  const { dark, light } = options;
  if (dark === undefined && light === undefined) {
    let auto = FAINT_DEFAULT_COLORS;
    if (background) {
      try {
        auto = colorsFromBackground(background);
      } catch {
        auto = FAINT_DEFAULT_COLORS; // a CSS colour this check cannot read, such as a name
      }
    }
    return checkFaintColors(auto.dark, auto.light);
  }
  if (dark === undefined || light === undefined) {
    throw new TypeError('faint-markers: give both colours, dark and light, or neither');
  }
  return checkFaintColors(dark, light);
}

/** A copy of the Detector options for Faint_Markers. */
export function faintDetectorOptions() {
  return { ...FAINT_DETECTOR_OPTIONS };
}

/**
 * renderFaintScene(winW, winH, block, { dark, light, background, size })
 * -> { pixels, width, height }
 * Gray pixels of a Faint_Markers window of winW x winH: the strip along its four
 * edges (stripDepth(size, { faint: true }) deep: the quiet-zone box plus the extra faint margin) and each Marker's quiet
 * zone and 0 bits at the luma of `light`, each Marker's border and 1 bits at the
 * luma of `dark`, as the screen draws them. `background` is a gray level or a
 * function (x, y) -> gray level for what lies inside the strip, where the scene
 * is (default: the luma of `dark`, as when the App's background is the dark colour). `size` is the Marker side (default: the
 * default Marker size of the window).
 */
export function renderFaintScene(winW, winH, block, { dark = FAINT_DEFAULT_COLORS.dark, light = FAINT_DEFAULT_COLORS.light, background, size = markerSize(winW, winH), faint = true } = {}) {
  const darkLevel = Math.round(luma(dark));
  const lightLevel = Math.round(luma(light));
  const back = background ?? darkLevel;
  const strip = stripDepth(size, { faint });
  // A mask: 0 for dark Marker cells, 255 for light Marker cells, 1 for the rest.
  const mask = new Uint8Array(winW * winH).fill(1);
  for (const m of buildMarkerFrame(winW, winH, block, size, { faint })) drawMarker(mask, winW, winH, m.x, m.y, m.size, DICTIONARY[m.id]);
  const pixels = new Uint8Array(winW * winH);
  for (let y = 0; y < winH; y++) {
    for (let x = 0; x < winW; x++) {
      const i = y * winW + x;
      const v = mask[i];
      pixels[i] = v === 0 ? darkLevel : v === 255 ? lightLevel : typeof back === 'function' ? back(x, y) : back;
      if (v === 1 && (x + 0.5 < strip || y + 0.5 < strip || x + 0.5 >= winW - strip || y + 0.5 >= winH - strip)) pixels[i] = lightLevel; // the strip
    }
  }
  return { pixels, width: winW, height: winH };
}