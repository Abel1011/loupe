// Zoom: a small Test_App for the `zoom` Feature. The screen shows a grid of
// numbered squares; the lens draws a ring over the middle of each square, so
// a person can see the layer stay glued to the screen at every Zoom_Factor.
// Taps are counted on the lens, to see which touches reach the App.
// Imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** The scene points of the taps the lens received, for tests. */
export const taps = [];

const COLUMNS = 6;
const ROWS = 4;

function cells(scene) {
  const w = scene.width / COLUMNS;
  const h = scene.height / ROWS;
  const out = [];
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLUMNS; c++) out.push({ n: r * COLUMNS + c + 1, x: c * w, y: r * h, w, h });
  }
  return out;
}

export default {
  id: 'zoom',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Zoom test app' },
  features: ['zoom'],
  screen: {
    background: '#16202c', // the letterbox matches the scene
    setup() {},
    draw(g, api) {
      g.fillStyle = '#16202c';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      g.font = '96px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      for (const c of cells(api.scene)) {
        g.strokeStyle = '#4a6078';
        g.lineWidth = 4;
        g.strokeRect(c.x + 8, c.y + 8, c.w - 16, c.h - 16);
        g.fillStyle = '#e8f0f8';
        g.fillText(String(c.n), c.x + c.w / 2, c.y + c.h / 2);
      }
    },
  },
  lens: {
    setup() {
      taps.length = 0;
    },
    draw(g, api) {
      g.strokeStyle = '#ffd23f';
      g.lineWidth = 6;
      for (const c of cells(api.scene)) {
        g.beginPath();
        g.arc(c.x + c.w / 2, c.y + c.h / 2, Math.min(c.w, c.h) / 3, 0, Math.PI * 2);
        g.stroke();
      }
    },
    onTap(event) {
      taps.push({ x: event.x, y: event.y });
    },
  },
};
