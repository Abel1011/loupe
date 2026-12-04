// The lens App api beyond messages: tracking(), toScene(), toCss(),
// viewCenter(), pose() and myColor(), through the lens page with a fake
// window, a camera of known pose looking at the Marker_Frame, and the real
// relay. In a room with several screens they follow the screen in view.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startLens, DEFAULT_SCENE, mapPoint, unmapPoint, buildMarkerFrame, markerSize, drawMarker, renderFrame, DICTIONARY, blockIndexForScreen,
} from '../lib/index.js';
import { defaultFocalLength } from '../lib/core/features/layer3d/pose.js';
import minimalApp from './apps/minimal-app.js';
import { startTestServer, connect, host, until } from './helpers.js';
import { createFakeWindow } from './fake-dom.js';

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
const FRAME_MS = 33;
const F = defaultFocalLength(VIEW_W, VIEW_H); // the Focal_Length the lens uses without a Simulated_Camera

let server;
let roomCounter = 0;
const newRoom = () => `app-api-lens-${++roomCounter}`;

before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// A fake page served by the test server, with an empty element to mount into.
function page() {
  const { win, doc } = createFakeWindow();
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

/**
 * The Homography (scene -> picture) of a camera `distance` scene units from the
 * scene centre, looking at it, turned `deg` degrees about the vertical axis.
 */
function cameraHomography(deg, distance) {
  const a = (deg * Math.PI) / 180;
  const s = Math.sin(a);
  const c = Math.cos(a);
  const R = [c, 0, s, 0, 1, 0, -s, 0, c]; // pose frame (z into the screen) -> camera, row-major
  const C = [W / 2 + distance * s, H / 2, -distance * c]; // camera centre in the pose frame
  const t = [0, 1, 2].map((r) => -(R[r * 3] * C[0] + R[r * 3 + 1] * C[1] + R[r * 3 + 2] * C[2]));
  const M = [R[0], R[1], t[0], R[3], R[4], t[1], R[6], R[7], t[2]];
  const K = [F, 0, VIEW_W / 2, 0, F, VIEW_H / 2, 0, 0, 1];
  const out = [];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) out.push(K[r * 3] * M[k] + K[r * 3 + 1] * M[3 + k] + K[r * 3 + 2] * M[6 + k]);
  return out;
}

/** The camera picture, through Homography `Hc`, of a scene showing the Marker_Frame of `block`. */
function markerPicture(block, Hc) {
  const pixels = new Uint8Array(W * H).fill(170);
  for (const m of buildMarkerFrame(W, H, block, markerSize(W, H))) drawMarker(pixels, W, H, m.x, m.y, m.size, DICTIONARY[m.id]);
  return renderFrame({ scenePixels: pixels, sceneW: W, sceneH: H, H: Hc, width: VIEW_W, height: VIEW_H, samples: 2 }).gray;
}

/** A frame source like the real camera: show(gray) sets what it sees from the next frame. */
function createCamera(doc) {
  const picture = doc.createElement('canvas');
  picture.width = VIEW_W;
  picture.height = VIEW_H;
  let gray = null;
  let index = 0;
  let time = 0;
  return {
    show(next) {
      gray = next;
    },
    grab() {
      if (!gray) return null;
      time += FRAME_MS;
      return { index: index++, time, picture, gray, width: VIEW_W, height: VIEW_H };
    },
  };
}

/** Starts the lens with an App that keeps its api. Resolves to { lens, api, camera, run }. */
async function startWith(p, room) {
  const camera = createCamera(p.doc);
  let api = null;
  const app = { ...minimalApp, lens: { ...minimalApp.lens, setup: (a) => { api = a; } } };
  const lens = await startLens({ root: p.root, app, room, location: p.location, search: p.search, frameSource: camera });
  assert.equal(lens.ok, true, lens.error);
  let clock = 0;
  const run = (n) => {
    for (let i = 0; i < n; i++) p.win.runFrames(1, (clock += FRAME_MS));
  };
  return { lens, api, camera, run };
}

