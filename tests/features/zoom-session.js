// A lens session for the `zoom` tests: the lens page on a fake window, a camera
// that sees the rendered Marker_Frame, and the real `zoom` Feature loaded
// through the App's features list. Shared by zoom-view.test.js and
// zoom-page.test.js. Not a test file: no test runs from here.
//
//   const s = await startSession(server, 'room-name');
//   s.camera.show(markerPicture(s.block, quad));   // what the camera sees
//   s.run(5);                                      // five animation frames
//   s.zoom.setZoom(3);                             // the Feature_Api
//   await s.close();
import {
  startLens, DEFAULT_SCENE, solveHomography, markerSize, buildMarkerFrame, drawMarker, renderFrame, DICTIONARY, blockIndexForScreen,
} from '../../lib/index.js';
import zoomApp, { taps } from '../apps/zoom-app.js';
import { host, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

export const { width: W, height: H } = DEFAULT_SCENE;
export const VIEW_W = 960;
export const VIEW_H = 540;
export const FRAME_MS = 33;
export const HOLD_FRAMES = 25; // more than 600 ms of frames: the hold of the last Homography ends
export const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
export const QUAD = [{ x: 120, y: 70 }, { x: 850, y: 60 }, { x: 860, y: 480 }, { x: 100, y: 470 }];
export const BLANK = new Uint8Array(VIEW_W * VIEW_H).fill(90);
export { taps };

export const homographyOf = (quad) => solveHomography(CORNERS.map((from, i) => ({ from, to: quad[i] }))).H;

let scenePixels = new Map();
/** The scene with the Marker_Frame of `block`, as gray pixels. */
function sceneWithMarkers(block) {
  if (!scenePixels.has(block)) {
    const pixels = new Uint8Array(W * H).fill(170);
    for (const m of buildMarkerFrame(W, H, block, markerSize(W, H))) drawMarker(pixels, W, H, m.x, m.y, m.size, DICTIONARY[m.id]);
    scenePixels.set(block, pixels);
  }
  return scenePixels.get(block);
}

/** The camera picture of the Marker_Frame of `block` seen through the Homography `Hview`. */
export function markerPicture(block, Hview) {
  return renderFrame({ scenePixels: sceneWithMarkers(block), sceneW: W, sceneH: H, H: Hview, width: VIEW_W, height: VIEW_H, samples: 2 }).gray;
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
    picture,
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

export function pointer(type, x, y, t, id = 1) {
  return { type, pointerId: id, clientX: x, clientY: y, timeStamp: t, preventDefault() {}, stopPropagation() {} };
}

/**
 * Starts the lens of the zoom Test_App in `room` with the real Feature.
 * The Feature reads `document` from the page's globals while it starts, so
 * the fake document is global for that moment only.
 */
export async function startSession(server, room) {
  const { win, doc } = createFakeWindow();
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  const screen = await host(server, room);
  const block = blockIndexForScreen(screen.number);
  const camera = createCamera(doc);
  taps.length = 0;
  let lens;
  globalThis.document = doc;
  try {
    lens = await startLens({ root, app: zoomApp, room, location, search: new URLSearchParams(), frameSource: camera });
  } finally {
    delete globalThis.document;
  }
  if (!lens.ok) throw new Error(`the lens did not start: ${lens.error}`);
  await until(() => lens.block === block && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
  let clock = 0;
  let tapTime = 1000;
  const s = {
    win, doc, root, screen, block, camera, lens, taps,
    zoom: lens.features.zoom,
    results: lens.results,
    run(n = 1) {
      for (let i = 0; i < n; i++) win.runFrames(1, (clock += FRAME_MS));
    },
    /** A person taps the lens canvas at a CSS point. */
    tap({ x, y }, id = 1) {
      tapTime += 1000;
      lens.canvas.fire('pointerdown', pointer('pointerdown', x, y, tapTime, id));
      lens.canvas.fire('pointerup', pointer('pointerup', x, y, tapTime + 50, id));
    },
    tools: () => root.findAll('loupe-tool'),
    async close() {
      lens.stop();
      await screen.client.close();
    },
  };
  return s;
}

/** Two fingers go down around `mid`, `gap` CSS px apart, and move to `gap * factor` apart, then lift. */
export function pinch(s, mid, gap, factor) {
  const canvas = s.lens.canvas;
  const at = (id, d, sign) => ({ id, x: mid.x + sign * d, y: mid.y });
  let t = 100;
  const fire = (type, f) => canvas.fire(type, pointer(type, f.x, f.y, (t += 16), f.id));
  fire('pointerdown', at(11, gap / 2, -1));
  fire('pointerdown', at(12, gap / 2, 1));
  for (let i = 1; i <= 5; i++) {
    const d = (gap * (1 + (factor - 1) * (i / 5))) / 2;
    fire('pointermove', at(11, d, -1));
    fire('pointermove', at(12, d, 1));
  }
  const d = (gap * factor) / 2;
  fire('pointerup', at(11, d, -1));
  fire('pointerup', at(12, d, 1));
}

/** Records the picture the lens draws: records every drawImage of the lens canvas with its transform. */
export function recordPictures(s) {
  const g = s.lens.canvas.getContext('2d');
  let transform = [1, 0, 0, 1, 0, 0];
  const drawn = [];
  g.setTransform = (...m) => {
    transform = m;
  };
  g.drawImage = (source, ...rest) => drawn.push({ source, args: rest, transform });
  return {
    drawn,
    /** The pieces of the App layer drawn so far (nine-argument drawImage calls). */
    layerDraws: () => drawn.filter((d) => d.args.length === 8),
    /** The last drawn camera picture (live or frozen copy) with its transform. */
    shown: () => drawn.filter((d) => d.source.width === VIEW_W && d.source.height === VIEW_H).at(-1),
  };
}

/** Where a picture pixel lands on the lens canvas, for a recorded picture. */
export const onCanvas = ({ transform: [a, b, c, d, e, f] }, { x, y }) => ({ x: a * x + c * y + e, y: b * x + d * y + f });
