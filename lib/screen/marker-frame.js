// Draws the marker frame on a 2D canvas context in scene coordinates.

import { DICTIONARY } from '../core/markers/dictionary.js';
import { bitAt } from '../core/markers/bits.js';

/** Draws every marker with its white quiet zone, a black border and its 4x4 bits. */
export function drawMarkerFrame(g, markers) {
  g.save();
  for (const m of markers) {
    const cell = m.size / 6;
    g.fillStyle = '#fff';
    g.fillRect(m.x - cell, m.y - cell, m.size + 2 * cell, m.size + 2 * cell);
    g.fillStyle = '#000';
    g.fillRect(m.x, m.y, m.size, m.size);
    g.fillStyle = '#fff';
    const code = DICTIONARY[m.id];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        if (!bitAt(code, r, c)) g.fillRect(m.x + (c + 1) * cell, m.y + (r + 1) * cell, cell, cell);
      }
    }
  }
  g.restore();
}
