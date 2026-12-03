// Feature: loupe-features, Property 20: The two-layout solve keeps tracking exact through a Marker_Size change
// **Validates: Requirements 14.7, 4.14**
//
// Simulated_Camera pictures show either the old or the new Marker_Frame of a
// grow or shrink step. pickLayout (reached through loadFeatureLogic) must pick
// the layout on show, so the Homography it returns places the scene within
// 1.0 pixel RMS of the true view whichever frame the camera sees, and a change
// ends after 3 frames in a row that favour the new layout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadFeatureLogic, DEFAULT_SCENE, BLOCK_COUNT, blockIds, solveHomography, mapPoint, drawMarker, renderFrame,
  detectMarkers, DICTIONARY,
} from '../../lib/index.js';
import { forAll, int, bool, homography } from '../rng.js';

const logic = await loadFeatureLogic('marker-size');
const { pickLayout, createLayoutChange, markerLayout, markerSizeForScale } = logic;

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
// The scales a Marker_Scale passes through when it grows from 1.
// (up to the largest scale the frame allows on a screen: the Markers and the strip leave the scene a tenth of the window).
const SCALES = [1, 1.2, 1.44, 1.728, 2.0736];

const scenes = new Map();
/** The scene picture of one layout, cached. */
function scenePixels(block, size) {
  const key = `${block}:${size}`;
  if (!scenes.has(key)) {
    const pixels = new Uint8Array(W * H).fill(170);
    for (const m of markerLayout(W, H, block, size)) drawMarker(pixels, W, H, m.x, m.y, m.size, DICTIONARY[m.id]);
    scenes.set(key, pixels);
  }
  return scenes.get(key);
}

/** What the camera sees of the layout of `size`, detected the way the lens does. */
function seen(block, size, Hm) {
  const frame = renderFrame({ scenePixels: scenePixels(block, size), sceneW: W, sceneH: H, H: Hm, width: VIEW_W, height: VIEW_H, samples: 2 });
  return detectMarkers(frame.gray, VIEW_W, VIEW_H, blockIds(block)).map((m) => ({ id: m.id, corners: m.corners }));
}

/** RMS distance in picture pixels between where H and the true view put the scene corners. */
function trackingError(H, Htrue) {
  let sum = 0;
  for (const c of CORNERS) {
    const a = mapPoint(H, c);
    const b = mapPoint(Htrue, c);
    sum += (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
  }
  return Math.sqrt(sum / CORNERS.length);
}

function stepCase(rng) {
  const { H: Hm } = homography(rng, { sceneW: W, sceneH: H, width: VIEW_W, height: VIEW_H, solve: solveHomography, fill: [0.6, 0.95], tilt: 0.06, roll: 0.25 });
  const i = int(rng, 0, SCALES.length - 2);
  const growing = bool(rng);
  const lower = markerSizeForScale(SCALES[i], W, H);
  const upper = markerSizeForScale(SCALES[i + 1], W, H);
  return { Hm, block: int(rng, 0, BLOCK_COUNT - 1), oldSize: growing ? lower : upper, newSize: growing ? upper : lower, showsNew: bool(rng), oldFrames: int(rng, 0, 4) };
}

test('property: pickLayout picks the layout on show and tracking stays within 1.0 px RMS whichever frame the camera sees', async () => {
  await forAll(2001, stepCase, 100, ({ Hm, block, oldSize, newSize, showsNew }) => {
    const layouts = [markerLayout(W, H, block, oldSize), markerLayout(W, H, block, newSize)];
    const detected = seen(block, showsNew ? newSize : oldSize, Hm);
    assert.ok(detected.length >= 4, `the camera finds ${detected.length} Markers`);
    const pick = pickLayout(detected, layouts);
    assert.ok(pick, 'a layout gives a Homography');
    assert.equal(pick.index, showsNew ? 1 : 0, `errors ${pick.errors.map((e) => e.toFixed(2))}`);
    const error = trackingError(pick.H, Hm);
    assert.ok(error <= 1.0, `Tracking_Error ${error.toFixed(3)} px`);
    assert.ok(pick.errors[pick.index] < pick.errors[1 - pick.index], 'and the other layout fits worse');
  });
});

test('property: a change ends after 3 frames in a row favour the new layout, or after 2 s', async () => {
  await forAll(2002, stepCase, 100, ({ Hm, block, oldSize, newSize, oldFrames }) => {
    const layouts = [markerLayout(W, H, block, oldSize), markerLayout(W, H, block, newSize)];
    const oldPicture = seen(block, oldSize, Hm);
    const newPicture = seen(block, newSize, Hm);
    const change = createLayoutChange(layouts[0], layouts[1], 0);
    assert.deepEqual(change.layouts, layouts);
    let time = 0;
    for (let i = 0; i < oldFrames; i++) {
      time += 33;
      assert.equal(change.step(oldPicture, time).done, false, 'frames of the old Marker_Frame do not end the change');
    }
    // Two new frames, an old one in between: the count starts again.
    for (const picture of [newPicture, newPicture, oldPicture]) {
      time += 33;
      assert.equal(change.step(picture, time).done, false);
    }
    for (let k = 1; k <= 3; k++) {
      time += 33;
      const { pick, done } = change.step(newPicture, time);
      assert.equal(pick.index, 1);
      assert.ok(trackingError(pick.H, Hm) <= 1.0);
      assert.equal(done, k === 3, `after ${k} new frames in a row`);
    }
    assert.equal(change.done, true);
  });

  // Frames that favour the old layout never end it, until 2 s have passed.
  const [layouts, picture] = (() => {
    const rng = (() => { let i = 0; return () => [0.31, 0.62, 0.47, 0.5, 0.2, 0.7, 0.5, 0.5][i++ % 8]; })();
    const { H: Hm } = homography(rng, { sceneW: W, sceneH: H, width: VIEW_W, height: VIEW_H, solve: solveHomography, fill: [0.8, 0.8] });
    const size = markerSizeForScale(1, W, H);
    return [[markerLayout(W, H, 3, size), markerLayout(W, H, 3, markerSizeForScale(1.2, W, H))], seen(3, size, Hm)];
  })();
  const change = createLayoutChange(layouts[0], layouts[1], 1000);
  assert.equal(change.step(picture, 2900).done, false);
  assert.equal(change.step(picture, 2999).done, false);
  assert.equal(change.step(picture, 3000).done, true, '2 s after the change started');
  assert.deepEqual(change.step(picture, 3100), { pick: null, done: true });
});

test('pickLayout gives null when no layout holds a detected Marker, and the earlier layout on a tie', () => {
  const layout = markerLayout(W, H, 2, markerSizeForScale(1, W, H));
  assert.equal(pickLayout([], [layout]), null);
  assert.equal(pickLayout([{ id: 9999, corners: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }], [layout]), null);
  const m = layout[0];
  const one = [{ id: m.id, corners: m.corners.map((c) => ({ x: c.x / 4, y: c.y / 4 })) }];
  const tie = pickLayout(one, [layout, layout]);
  assert.equal(tie.index, 0);
});
