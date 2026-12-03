// Lens page (a phone): finds the screen in each camera picture, computes the
// homography, draws the app's layer over that same picture, and turns touches
// into scene-coordinate events. Camera pictures stay on the phone.

import { loadApp } from '../ui/app-loader.js';
import { createStatus } from '../ui/panel.js';
import { createAudio } from '../ui/audio.js';
import { createRoomClient, roomUrl } from '../network/room-client.js';
import { detectMarkers } from '../core/markers/detector.js';
import { buildMarkerFrame, blockIds, blockIndexForScreen } from '../core/markers/frame.js';
import { multiply3, mapPoint, unmapPoint, homogeneousW } from '../core/geometry/homography.js';
import {
  isTrackingLost, createFramePairing, scaleHomography, solveMarkerHomography, createTrackingHold,
  adaptiveLayerMesh, layerRegion,
} from '../core/tracking.js';
import { createHomographyFilter } from '../core/smoothing.js';
import { attachGestures } from './gesture-input.js';
import { drawLayer } from './layer.js';

const LAYER_MAX_PX = 2048; // longest side of the offscreen layer canvas

/**
 * startLens({ root, search, frameSource, location, backoffMin, backoffMax })
 * frameSource.grab() returns { index, picture (canvas), gray, width, height } or null:
 * `picture` is the frame shown (any size); gray, width and height describe the
 * detection picture reduced from it.
 * Used by lens.html with the camera and by the simulator with simulated frames.
 * With the `test` parameter, exposes window.loupeLens for tests/browser.html.
 */
