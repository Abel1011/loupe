// Picture tracking: a small Test_App that lists the `picture-tracking`
// Feature (and not `sharp`). Its scene is a seeded patchwork of gray
// rectangles of many sizes, so it has corners at every pyramid level; a
// `flat` scene has almost none, for the too-little-texture case. The lens
// draws a frame around the layer, so a person can see it stay glued to the
// screen while the Markers fade out.
//
// createPictureTrackingApp() returns the app plus two helpers for tests and
// the Simulator: paint(width, height) gives the gray picture of the current
// scene at that size (each pixel covered by the share of every rectangle,
// the way a canvas draws it), and setTexture(name) switches between the
// scenes 'rich', 'other' (another patchwork), 'flat' and 'patch-<n>' (a
// patchwork of its own for each n, for a scene that keeps changing).
// Like every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

const { width: W, height: H } = DEFAULT_SCENE;
const BACKGROUND = 128;
const SEEDS = { rich: 1501, other: 1502 };

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** True for 'rich', 'other', 'flat' and the numbered patchworks 'patch-<n>'. */
const isTexture = (name) => name in SEEDS || name === 'flat' || /^patch-\d+$/.test(name);

/** Rectangles [x, y, w, h, gray] in Scene_Coordinates, large ones first. */
function rectangles(texture) {
  if (texture === 'flat') return [[W * 0.3, H * 0.3, W * 0.4, H * 0.4, 150]];
  const rng = seeded(SEEDS[texture] ?? 2000 + Number(texture.slice('patch-'.length)));
  const out = [];
  const add = (count, min, max) => {
    for (let i = 0; i < count; i++) {
      const w = min + rng() * (max - min);
      const h = min + rng() * (max - min);
      out.push([rng() * (W - w), rng() * (H - h), w, h, Math.round(20 + rng() * 215)]);
    }
  };
  add(220, 80, 300);
  add(900, 14, 80);
  return out;
}

function paintRects(rects, width, height) {
  const kx = width / W;
  const ky = height / H;
  const acc = new Float32Array(width * height).fill(BACKGROUND);
  for (const [x, y, w, h, gray] of rects) {
    const x0 = x * kx, x1 = (x + w) * kx, y0 = y * ky, y1 = (y + h) * ky;
    const i0 = Math.max(0, Math.floor(x0)), i1 = Math.min(width, Math.ceil(x1));
    const j0 = Math.max(0, Math.floor(y0)), j1 = Math.min(height, Math.ceil(y1));
    for (let j = j0; j < j1; j++) {
      const cy = Math.min(j + 1, y1) - Math.max(j, y0);
      const row = j * width;
      for (let i = i0; i < i1; i++) {
        const a = cy * (Math.min(i + 1, x1) - Math.max(i, x0));
        acc[row + i] += (gray - acc[row + i]) * a;
      }
    }
  }
  const out = new Uint8Array(width * height);
  for (let k = 0; k < out.length; k++) out[k] = Math.round(acc[k]);
  return out;
}

// ---- what a person checks by hand ------------------------------------------
// The text is on the page, not drawn in the scene, so the scene fingerprint
// never changes with it. The phones still film the panel, so the screen panel
// stays small and in a corner, like the join panel.

const FONT = '700 30px/1.35 ui-monospace, Consolas, monospace';
const isPage = (page) => new RegExp(`^/${page}(\\.html)?/?$`).test(globalThis.location?.pathname ?? '');

/** The screen's lines: whether the Markers are shown, and why. */
export function describeScreen({ reason, keypoints }) {
  return [reason ?? 'picture tracking not available', `scene fingerprint: ${keypoints ?? 'none yet'} keypoints`];
}

/** A phone's lines: what it tracks by, how many points agree, and the time per frame. */
export function describePhone({ source, inliers, timeMs, state }) {
  const by = { markers: 'MARKERS', picture: 'PICTURE', held: 'held (just lost)', none: 'nothing (point at the screen)' }[source] ?? source;
  return [
    `tracking by: ${by}`,
    `inliers: ${inliers ?? '-'}`,
    `picture time: ${timeMs === null || timeMs === undefined ? '-' : timeMs.toFixed(1)} ms per frame`,
    ...(state === 'unavailable' ? ['too little texture: the markers stay'] : []),
  ];
}

