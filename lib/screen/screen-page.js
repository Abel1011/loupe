// Screen page (the host): draws the app's shared scene, the marker frame
// above it, and the join QR code; hosts the room and passes phone messages to
// the app. Keeps drawing while it reconnects.

import { loadApp } from '../ui/app-loader.js';
import { showError, createStatus } from '../ui/panel.js';
import { createMount, fillCanvas } from '../ui/mount.js';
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
 * startScreen(options) renders the screen into `root` and resolves to a
 * handle with stop(), which removes everything it added (canvas, QR code,
 * messages, listeners) and closes the room link.
 *
 * options:
 *   root       the element to render into (it is made position: relative)
 *   app        the app: an imported module, the app object, or a module path;
 *              defaults to the `app` URL parameter
 *   relay      the relay server (http(s) or ws(s) URL); defaults to the page's own server
 *   publicUrl  public HTTPS address for the join link; defaults to the `public` URL parameter
 *   lensPath   path of the lens page on that address (default /lens)
 *   appPath    `app` parameter added to the join link (default: the app path, if any)
 *   search     URL parameters (default: the page's own)
 *   importModule  how to import an app given by path (default: dynamic import)
 *
 * On failure the handle has ok: false and an error message; stop() still
 * removes the error shown.
 * With the `test` URL parameter, exposes window.loupeScreen for tests/browser.html.
 */
export async function startScreen(options = {}) {
  const { root, location = globalThis.location } = options;
  const search = options.search ?? new URLSearchParams(location?.search ?? '');
  const mount = createMount(root);
  const { doc, win } = mount;
  const fail = (error) => ({ ok: false, error, stop: () => mount.stop() });
  let loadError = null;
  const app = await loadApp(search, {
    root,
    origin: location.origin,
    app: options.app ?? null,
    ...(options.importModule ? { importModule: options.importModule } : {}),
    onError: (text) => {
      loadError = text;
      mount.adopt(showError(root, text));
    },
  });
  if (!app) return fail(loadError);
  const { width: W, height: H } = app.scene;
  const roomId = randomRoomId();

  mount.position();
  const canvas = fillCanvas(mount.element('canvas', 'loupe-screen-canvas'));
  const g = canvas.getContext('2d');
  const joinPanel = mount.element('div', 'loupe-join');
  joinPanel.style.position = 'absolute';
  const status = createStatus(root);
  mount.adopt(status.element);
  mount.data('room', roomId);
  mount.data('status', 'connecting');

  // Join link and QR code.
  const appPath = options.appPath ?? (typeof options.app === 'string' ? options.app : options.app ? null : search.get('app'));
  const join = buildJoinUrl({
    ownOrigin: location.origin,
    publicParam: options.publicUrl ?? search.get('public'),
    roomId,
    appPath,
    lensPath: options.lensPath ?? '/lens',
  });
  if (join.error) mount.adopt(showError(root, join.error));
  const qr = renderJoinQr(joinPanel, join.url);
  mount.data('joinUrl', join.url);
  mount.data('qr', qr.ok ? 'drawn' : 'failed');

  const phones = new Set();
  let markers = null;
  const client = createRoomClient({ url: roomUrl(location, options.relay), role: 'host', roomId, appChannel: app.id });
  mount.onStop(() => client.close());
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
    if (typeof fn !== 'function' || mount.stopped) return;
    try {
      fn.call(app.screen, ...args);
    } catch (error) {
      console.error('Loupe app error (screen)', error);
    }
  };

  client.on('screen', (number) => {
    const block = blockIndexForScreen(number);
    markers = buildMarkerFrame(W, H, block);
    mount.data('screenNumber', String(number));
    mount.data('block', String(block));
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
    mount.data('status', s);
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
  // Follow the element's own size (it may change without the window resizing).
  if (win.ResizeObserver) {
    const observer = new win.ResizeObserver(() => {
      view = layout();
    });
    observer.observe(root);
    mount.onStop(() => observer.disconnect());
  } else {
    mount.listen(win, 'resize', () => {
      view = layout();
    });
  }

  mount.loop((time) => {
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
  });

  const handle = {
    ok: true,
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
    /** Removes everything startScreen added and closes the room link. */
    stop: () => mount.stop(),
  };
  if (search.has('test')) {
    win.loupeScreen = handle;
    mount.onStop(() => {
      if (win.loupeScreen === handle) delete win.loupeScreen;
    });
  }
  return handle;
}
