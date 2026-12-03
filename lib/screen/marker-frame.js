// Draws the marker frame on a 2D canvas context: the light strip along the four
// window edges, and the markers inside it.

import { DICTIONARY } from '../core/markers/dictionary.js';
import { bitAt } from '../core/markers/bits.js';

/**
 * Draws every marker of a layout from `buildMarkerFrame` or `buildWindowFrame`
 * (any count, each at its own `size`) with its light quiet zone, a dark border
 * and its 4x4 bits, in the units of the context's current transform.
 *
 * Options (all optional, defaults give today's black-and-white frame):
 * - `dark`: CSS colour for the border and the 1 bits (default `#000`);
 * - `light`: CSS colour for the quiet zone and the 0 bits (default `#fff`);
 * - `shown`: when `false`, nothing is drawn (default `true`).
 */
export function drawMarkerFrame(g, markers, { dark = '#000', light = '#fff', shown = true } = {}) {
  if (!shown || !markers) return;
  g.save();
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

/**
 * Fills the strip of `depth` along the four edges of the rectangle (x, y, w, h)
 * with `color`, in the units of the context's current transform. The four
 * pieces do not overlap, so a translucent colour stays even.
 */
export function drawFrameStrip(g, { x = 0, y = 0, w, h, depth, color }) {
  const d = Math.min(depth, w / 2, h / 2);
  g.save();
  g.fillStyle = color;
  g.fillRect(x, y, w, d);
  g.fillRect(x, y + h - d, w, d);
  g.fillRect(x, y + d, d, h - 2 * d);
  g.fillRect(x + w - d, y + d, d, h - 2 * d);
  g.restore();
}