const near = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} is not within ${tolerance} of ${b}`);

/** Adds a raw screen to an existing room. Resolves to { client, number }. */
async function addScreen(room) {
  const client = await connect(server);
  client.send({ t: 'host', room, add: true });
  const screen = await client.next('screen');
  return { client, number: screen.number };
}

test('before tracking the lens App api has no mapping, no view centre, no pose and no colour', async () => {
  const room = newRoom();
  const screen = await host(server, room);
  const p = page();
  const { lens, api, run } = await startWith(p, room);
  try {
    await until(() => lens.screens.length === 1 && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
    run(3);
    assert.equal(api.tracking(), false);
    assert.equal(api.toScene({ x: 10, y: 10 }), null);
    assert.equal(api.toCss({ x: 10, y: 10 }), null);
    assert.equal(api.viewCenter(), null);
    assert.equal(api.pose(), null);
    assert.equal(api.myColor(), null, 'no colour before the screen sends one');
    screen.client.send({ t: 'to', phoneId: lens.phoneId, channel: 'loupe:phone', body: { color: '#3cb44b' } });
    await until(() => api.myColor() !== null, 2000, 'the Phone_Colour');
    assert.equal(api.myColor(), '#3cb44b');
  } finally {
    lens.stop();
    await screen.client.close();
  }
});

test('while tracking the lens App api maps points both ways, finds the view centre and gives the Phone_Pose from the Homography', async () => {
  const room = newRoom();
  const screen = await host(server, room);
  const p = page();
  const { lens, api, camera, run } = await startWith(p, room);
  try {
    await until(() => lens.screens.length === 1 && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
    const block = blockIndexForScreen(screen.number);

    // Straight on, 1900 scene units from the scene centre.
    const straight = cameraHomography(0, 1900);
    camera.show(markerPicture(block, straight));
    run(4);
    assert.equal(api.tracking(), true);
    for (const corner of CORNERS) {
      const css = api.toCss(corner);
      const expected = mapPoint(straight, corner);
      assert.ok(Math.hypot(css.x - expected.x, css.y - expected.y) <= 2, `toCss of (${corner.x}, ${corner.y})`);
      const back = api.toScene(css);
      assert.ok(Math.hypot(back.x - corner.x, back.y - corner.y) <= 1e-6, 'toScene undoes toCss');
    }
    assert.deepEqual(api.toCss({ x: 300, y: 200 }), lens.sceneToCss({ x: 300, y: 200 }), 'the same mapping the Features get');
    const centre = api.viewCenter();
    near(centre.x, W / 2, 4, 'the view centre x');
    near(centre.y, H / 2, 4, 'the view centre y');
    let pose = api.pose();
    near(pose.distance, 1900, 1900 * 0.02, 'the distance to the screen\'s plane');
    near(pose.angle, 0, 1.5, 'the angle straight on');
    near(pose.position.x, W / 2, 30, 'the camera above the scene centre (x)');
    near(pose.position.y, H / 2, 30, 'the camera above the scene centre (y)');
    near(pose.position.z, 1900, 1900 * 0.02, 'the camera in front of the screen');
    near(pose.f, F, 1e-9, 'the default Focal_Length');
    assert.equal(api.pose(), pose, 'the pose is kept while the Homography is the same');

    // Turned 30 degrees about the vertical axis, 2300 scene units from the scene centre.
    const turned = cameraHomography(30, 2300);
    camera.show(markerPicture(block, turned));
    run(6);
    pose = api.pose();
    near(pose.angle, 30, 2, 'the angle between the view axis and the screen\'s normal');
    near(pose.distance, 2300 * Math.cos(Math.PI / 6), 2300 * 0.03, 'the distance to the screen\'s plane');
    near(pose.position.x, W / 2 + 2300 * 0.5, 60, 'the camera to the right of the scene');
    const expectedCentre = unmapPoint(turned, { x: VIEW_W / 2, y: VIEW_H / 2 });
    const aimed = api.viewCenter();
    near(aimed.x, expectedCentre.x, 6, 'the turned view centre x');
    near(aimed.y, expectedCentre.y, 6, 'the turned view centre y');

    // The screen leaves the picture: once the hold is over there is no Homography.
    camera.show(new Uint8Array(VIEW_W * VIEW_H).fill(90));
    run(30);
    assert.equal(api.tracking(), false);
    assert.equal(api.toScene({ x: 10, y: 10 }), null);
    assert.equal(api.viewCenter(), null);
    assert.equal(api.pose(), null);
  } finally {
    lens.stop();
    await screen.client.close();
  }
});

test('in a room with two screens the lens App api follows the screen in view: its colour, its mapping and its pose', async () => {
  const room = newRoom();
  const first = await host(server, room);
  const second = await addScreen(room);
  const p = page();
  const { lens, api, camera, run } = await startWith(p, room);
  try {
    await until(() => lens.screens.length === 2 && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
    const phoneId = lens.phoneId;
    first.client.send({ t: 'to', phoneId, channel: 'loupe:phone', body: { color: '#e44' } });
    second.client.send({ t: 'to', phoneId, channel: 'loupe:phone', body: { color: '#4e4' } });
    await until(() => api.myColor() === '#e44', 2000, 'the colour of the first screen');

    const straight = cameraHomography(0, 1900);
    camera.show(markerPicture(blockIndexForScreen(first.number), straight));
    run(4);
    assert.equal(api.screenNumber(), first.number);
    assert.equal(api.tracking(), true);
    near(api.pose().angle, 0, 1.5, 'the first screen straight on');

    const turned = cameraHomography(30, 2300);
    camera.show(markerPicture(blockIndexForScreen(second.number), turned));
    run(6);
    assert.equal(api.screenNumber(), second.number, 'the lens turned to the second screen');
    assert.equal(api.myColor(), '#4e4', 'the Phone_Colour of the second screen');
    assert.equal(api.tracking(), true);
    near(api.pose().angle, 30, 2, 'the pose is the second screen\'s');
    const css = api.toCss({ x: W, y: H });
    const expected = mapPoint(turned, { x: W, y: H });
    assert.ok(Math.hypot(css.x - expected.x, css.y - expected.y) <= 3, 'the mapping is the second screen\'s');

    camera.show(markerPicture(blockIndexForScreen(first.number), straight));
    run(6);
    assert.equal(api.screenNumber(), first.number);
    assert.equal(api.myColor(), '#e44', 'back to the first screen\'s colour');
    near(api.pose().angle, 0, 1.5, 'back to the first screen\'s pose');
  } finally {
    lens.stop();
    await Promise.all([first.client.close(), second.client.close()]);
  }
});
