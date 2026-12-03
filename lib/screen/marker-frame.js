// Draws the marker frame on a 2D canvas context in scene coordinates.

import { DICTIONARY } from '../core/markers/dictionary.js';
import { bitAt } from '../core/markers/bits.js';

/**
 * Draws every marker of a layout from `buildMarkerFrame` (any count, each at its own
 * `size`) with its light quiet zone, a dark border and its 4x4 bits.
 *
 * Options (all optional, defaults give today's black-and-white frame):
 * - `dark`: CSS colour for the border and the 1 bits (default `#000`);
 * - `light`: CSS colour for the quiet zone and the 0 bits (default `#fff`);
 * - `shown`: when `false`, nothing is drawn (default `true`).
 * - `inset`, `sceneW`, `sceneH`: when `inset` > 0, a band of that width in the light
 *   colour is drawn along the scene edge first (default 0: no band).
 */
export function drawMarkerFrame(g, markers, { dark = '#000', light = '#fff', shown = true, inset = 0, sceneW = 0, sceneH = 0 } = {}) {
  if (!shown || !markers) return;
  g.save();
  if (inset > 0) {
    // The light band along the scene edge (Faint_Markers): the Markers never touch what lies past it.
    g.fillStyle = light;
    g.fillRect(0, 0, sceneW, inset);
    g.fillRect(0, sceneH - inset, sceneW, inset);
    g.fillRect(0, inset, inset, sceneH - 2 * inset);
    g.fillRect(sceneW - inset, inset, inset, sceneH - 2 * inset);
  }
  for (const m of markers) {
    const cell = m.size / 6;
    g.fillStyle = light;
    g.fillRect(m.x - cell, m.y - cell, m.size + 2 * cell, m.size + 2 * cell);
    g.fillStyle = dark;
    g.fillRect(m.x, m.y, m.size, m.size);
    g.fillStyle = light;
    const code = DICTIONARY[m.id];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        if (!bitAt(code, r, c)) g.fillRect(m.x + (c + 1) * cell, m.y + (r + 1) * cell, cell, cell);
      }
    }
  }
  g.restore();
}