/** A text panel over the page: `at` is the CSS for its place. Only on the given real page (null elsewhere, for example in tests). */
function makeHud(page, at) {
  const doc = globalThis.document;
  if (!doc?.body || !isPage(page)) return null;
  const box = doc.createElement('div');
  Object.assign(box.style, {
    position: 'fixed', zIndex: '20', padding: '10px 14px', borderRadius: '10px', background: '#000', color: '#fff',
    font: FONT, whiteSpace: 'pre-wrap', boxSizing: 'border-box', pointerEvents: 'none', ...at,
  });
  doc.body.appendChild(box);
  return (lines) => {
    const text = lines.join('\n');
    if (box.textContent !== text) box.textContent = text;
  };
}

/**
 * createPictureTrackingApp({ texture = 'rich', options }) -> { app, paint, setTexture, texture }
 * `options` are the `picture-tracking` Feature options.
 */
export function createPictureTrackingApp({ texture = 'rich', options = null } = {}) {
  let current = texture;
  let rects = rectangles(current);
  let showOnScreen = null;
  const cache = new Map();
  const app = {
    id: 'picture-tracking-test',
    scene: { ...DEFAULT_SCENE },
    meta: { title: 'Picture tracking test app' },
    features: [options ? { name: 'picture-tracking', options } : 'picture-tracking'],
    screen: {
      background: `rgb(${BACKGROUND},${BACKGROUND},${BACKGROUND})`, // the letterbox matches the scene
      setup(api) {
        showOnScreen = makeHud('screen', { left: '9%', bottom: '12%', maxWidth: '38%', font: '700 18px/1.3 ui-monospace, Consolas, monospace', padding: '6px 10px' });
        if (showOnScreen) {
          // The panel's text changes about once a second; it is not part of the scene.
          setInterval(() => {
            const f = api.features['picture-tracking'];
            showOnScreen(describeScreen({ reason: f?.reason, keypoints: f?.keypoints }));
          }, 250);
        }
      },
      draw(g, api) {
        g.fillStyle = `rgb(${BACKGROUND},${BACKGROUND},${BACKGROUND})`;
        g.fillRect(0, 0, api.scene.width, api.scene.height);
        for (const [x, y, w, h, gray] of rects) {
          g.fillStyle = `rgb(${gray},${gray},${gray})`;
          g.fillRect(x, y, w, h);
        }
      },
    },
    lens: {
      setup(api) {
        const show = makeHud('lens', {
          left: '8px', maxWidth: '55%', top: 'calc(64px + env(safe-area-inset-top, 0px))',
          font: '700 15px/1.3 ui-monospace, Consolas, monospace', padding: '6px 10px', background: 'rgba(0, 0, 0, 0.75)',
        });
        if (show) {
          setInterval(() => {
            const f = api.features['picture-tracking'];
            show(describePhone({ source: f.source ?? 'none', inliers: f.inliers, timeMs: f.timeMs, state: f.state }));
          }, 100);
        }
      },
      draw(g, api) {
        const { width, height } = api.scene;
        g.strokeStyle = '#7fd';
        g.lineWidth = 6;
        g.strokeRect(3, 3, width - 6, height - 6);
      },
    },
  };
  return {
    app,
    get texture() {
      return current;
    },
    /** Switches the scene: 'rich', 'other', 'flat' or a numbered patchwork 'patch-<n>'. */
    setTexture(name) {
      if (typeof name !== 'string' || !isTexture(name)) throw new TypeError(`unknown texture ${name}`);
      if (name.startsWith('patch-')) for (const key of cache.keys()) if (key.startsWith('patch-')) cache.delete(key);
      current = name;
      rects = rectangles(name);
    },
    /** The gray picture (Uint8Array, width × height) of the current scene. */
    paint(width = W, height = H) {
      const key = `${current}:${width}x${height}`;
      if (!cache.has(key)) cache.set(key, paintRects(rects, width, height));
      return cache.get(key);
    },
  };
}

export default createPictureTrackingApp().app;
