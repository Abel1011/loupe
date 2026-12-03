// Screen page (the host): draws the app's shared scene, the marker frame
// above it, and the join QR code; hosts the room and passes phone messages to
// the app. Keeps drawing while it reconnects.

import { loadApp } from '../ui/app-loader.js';
import { showError, createStatus } from '../ui/panel.js';
import { createAudio } from '../ui/audio.js';
import { createRoomClient, roomUrl } from '../network/room-client.js';
import { fitScene } from '../core/layout.js';
import { buildJoinUrl } from '../core/url.js';
import { buildMarkerFrame, blockIndexForScreen, markerSize } from '../core/markers/frame.js';
import { drawMarkerFrame } from './marker-frame.js';
import { renderJoinQr } from './join-qr.js';

function randomRoomId() {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
}

/**
 * startScreen({ root, search, location })
 * With the `test` parameter, exposes window.loupeScreen for tests/browser.html.
 */
export async function startScreen({ root, search, location = globalThis.location }) {
  const app = await loadApp(search, { root, origin: location.origin });
  if (!app) return null;
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const { width: W, height: H } = app.scene;
  const roomId = randomRoomId();

  const canvas = doc.createElement('canvas');
  canvas.className = 'loupe-screen-canvas';
  root.appendChild(canvas);
  const g = canvas.getContext('2d');
  const joinPanel = doc.createElement('div');
  joinPanel.className = 'loupe-join';
  root.appendChild(joinPanel);
  const status = createStatus(root);
  root.dataset.room = roomId;
  root.dataset.status = 'connecting';

  // Join link and QR code.
  const join = buildJoinUrl({ ownOrigin: location.origin, publicParam: search.get('public'), roomId, appPath: search.get('app') });
  if (join.error) showError(root, join.error);
  const qr = renderJoinQr(joinPanel, join.url);
  root.dataset.joinUrl = join.url;
  root.dataset.qr = qr.ok ? 'drawn' : 'failed';

  const phones = new Set();
  let markers = null;
  const client = createRoomClient({ url: roomUrl(location), role: 'host', roomId, appChannel: app.id });
  const api = {
    scene: { width: W, height: H },
    roomId,
    audio: createAudio(),
    phones: () => [...phones],
    sendToPhone: (phoneId, body) => client.sendToPhone(phoneId, body),
    sendToAll: (body) => client.sendToAll(body),
    sendRetained: (key, body) => client.sendRetained(key, body),
  };
  const call = (fn, ...args) => {
    if (typeof fn !== 'function') return;
    try {
      fn.call(app.screen, ...args);
    } catch (error) {
      console.error('Loupe app error (screen)', error);
    }
  };

  client.on('screen', (number) => {
    const block = blockIndexForScreen(number);
    markers = buildMarkerFrame(W, H, block);
    root.dataset.screenNumber = String(number);
    root.dataset.block = String(block);
  });
  client.on('joined', (phoneId) => {
    phones.add(phoneId);
    call(app.screen.onJoin, phoneId, api);
  });
  client.on('left', (phoneId) => {
    phones.delete(phoneId);
    call(app.screen.onLeave, phoneId, api);
  });
  client.on('message', ({ body, from, retained }) => call(app.screen.onMessage, body, { from, retained }, api));
  client.on('status', (s) => {
    root.dataset.status = s;
    if (s === 'reconnecting') status.show('Reconnecting to the room…');
    else if (s === 'conflict') status.show(`Another screen is using room "${roomId}". Reload this page to start a new room.`);
    else status.hide();
  });

  call(app.screen.setup, api);
  client.start();

  // Place the join panel inside the scene, clear of the marker frame.
  function layout() {
    const dpr = win.devicePixelRatio || 1;
    const cssW = root.clientWidth || win.innerWidth;
    const cssH = root.clientHeight || win.innerHeight;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const fit = fitScene(W, H, cssW, cssH);
    const inset = (markerSize(W, H) * 1.5) * fit.scale;
    joinPanel.style.right = `${fit.offsetX + inset}px`;
    joinPanel.style.bottom = `${fit.offsetY + inset}px`;
    joinPanel.style.maxWidth = `${Math.max(120, W * fit.scale * 0.22)}px`;
    return { dpr, fit };
  }
  let view = layout();
  win.addEventListener('resize', () => {
    view = layout();
  });

  function frame(time) {
    const { dpr, fit } = view;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#111';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.setTransform(dpr * fit.scale, 0, 0, dpr * fit.scale, dpr * fit.offsetX, dpr * fit.offsetY);
    g.save();
    g.beginPath();
    g.rect(0, 0, W, H);
    g.clip();
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    call(app.screen.draw, g, api, time);
    g.restore();
    // The marker frame is drawn last, so the app cannot cover it.
    if (markers) drawMarkerFrame(g, markers);
    win.requestAnimationFrame(frame);
  }
  win.requestAnimationFrame(frame);

  const handle = {
    roomId,
    joinUrl: join.url,
    client,
    get screenNumber() {
      return client.screenNumber;
    },
    get block() {
      return markers ? blockIndexForScreen(client.screenNumber) : null;
    },
    canvas,
    dropLink: () => client.dropLink(),
  };
  if (search.has('test')) win.loupeScreen = handle;
  return handle;
}
