// Pure logic of the `marker-size` Feature, reached through
// loadFeatureLogic('marker-size'): the Marker_Scale controller, the layout
// pairing during a change, and the layout function the screen and the phones
// share.
export { markerLayout, buildMarkerFrame, buildWindowFrame } from '../../markers/frame.js';
export * from './decide.js';
export * from './pick.js';

/** True when two layouts have the same Markers at the same places and size (ids, positions, side). */
export function sameLayout(a, b) {
  return a.length === b.length && a.every((m, i) => m.id === b[i].id && m.x === b[i].x && m.y === b[i].y && m.size === b[i].size);
}

/** Median Marker side in pixels of detected Markers ([{ corners }]); 0 for none. */
export function medianMarkerSide(markers) {
  const sides = [];
  for (const m of markers) {
    let side = 0;
    for (let i = 0; i < 4; i++) {
      const a = m.corners[i];
      const b = m.corners[(i + 1) % 4];
      side += Math.hypot(b.x - a.x, b.y - a.y) / 4;
    }
    sides.push(side);
  }
  if (!sides.length) return 0;
  sides.sort((a, b) => a - b);
  const n = sides.length;
  return n % 2 ? sides[n >> 1] : (sides[n / 2 - 1] + sides[n / 2]) / 2;
}
