// Shared by the faint-markers detection tests: a window (the screen canvas) with
// the strip and the Markers along its edges, and the scene fitted inside it.
//
// The ground truth of a view is a homography from window pixels to camera
// pixels. The lens solves from the Markers in scene units (buildWindowFrame), so
// the Tracking_Error is measured at the four scene corners: the estimated
// scene-to-picture homography against the true one through the scene's place
// in the window.
import { frameGeometry, buildWindowFrame, mapPoint } from '../../lib/index.js';

/**
 * The Marker_Scale the faint tests set up the window at: faint Markers need about 15 picture pixels of light
 * margin around them, so at the simulators' distance the screen's Marker_Size Feature would have grown them
 * to about this (1.2^4).
 */
export const FAINT_TEST_SCALE = 1.2 ** 4;

/** Frame geometry of a scene in a window, with the helpers the tests need. */
export function windowSetup(sceneW, sceneH, winW, winH, { faint = true, scale = 1 } = {}) {
  const geo = frameGeometry({ sceneW, sceneH, winW, winH, faint, scale });
  const { fit } = geo;
  const corners = [{ x: 0, y: 0 }, { x: sceneW, y: 0 }, { x: sceneW, y: sceneH }, { x: 0, y: sceneH }];
  const toWindow = (p) => ({ x: fit.offsetX + fit.scale * p.x, y: fit.offsetY + fit.scale * p.y });
  return {
    geo,
    winW,
    winH,
    /** The Markers of a block as the lens builds them from the marker-frame message, in scene units. */
    markers: (block) => buildWindowFrame(geo.win, block, geo.size, { faint }),
    /** RMS distance in picture pixels between the scene corners mapped by Hest (scene -> picture) and by Hwindow (window pixels -> picture). */
    trackingError(Hest, Hwindow) {
      let sum = 0;
      for (const c of corners) {
        const a = mapPoint(Hest, c);
        const b = mapPoint(Hwindow, toWindow(c));
        sum += (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
      }
      return Math.sqrt(sum / corners.length);
    },
  };
}