export async function startLens({ root, search, frameSource, location = globalThis.location, backoffMin, backoffMax }) {
  const app = await loadApp(search, { root, origin: location.origin });
  if (!app) return null;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const { width: W, height: H } = app.scene;
  const roomId = search.get('room');

  const canvas = doc.createElement('canvas');
  canvas.className = 'loupe-lens-canvas';
  root.appendChild(canvas);
  const g = canvas.getContext('2d');
  const hint = createStatus(root, 'loupe-hint');
  const status = createStatus(root);
  // The layer canvas holds the scene region in view at screen sharpness.
  const layer = doc.createElement('canvas');
  const lg = layer.getContext('2d');

  let link = 'connecting'; // connecting | connected | reconnecting | host-gone | room-closed | conflict
  let block = null;
  let ids = null;
  let frameMarkers = null;
  let tracking = false;
  let Hcss = null;
  const pairing = createFramePairing();
  const smoother = createHomographyFilter();
  const hold = createTrackingHold();

  const setStatus = () => {
    const s = link === 'connected' ? (tracking ? 'tracking' : 'tracking-lost') : link;
    root.dataset.status = s;
    if (link === 'reconnecting') status.show('Reconnecting…');
    else if (link === 'host-gone') status.show('Screen disconnected, waiting…');
    else if (link === 'room-closed') status.show('This room has closed. Scan the QR code on the screen again.');
    else if (link === 'connecting') status.show('Joining the room…');
    else status.hide();
    if (link === 'connected' && !tracking) hint.show('Point at the screen');
    else hint.hide();
  };

  if (!roomId) {
    status.show('Missing "room" parameter: scan the QR code on the screen.');
    root.dataset.status = 'error';
    return null;
  }

  const client = createRoomClient({ url: roomUrl(location), role: 'phone', roomId, appChannel: app.id, backoffMin, backoffMax });
  const api = {
    scene: { width: W, height: H },
    audio: createAudio(),
    phoneId: () => client.phoneId,
    sendToHost: (body) => client.sendToHost(body),
  };
  const call = (fn, ...args) => {
    if (typeof fn !== 'function') return;
    try {
      fn.call(app.lens, ...args);
    } catch (error) {
      console.error('Loupe app error (lens)', error);
    }
  };

  const gestures = attachGestures(canvas, {
    sceneW: W,
    sceneH: H,
    deliver: (handler, event) => call(app.lens[handler], event, api),
    // Asked on every touch: touches count as soon as the room and tracking allow them.
    isActive: () => tracking && client.touchesAllowed(),
  });

  client.on('welcome', ({ phoneId }) => {
    root.dataset.phone = phoneId;
  });
  client.on('screen', (number) => {
    block = blockIndexForScreen(number);
    ids = blockIds(block);
    frameMarkers = buildMarkerFrame(W, H, block);
    root.dataset.block = String(block);
  });
  client.on('status', (s) => {
    link = s;
    setStatus();
    gestures.setActive(tracking && client.touchesAllowed());
  });
  client.on('stopped', () => {
    if (link !== 'room-closed' && link !== 'conflict') link = 'room-closed';
    setStatus();
  });
  client.on('message', ({ body, retained }) => call(app.lens.onMessage, body, { from: null, retained }, api));

  // The lens app is set up once; a resumed phone keeps its state.
  call(app.lens.setup, api);
  setStatus();
  client.start();

  function fitCanvas() {
    const dpr = win.devicePixelRatio || 1;
    const cssW = root.clientWidth || win.innerWidth;
    const cssH = root.clientHeight || win.innerHeight;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
    }
    return { dpr, cssW, cssH };
  }

  function loop(time) {
    const { dpr, cssW, cssH } = fitCanvas();
    // Each new camera frame is analysed once; between frames the last one stays.
    const frame = pairing.busy ? null : frameSource.grab();
    if (frame && pairing.offer(frame)) {
      const t = frame.time ?? time;
      // Homography into the detection picture: robust, smoothed, and held
      // through short losses so the layer and the current gesture stay.
      let found = null;
      if (ids) {
        const markers = detectMarkers(frame.gray, frame.width, frame.height, ids);
        if (!isTrackingLost(markers, block)) {
          const solved = solveMarkerHomography(markers, frameMarkers);
          if (solved.ok) {
            const smoothed = smoother.filter(solved.H, t, { width: frame.width, height: frame.height, ref: solved.ref });
            found = { H: smoothed, ref: solved.ref };
          }
        }
      }
      const held = hold.update(found?.H ?? null, t, found?.ref ?? null);
      if (!found) smoother.reset();
      pairing.finish(frame.index, held.H ? { H: held.H, ref: held.extra } : null);
    }
    const shown = pairing.current();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#000';
    g.fillRect(0, 0, canvas.width, canvas.height);
    if (shown) {
      // Show the full picture to cover the canvas; s maps picture px -> CSS px.
      const p = shown.frame;
      const pw = p.picture.width;
      const ph = p.picture.height;
      const s = Math.max(cssW / pw, cssH / ph);
      const ox = (cssW - pw * s) / 2;
      const oy = (cssH - ph * s) / 2;
      g.setTransform(s * dpr, 0, 0, s * dpr, ox * dpr, oy * dpr);
      g.drawImage(p.picture, 0, 0);
      g.setTransform(1, 0, 0, 1, 0, 0);
      tracking = Boolean(shown.H);
      if (shown.H) {
        const Hpic = scaleHomography(shown.H.H, p.width, p.height, pw, ph);
        Hcss = multiply3([s, 0, ox, 0, s, oy, 0, 0, 1], Hpic);
        const front = Math.sign(homogeneousW(Hcss, shown.H.ref)) || 1;
        const view = { x0: 0, y0: 0, x1: cssW, y1: cssH };
        const region = layerRegion(Hcss, W, H, view, { dpr, maxPx: LAYER_MAX_PX, front });
        if (region) {
          const lw = Math.max(1, Math.ceil(region.w * region.k));
          const lh = Math.max(1, Math.ceil(region.h * region.k));
          if (layer.width < lw || layer.height < lh || layer.width > 2 * lw || layer.height > 2 * lh) {
            layer.width = lw;
            layer.height = lh;
          }
          lg.setTransform(1, 0, 0, 1, 0, 0);
          lg.clearRect(0, 0, layer.width, layer.height);
          lg.setTransform(region.k, 0, 0, region.k, -region.k * region.x, -region.k * region.y);
          call(app.lens.draw, lg, api, time);
          const mesh = adaptiveLayerMesh(Hcss, W, H, { view, front });
          drawLayer(g, layer, region, mesh, dpr);
        }
        gestures.setHomography(Hcss);
      } else {
        Hcss = null;
      }
    } else {
      tracking = false;
    }
    gestures.setActive(tracking && client.touchesAllowed());
    setStatus();
    win.requestAnimationFrame(loop);
  }
  win.requestAnimationFrame(loop);

  const handle = {
    client,
    canvas,
    get status() {
      return root.dataset.status;
    },
    get phoneId() {
      return client.phoneId;
    },
    get block() {
      return block;
    },
    /** Test hook: where a scene point appears on the lens, in CSS px relative to the canvas. */
    sceneToCss: (p) => (Hcss ? mapPoint(Hcss, p) : null),
    cssToScene: (p) => (Hcss ? unmapPoint(Hcss, p) : null),
    dropLink: () => client.dropLink(),
  };
  if (search.has('test')) win.loupeLens = handle;
  return handle;
}
