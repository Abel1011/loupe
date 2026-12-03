// Zoom alignment: with the zoom Feature at any Zoom_Factor and view centre, the
// App's layer and the touches stay on the magnified camera picture. Everything
// goes through the lens page handle and what a person does: two fingers on the
// canvas with the zoom tool open, a tap on the canvas.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { solveHomography } from '../../lib/index.js';
import { forAll, homography, float } from '../rng.js';
import { startTestServer } from '../helpers.js';
import {
  startSession, markerPicture, recordPictures, onCanvas, pinch, homographyOf, QUAD, W, H, VIEW_W, VIEW_H,
} from './zoom-session.js';

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where the canvas point `q` of a picture drawn with transform `from` is, once the picture is drawn with `to`. */
function reproject(from, to, q) {
  const [a, b, c, d, e, f] = from.transform;
  const det = a * d - b * c;
  const x = q.x - e;
  const y = q.y - f;
  const picture = { x: (d * x - c * y) / det, y: (-b * x + a * y) / det };
  return onCanvas(to, picture);
}

test('Feature: loupe-features, Property 14: Zoom keeps the layer and touches aligned with the magnified picture', async () => {
  // **Validates: Requirements 12.8, 12.10**
  const s = await startSession(server, 'zoom-view-property');
  try {
    const pictures = recordPictures(s);
    const zoomTool = s.tools()[1];
    await forAll(1214, (rng) => {
      const { H: Hview } = homography(rng, { sceneW: W, sceneH: H, width: VIEW_W, height: VIEW_H, solve: solveHomography, fill: [0.6, 0.85] });
      return {
        Hview,
        factor: float(rng, 1.3, 6),
        mid: { x: float(rng, 150, VIEW_W - 150), y: float(rng, 100, VIEW_H - 100) },
        gap: float(rng, 60, 120),
        points: Array.from({ length: 4 }, () => ({ x: float(rng, 100, W - 100), y: float(rng, 100, H - 100) })),
      };
    }, 100, ({ Hview, factor, mid, gap, points }) => {
      // Live view at zoom 1: the baseline of where each scene point is.
      s.zoom.setZoom(1);
      s.camera.show(markerPicture(s.block, Hview));
      s.run(16);
      assert.equal(s.lens.status, 'tracking');
      const live = pictures.shown();
      const before = points.map((P) => s.lens.sceneToCss(P));
      for (const p of before) assert.ok(p, 'the screen is tracked');

      // Two fingers magnify about the point between them.
      zoomTool.click();
      pinch(s, mid, gap, factor);
      zoomTool.click();
      const zoom = s.zoom.zoom();
      assert.ok(Math.abs(zoom - Math.min(6, factor)) < 1e-6, `the pinch sets the Zoom_Factor (${zoom})`);
      s.run(1);
      const magnified = pictures.shown();

      points.forEach((P, i) => {
        const where = s.lens.sceneToCss(P);
        // The scene point is where the same point of the camera picture is drawn.
        const expected = reproject(live, magnified, before[i]);
        assert.ok(dist(where, expected) <= 1, `layer ${dist(where, expected).toFixed(2)} px from the magnified picture at ${zoom.toFixed(2)}x`);
        // A touch on that spot lands on the same scene point.
        if (where.x > 0 && where.x < VIEW_W && where.y > 0 && where.y < VIEW_H) {
          const count = s.taps.length;
          s.tap(where);
          assert.equal(s.taps.length, count + 1, 'the tap reaches the App');
          const back = s.lens.sceneToCss(s.taps.at(-1));
          assert.ok(dist(back, where) <= 1, `touch ${dist(back, where).toFixed(3)} px from the finger`);
        }
      });
    });
  } finally {
    await s.close();
  }
});

test('a new Zoom_Factor moves the picture, the layer and the touches together, from the next frame', async () => {
  // **Validates: Requirements 12.8, 12.10**
  // The lens shows the zoom from its next animation frame on. Until that frame
  // the layer and the touches stay on the picture still drawn, so a check must
  // wait for a frame before it compares them with the magnified picture.
  const s = await startSession(server, 'zoom-view-next-frame');
  try {
    const pictures = recordPictures(s);
    const points = [{ x: W / 2, y: H / 2 }, { x: W * 0.3, y: H * 0.4 }, { x: W * 0.65, y: H * 0.6 }];
    s.zoom.setZoom(1);
    s.camera.show(markerPicture(s.block, homographyOf(QUAD)));
    s.run(16);
    assert.equal(s.lens.status, 'tracking');
    const live = pictures.shown();
    const before = points.map((P) => s.lens.sceneToCss(P));

    s.zoom.setZoom(6);
    // No frame yet: the picture on the canvas is still the one at zoom 1, and so are the layer and the touches.
    points.forEach((P, i) => assert.ok(dist(s.lens.sceneToCss(P), before[i]) < 1e-9, `point ${i} waits for the next frame`));
    s.tap(before[1]);
    assert.ok(dist(s.taps.at(-1), points[1]) <= 1, 'a touch before the next frame lands on the picture still shown');

    s.run(1);
    const magnified = pictures.shown();
    const centre = { x: VIEW_W / 2, y: VIEW_H / 2 };
    points.forEach((P, i) => {
      const where = s.lens.sceneToCss(P);
      assert.ok(dist(where, reproject(live, magnified, before[i])) <= 1, `point ${i} is on the magnified picture`);
      const zoomed = { x: centre.x + 6 * (before[i].x - centre.x), y: centre.y + 6 * (before[i].y - centre.y) };
      assert.ok(dist(where, zoomed) <= 1, `point ${i} is ${dist(where, zoomed).toFixed(2)} px from six times its place about the centre`);
      assert.ok(dist(s.lens.cssToScene(where), P) <= 1, `a touch on point ${i} maps back`);
    });
  } finally {
    await s.close();
  }
});
