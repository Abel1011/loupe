// Marker size: a small Test_App that lists the `marker-size` Feature. It draws
// a plain scene and a frame around the lens layer, so a person (or a test) can
// see the layer stay glued to the screen while the Markers change size.
// Like every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

// ---- what a person checks by hand ------------------------------------------
// The screen shows the Marker_Scale and the latest report of every phone; the
// phone shows the median Marker side it sees, in large text. Walk away from
// the screen and the scale grows; come close and it shrinks.

const FONT = '700 30px/1.35 ui-monospace, Consolas, monospace';
const PHONE_FONT = '700 15px/1.3 ui-monospace, Consolas, monospace'; // phone panels: small, so they never cover the aim or the controls

/** The lines the screen shows from the Feature_Api: the scale, the size and each phone's report. */
export function describeScreen({ scale, size, reports }) {
  const lines = [`marker scale: x${scale.toFixed(2)}`, `marker size: ${Math.round(size)} scene px`];
  if (!reports.length) lines.push('no phone has reported yet');
  for (const r of reports.slice(0, 4)) {
    lines.push(`${r.phoneId}: ${r.tracking ? 'tracking' : 'LOST'}, sees ${r.medianPx > 0 ? `${r.medianPx} px` : 'no markers'}`);
  }
  return lines;
}

/** The lines a phone shows: whether it tracks, the median Marker side it sees, and the size it matches. */
export function describePhone({ tracking, medianPx, size, changing }) {
  return [
    tracking ? 'TRACKING' : 'NOT TRACKING',
    `markers seen: ${medianPx > 0 ? `${medianPx} px` : 'none'}`,
    `size matched: ${size === null ? '?' : `${Math.round(size)} scene px`}${changing ? ' (changing)' : ''}`,
  ];
}

/** The phone's large text panel. Only on the real /lens page (null elsewhere, for example in tests). */
function makeLensHud() {
  const doc = globalThis.document;
  if (!doc?.body || !/^\/lens(\.html)?\/?$/.test(globalThis.location?.pathname ?? '')) return null;
  const box = doc.createElement('div');
  Object.assign(box.style, {
    position: 'fixed', left: '8px', maxWidth: '55%', top: 'calc(64px + env(safe-area-inset-top, 0px))', zIndex: '20', padding: '6px 10px', borderRadius: '8px',
    background: 'rgba(0, 0, 0, 0.75)', color: '#fff', font: PHONE_FONT, whiteSpace: 'pre-wrap', boxSizing: 'border-box', pointerEvents: 'none',
  });
  doc.body.appendChild(box);
  return (lines) => {
    const text = lines.join('\n');
    if (box.textContent !== text) box.textContent = text;
  };
}

export default {
  id: 'marker-size-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Marker size test app' },
  features: ['marker-size'],
  screen: {
    background: '#1d2b3a', // the letterbox matches the scene
    setup() {},
    draw(g, api) {
      g.fillStyle = '#1d2b3a';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      const feature = api.features['marker-size'];
      if (typeof feature?.scale !== 'number') return;
      g.fillStyle = '#fff';
      g.font = '700 60px ui-monospace, Consolas, monospace';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      describeScreen({ scale: feature.scale, size: feature.size, reports: feature.reports }).forEach((line, i) => {
        g.fillText(line, api.scene.width / 2, api.scene.height * (0.2 + 0.11 * i));
      });
    },
  },
  lens: {
    setup(api) {
      const show = makeLensHud();
      if (show) {
        setInterval(() => {
          const f = api.features['marker-size'];
          show(describePhone({ tracking: f.tracking, medianPx: f.medianPx, size: f.size, changing: f.changing }));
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
