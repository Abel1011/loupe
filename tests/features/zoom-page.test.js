// The zoom Feature on the lens page: its tools, the frozen view, the refusal
// while the screen is lost, the pinch claim, the full-frame Detector, the layer
// resolution and cleanup. Through the page handle, the Feature_Api and what a
// person does on the page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import zoomApp from '../apps/zoom-app.js';
import { startTestServer } from '../helpers.js';
import {
  startSession, markerPicture, homographyOf, recordPictures, pinch, W, H, CORNERS, QUAD, BLANK, HOLD_FRAMES,
} from './zoom-session.js';

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

const TRUE_H = homographyOf(QUAD);
const CENTER = { x: W / 2, y: H / 2 };

function near(actual, expected, tolerance, label) {
  assert.ok(actual, `${label}: got no point`);
  const d = Math.hypot(actual.x - expected.x, actual.y - expected.y);
  assert.ok(d <= tolerance, `${label}: ${d.toFixed(2)} px away`);
}

function glued(s, label, tolerance = 2) {
  CORNERS.forEach((c, i) => near(s.lens.sceneToCss(c), QUAD[i], tolerance, `${label}, corner ${i}`));
}

/** A tracked session: the camera sees the screen and the lens has settled. */
async function tracked(room) {
  const s = await startSession(server, room);
  s.camera.show(markerPicture(s.block, TRUE_H));
  s.run(6);
  assert.equal(s.lens.status, 'tracking');
  return s;
}

const messageOf = (s) => s.root.findAll('loupe-zoom-message')[0];

// Counts the App's lens draws, to see the lens keep calling it.
function countDraws() {
  const original = zoomApp.lens.draw;
  const count = { n: 0 };
  zoomApp.lens.draw = (...args) => {
    count.n++;
    return original(...args);
  };
  return { count, restore: () => { zoomApp.lens.draw = original; } };
}

test('zoom: the Feature starts, adds a freeze tool and a zoom tool and offers its API', async () => {
  const s = await startSession(server, 'zoom-page-tools');
  try {
    assert.deepEqual(s.results.map((r) => [r.name, r.ok]), [['zoom', true]]);
    assert.deepEqual(s.tools().map((t) => t.getAttribute('aria-label')), ['Freeze', 'Zoom']);
    assert.equal(s.zoom.state, 'on');
    assert.equal(s.zoom.frozen(), false);
    assert.equal(s.zoom.zoom(), 1);
    assert.equal(s.zoom.setZoom(10), 6, 'the Zoom_Factor stays within 1 to 6');
    assert.equal(s.zoom.setZoom(0.2), 1);
  } finally {
    await s.close();
  }
});

test('zoom: freezing keeps the layer drawn and the touches mapped with the screen out of view, and turning it off returns to live', async () => {
  const draws = countDraws();
  const s = await tracked('zoom-page-freeze');
  try {
    const [freeze] = s.tools();
    freeze.click();
    assert.equal(s.zoom.frozen(), true);
    assert.equal(freeze.getAttribute('aria-pressed'), 'true');

    s.camera.show(BLANK); // the phone turns away
    s.run(HOLD_FRAMES);
    assert.equal(s.lens.status, 'tracking-lost', 'the live camera lost the screen');
    const before = draws.count.n;
    s.run(3);
    assert.equal(draws.count.n, before + 3, 'the App layer is drawn on every frame');
    glued(s, 'the frozen layer');
    s.tap(s.lens.sceneToCss(CENTER));
    assert.equal(s.taps.length, 1);
    near(s.taps[0], CENTER, 1, 'a touch maps through the frozen Homography');

    freeze.click();
    assert.equal(s.zoom.frozen(), false);
    assert.equal(freeze.getAttribute('aria-pressed'), 'false');
    s.run(1);
    assert.equal(s.lens.sceneToCss(CENTER), null, 'back to live: the camera sees no screen');
    s.camera.show(markerPicture(s.block, TRUE_H));
    s.run(6);
    glued(s, 'the live layer');

    // The same through the API.
    assert.equal(s.zoom.setFrozen(true), true);
    assert.equal(s.zoom.setFrozen(false), false);
  } finally {
    draws.restore();
    await s.close();
  }
});

test('zoom: freezing is refused with a message while Tracking_Lost holds, and the message goes away', async () => {
  const s = await startSession(server, 'zoom-page-refuse');
  try {
    s.camera.show(BLANK);
    s.run(HOLD_FRAMES);
    assert.equal(s.lens.status, 'tracking-lost');
    const [freeze] = s.tools();
    freeze.click();
    assert.equal(s.zoom.frozen(), false, 'the view stays live');
    assert.equal(freeze.getAttribute('aria-pressed'), 'false');
    assert.match(messageOf(s).textContent, /Freezing needs the screen in view/);
    assert.equal(messageOf(s).hidden, false);

    // Once the screen is in view, freezing works and the message is gone.
    s.camera.show(markerPicture(s.block, TRUE_H));
    s.run(6);
    freeze.click();
    assert.equal(s.zoom.frozen(), true);
    assert.equal(messageOf(s).hidden, true);
  } finally {
    await s.close();
  }
});

test('zoom: the slider and a two-finger pinch set the Zoom_Factor, and the pinch claim keeps touches from the App only while the tool is open', async () => {
  const s = await tracked('zoom-page-pinch');
  try {
    const [, zoomTool] = s.tools();
    const panel = s.root.findAll('loupe-zoom-panel')[0];
    const slider = panel.children[0];
    zoomTool.click();
    assert.equal(zoomTool.getAttribute('aria-pressed'), 'true');

    slider.value = '3';
    slider.fire('input', { type: 'input', target: slider });
    assert.equal(s.zoom.zoom(), 3, 'the slider sets the Zoom_Factor');

    s.zoom.setZoom(1);
    pinch(s, { x: 480, y: 270 }, 80, 2.5);
    assert.ok(Math.abs(s.zoom.zoom() - 2.5) < 1e-9, `pinching out zooms in (${s.zoom.zoom()})`);
    assert.equal(Number(slider.value), s.zoom.zoom(), 'and moves the slider');
    pinch(s, { x: 480, y: 270 }, 200, 0.5);
    assert.ok(Math.abs(s.zoom.zoom() - 1.25) < 1e-9, 'pinching in zooms out');
    pinch(s, { x: 480, y: 270 }, 40, 20);
    assert.equal(s.zoom.zoom(), 6, 'the pinch stops at 6');

    s.tap({ x: 300, y: 200 });
    assert.deepEqual(s.taps, [], 'the App sees no touch while the zoom tool is open');

    zoomTool.click();
    assert.equal(zoomTool.getAttribute('aria-pressed'), 'false');
    assert.equal(s.zoom.zoom(), 6, 'closing the tool keeps the zoom');
    s.tap(s.lens.sceneToCss(CENTER));
    assert.equal(s.taps.length, 1, 'touches reach the App again');
    near(s.taps[0], CENTER, 1, 'through the magnified view');
  } finally {
    await s.close();
  }
});

test('zoom: the Detector keeps the full frame at zoom 6, and the layer keeps one layer pixel per device pixel', async () => {
  const s = await tracked('zoom-page-detect');
  try {
    const pictures = recordPictures(s);
    s.zoom.setZoom(6);
    s.camera.show(markerPicture(s.block, TRUE_H));
    s.run(8);
    assert.equal(s.lens.status, 'tracking', 'the Markers are found although most of them are out of the magnified view');
    const layer = pictures.layerDraws();
    assert.ok(layer.length > 0, 'the App layer is drawn');
    for (const { source, transform } of layer) {
      const deviceBigger = Math.hypot(transform[0], transform[1]); // device px per layer px
      const limited = Math.max(source.width, source.height) >= 2040;
      assert.ok(deviceBigger <= 1.05 || limited, `${deviceBigger.toFixed(2)} device px per layer px on a ${source.width}x${source.height} layer`);
    }
  } finally {
    await s.close();
  }
});

test('zoom: stop() removes the tools, panel, message and claim, and returns the view to live', async () => {
  const s = await tracked('zoom-page-cleanup');
  const [freeze, zoomTool] = s.tools();
  freeze.click();
  zoomTool.click();
  s.zoom.setZoom(4);
  await s.close();
  assert.deepEqual(s.root.children, [], 'every element is removed');
  assert.equal(s.win.listenerCount, 0, 'no window listener is left');
  assert.equal(s.win.pendingFrames, 0, 'no animation frame is scheduled');
});
