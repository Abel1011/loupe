// Screen page (the host): draws the app's shared scene, the marker frame
// above it, and the join QR code; hosts the room and passes phone messages to
// the app. Keeps drawing while it reconnects. Starts the App's optional
// Features with a Feature_Context each (draw stages, Marker_Frame settings,
// scene pictures, phones, room, metrics, buttons).

import { loadApp } from '../ui/app-loader.js';
import { showError, createStatus } from '../ui/panel.js';
import { createMount, fillCanvas } from '../ui/mount.js';
import { createAudio } from '../ui/audio.js';
import { startFeatures } from '../ui/feature-loader.js';
import { createScreenSlots, screenButtonPlacement, SCREEN_MIN_PX } from '../ui/slots.js';
import { createMetricsStore } from '../ui/metrics.js';
import { createRoomClient, roomUrl } from '../network/room-client.js';
import { fitScene } from '../core/layout.js';
import { buildJoinUrl } from '../core/url.js';
import { buildMarkerFrame, blockIndexForScreen, markerLayout, markerSize } from '../core/markers/frame.js';
import { featuresForPage } from '../core/features/registry.js';
import { PHONE_COLORS, phoneColor as paletteColor } from '../core/features/palette.js';
import { drawMarkerFrame } from './marker-frame.js';
import { renderJoinQr } from './join-qr.js';

/** Retained key of the Marker_Frame size message on "loupe:phone" (design Adjustment 13). */
export const MARKER_FRAME_KEY = 'marker-frame';

/** Names of the baseline screen metrics (Req 7.9, 20.4). */
export const SCREEN_METRICS = Object.freeze({
  fps: 'fps',
  phones: 'phones',
  markerSize: 'marker size',
  roomMessages: 'room messages',
});

const METRICS_WINDOW_MS = 1000;
// Width of the strip kept free at the right edge for screen buttons when no
// margin around the scene can hold them.
const BUTTON_STRIP_PX = SCREEN_MIN_PX + 12;

function randomRoomId() {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
}

/** Adds fn to a hook list and returns the function that removes it again. */
function register(list, name, fn, hook) {
  if (typeof fn !== 'function') throw new TypeError(`${hook}: expected a function`);
  const entry = { name, fn };
  list.push(entry);
  return () => {
    const i = list.indexOf(entry);
    if (i >= 0) list.splice(i, 1);
  };
}

/**
 * startScreen(options) renders the screen into `root` and resolves to a
 * handle with stop(), which removes everything it added (canvas, QR code,
 * messages, listeners, Features) and closes the room link.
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
 *   importModule   how to import an app given by path (default: dynamic import)
 *   importFeature  how to import a Feature_Module by name (default: dynamic
 *              import of lib/features/<name>/index.js); a test seam
 *
 * The handle also has `metrics` (the page's Metrics_Store), `features` (the
 * Feature_Apis by name) and `results` ([{ name, ok, error }] per Feature).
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
  const screenFeatures = featuresForPage(app, 'screen');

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

  // Metrics_Store with the baseline screen numbers (Req 7.9, 20.4).
  const metrics = createMetricsStore();
  let roomMessages = 0; // messages sent and received in the current window
  const countMessage = () => {
    roomMessages++;
  };

  // Marker_Frame settings (Req 3.3, 3.4). The loop draws `markers` with
  // `frame`, so a change shows from the next animation frame on.
  const frame = { size: markerSize(W, H), dark: '#000', light: '#fff', shown: true, band: false };
  const insetOf = () => (frame.band ? frame.size : 0);
  let frameSeq = 0;
  let block = null;
  let markers = null;

  const phones = new Set();
  // Phone_Colour by phone id (Req 7.7). A resumed phone keeps its id, so it
  // keeps its colour; a colour is freed when its phone leaves.
  const colors = new Map();
  const client = createRoomClient({ url: roomUrl(location, options.relay), role: 'host', roomId, appChannel: app.id });
  mount.onStop(() => client.close());
  const api = {
    scene: { width: W, height: H },
    roomId,
    audio: createAudio(),
    phones: () => [...phones],
    sendToPhone: (phoneId, body) => {
      countMessage();
      return client.sendToPhone(phoneId, body);
    },
    sendToAll: (body) => {
      countMessage();
      return client.sendToAll(body);
    },
    sendRetained: (key, body) => {
      countMessage();
      return client.sendRetained(key, body);
    },
    features: {},
  };
  const call = (fn, ...args) => {
    if (typeof fn !== 'function' || mount.stopped) return;
    try {
      fn.call(app.screen, ...args);
    } catch (error) {
      console.error('Loupe app error (screen)', error);
    }
  };
  // The same guard for Feature code (Req 3.7): an error is logged with the
  // Feature's name and the page keeps drawing.
  const callFeature = (name, fn, ...args) => {
    if (typeof fn !== 'function' || mount.stopped) return undefined;
    try {
      return fn(...args);
    } catch (error) {
      console.error(`Loupe feature error (screen, ${name})`, error);
      return undefined;
    }
  };

  // Feature hook lists, in Feature load order.
  const hooks = { under: [], over: [], page: [], join: [], leave: [] };
  const runStage = (list, gc, ...args) => {
    for (const { name, fn } of [...list]) {
      gc.save();
      callFeature(name, fn, gc, ...args);
      gc.restore();
    }
  };
  const runEvent = (list, ...args) => {
    for (const { name, fn } of [...list]) callFeature(name, fn, ...args);
  };

  function assignColor(phoneId) {
    if (colors.has(phoneId)) return colors.get(phoneId);
    const used = new Set(colors.values());
    let index = PHONE_COLORS.findIndex((c) => !used.has(c));
    if (index < 0) index = colors.size;
    const color = paletteColor(index);
    colors.set(phoneId, color);
    return color;
  }
  function sendColor(phoneId) {
    const color = colors.get(phoneId);
    if (!color) return;
    countMessage();
    client.library.sendToPhone(phoneId, { color });
  }

  client.on('screen', (number) => {
    block = blockIndexForScreen(number);
    markers = buildMarkerFrame(W, H, block, frame.size, insetOf());
    mount.data('screenNumber', String(number));
    mount.data('block', String(block));
    // Back in the room after a drop: every phone gets its colour again.
    for (const phoneId of phones) sendColor(phoneId);
  });
  client.on('joined', (phoneId) => {
    countMessage();
    phones.add(phoneId);
    const color = assignColor(phoneId);
    sendColor(phoneId);
    metrics.set(SCREEN_METRICS.phones, phones.size, '');
    runEvent(hooks.join, phoneId, { color });
    call(app.screen.onJoin, phoneId, api);
  });
  client.on('left', (phoneId) => {
    countMessage();
    phones.delete(phoneId);
    const color = colors.get(phoneId) ?? null;
    colors.delete(phoneId);
    metrics.set(SCREEN_METRICS.phones, phones.size, '');
    runEvent(hooks.leave, phoneId, { color });
    call(app.screen.onLeave, phoneId, api);
  });
  client.on('message', ({ body, from, retained }) => {
    countMessage();
    call(app.screen.onMessage, body, { from, retained }, api);
  });
  client.on('status', (s) => {
    mount.data('status', s);
    if (s === 'reconnecting') status.show('Reconnecting to the room…');
    else if (s === 'conflict') status.show(`Another screen is using room "${roomId}". Reload this page to start a new room.`);
    else status.hide();
  });

  // ---------- layout ----------

  let slots = null;
  let view = null;
  const sceneRect = () => {
    const fit = view?.fit ?? { scale: 1, offsetX: 0, offsetY: 0 };
    return { left: fit.offsetX, top: fit.offsetY, width: W * fit.scale, height: H * fit.scale };
  };

  // Place the join panel inside the scene, clear of the marker frame: the
  // frame's band is one quiet-zone box (4/3 of the Marker_Size) wide, so an
  // inset of 1.5 Marker_Sizes keeps the panel off every Marker at any size.
  function layout() {
    const dpr = win.devicePixelRatio || 1;
    const cssW = root.clientWidth || win.innerWidth;
    const cssH = root.clientHeight || win.innerHeight;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    let fit = fitScene(W, H, cssW, cssH);
    // The scene is centred, so its right margin equals its left one.
    let rightMargin = fit.offsetX;
    if (slots && slots.count > 0) {
      // Screen buttons sit outside the scene (Req 5.6): leave a strip at the
      // right edge when no margin around the scene can hold them.
      const scene = { left: fit.offsetX, top: fit.offsetY, width: W * fit.scale, height: H * fit.scale };
      if (!screenButtonPlacement({ viewW: cssW, viewH: cssH, scene, count: slots.count }).fits) {
        fit = fitScene(W, H, Math.max(cssW - BUTTON_STRIP_PX, 1), cssH);
        rightMargin = cssW - (fit.offsetX + W * fit.scale);
      }
    }
    const inset = frame.size * 1.5 * fit.scale;
    joinPanel.style.right = `${rightMargin + inset}px`;
    joinPanel.style.bottom = `${fit.offsetY + inset}px`;
    joinPanel.style.maxWidth = `${Math.max(120, W * fit.scale * 0.22)}px`;
    view = { dpr, fit, cssW, cssH };
    // Where the scene sits in the canvas, in canvas pixels, for the Simulator's True_Pose.
    canvas.dataset.scene = `${W} ${H} ${dpr * fit.scale} ${dpr * fit.offsetX} ${dpr * fit.offsetY}`;
    slots?.relayout();
    return view;
  }

  if (screenFeatures.length) {
    slots = createScreenSlots(mount, {
      sceneRect,
      guard: (fn) => fn(),
      onChange: () => layout(),
    });
  }
  layout();
  // Follow the element's own size (it may change without the window resizing).
  if (win.ResizeObserver) {
    const observer = new win.ResizeObserver(() => layout());
    observer.observe(root);
    mount.onStop(() => observer.disconnect());
  } else {
    mount.listen(win, 'resize', () => layout());
  }

  // ---------- Feature_Context ----------

  let lastTime = 0;
  let rendering = false;

  const markerFrame = Object.freeze({
    getSize: () => frame.size,
    /**
     * Sets the Marker_Size in scene units. Sends the retained "marker-frame"
     * message { size, seq } on "loupe:phone" first, then draws the new frame
     * from the next animation frame. Throws when the four corners do not fit.
     */
    setSize(size) {
      if (!(Number.isFinite(size) && size > 0)) throw new TypeError(`markerFrame.setSize: expected a positive number, got ${size}`);
      markerLayout(W, H, block ?? 0, size, frame.band ? size : 0); // throws when the size does not fit the scene
      if (size === frame.size) return;
      frameSeq++;
      countMessage();
      client.library.sendRetained(MARKER_FRAME_KEY, frame.band ? { size, seq: frameSeq, inset: size } : { size, seq: frameSeq });
      frame.size = size;
      if (block !== null) markers = buildMarkerFrame(W, H, block, size, insetOf());
      metrics.set(SCREEN_METRICS.markerSize, frame.size, 'scene px');
      layout();
    },
    getColors: () => ({ dark: frame.dark, light: frame.light }),
    /** Sets the Marker colours as CSS colours: dark for the border and 1 bits, light for the rest. */
    setColors(dark, light) {
      if (typeof dark !== 'string' || !dark || typeof light !== 'string' || !light) {
        throw new TypeError('markerFrame.setColors: expected two CSS colour strings');
      }
      frame.dark = dark;
      frame.light = light;
    },
    isBand: () => frame.band,
    /**
     * Turns the light band on or off (Faint_Markers). On: a band one Marker_Size wide in the
     * light colour along the scene edge, and the Markers sit inside it. The retained
     * "marker-frame" message then carries `inset`. Off: the frame is as without a band.
     */
    setBand(on) {
      on = Boolean(on);
      if (on === frame.band) return;
      if (on) markerLayout(W, H, block ?? 0, frame.size, frame.size); // throws when it does not fit
      frameSeq++;
      countMessage();
      client.library.sendRetained(MARKER_FRAME_KEY, on ? { size: frame.size, seq: frameSeq, inset: frame.size } : { size: frame.size, seq: frameSeq });
      frame.band = on;
      if (block !== null) markers = buildMarkerFrame(W, H, block, frame.size, insetOf());
    },
    isShown: () => frame.shown,
    setShown(shown) {
      frame.shown = Boolean(shown);
    },
  });

  /**
   * renderScene({ width, height, withFrame }) -> an offscreen canvas of the
   * App's scene (and the Feature scene stages) at the requested size, with
   * the Marker_Frame as shown on the page when withFrame is true.
   */
  function renderScene({ width = W, height = H, withFrame = false } = {}) {
    if (!(Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0)) {
      throw new TypeError('renderScene: width and height must be positive numbers');
    }
    if (rendering) throw new Error('renderScene: already rendering the scene');
    const out = doc.createElement('canvas');
    out.width = Math.round(width);
    out.height = Math.round(height);
    const gc = out.getContext('2d');
    rendering = true;
    try {
      gc.setTransform(out.width / W, 0, 0, out.height / H, 0, 0);
      gc.fillStyle = '#fff';
      gc.fillRect(0, 0, W, H);
      runStage(hooks.under, gc, lastTime);
      gc.save();
      call(app.screen.draw, gc, api, lastTime);
      gc.restore();
      runStage(hooks.over, gc, lastTime);
      if (withFrame && markers) drawMarkerFrame(gc, markers, { dark: frame.dark, light: frame.light, shown: frame.shown, inset: insetOf(), sceneW: W, sceneH: H });
    } finally {
      rendering = false;
    }
    return out;
  }

  function featureRoom(name) {
    const handle = client.feature(name);
    const counted = (fn) => (...args) => {
      const sent = fn(...args);
      countMessage();
      return sent;
    };
    return Object.freeze({
      channel: handle.channel,
      sendToPhone: counted(handle.sendToPhone),
      sendToAll: counted(handle.sendToAll),
      sendRetained: counted(handle.sendRetained),
      removeRetained: counted(handle.removeRetained),
      on(fn) {
        if (typeof fn !== 'function') throw new TypeError('room.on: expected a function');
        return handle.on((message) => {
          countMessage();
          callFeature(name, fn, message);
        });
      },
    });
  }

  function makeContext(name) {
    return {
      page: 'screen',
      name,
      scene: { width: W, height: H },
      roomId,
      onDrawUnderScene: (fn) => register(hooks.under, name, fn, 'onDrawUnderScene'),
      onDrawOverScene: (fn) => register(hooks.over, name, fn, 'onDrawOverScene'),
      onDrawPage: (fn) => register(hooks.page, name, fn, 'onDrawPage'),
      markerFrame,
      renderScene,
      onPhoneJoin: (fn) => register(hooks.join, name, fn, 'onPhoneJoin'),
      onPhoneLeave: (fn) => register(hooks.leave, name, fn, 'onPhoneLeave'),
      phones: () => [...phones],
      phoneColor: (phoneId) => colors.get(phoneId) ?? null,
      room: featureRoom(name),
      metrics,
      /** A button outside the scene, at least 32×32 CSS px (Req 5.6); returns its remove function. */
      buttonSlot: (spec) => {
        const press = spec?.onPress;
        const guarded = typeof press === 'function' ? { ...spec, onPress: () => callFeature(name, press) } : spec;
        return slots.buttonSlot(guarded);
      },
      /** fn wrapped in the page guard: errors are logged with the Feature's name, calls after stop() do nothing. */
      guard: (fn) => {
        if (typeof fn !== 'function') throw new TypeError(`Feature "${name}": guard needs a function`);
        return (...args) => callFeature(name, fn, ...args);
      },
      root,
      document: doc,
      window: win,
    };
  }

  metrics.set(SCREEN_METRICS.fps, 0, 'frames/s');
  metrics.set(SCREEN_METRICS.phones, 0, '');
  metrics.set(SCREEN_METRICS.markerSize, frame.size, 'scene px');
  metrics.set(SCREEN_METRICS.roomMessages, 0, 'msg/s');

  // Features start after the App is validated and before its setup (Req 2.2).
  const loaded = await startFeatures({
    page: 'screen',
    app,
    makeContext,
    importFeature: options.importFeature,
    root,
  });
  mount.onStop(() => loaded.stopAll());
  api.features = loaded.api;

  call(app.screen.setup, api);
  client.start();

  let windowStart = null;
  let framesInWindow = 0;
  mount.loop((time) => {
    lastTime = time;
    const { dpr, fit, cssW, cssH } = view;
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
    if (hooks.under.length) runStage(hooks.under, g, time);
    call(app.screen.draw, g, api, time);
    if (hooks.over.length) runStage(hooks.over, g, time);
    g.restore();
    // The marker frame is drawn after the scene, so neither the app nor a
    // Feature's scene stage can cover it.
    if (markers) drawMarkerFrame(g, markers, { dark: frame.dark, light: frame.light, shown: frame.shown, inset: insetOf(), sceneW: W, sceneH: H });
    if (hooks.page.length) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      runStage(hooks.page, g, time, { width: cssW, height: cssH, scene: sceneRect() });
    }

    // Baseline metrics, once per second.
    framesInWindow++;
    if (windowStart === null) windowStart = time;
    const elapsed = time - windowStart;
    if (elapsed >= METRICS_WINDOW_MS) {
      metrics.set(SCREEN_METRICS.fps, Math.round((framesInWindow * 1000 * 10) / elapsed) / 10, 'frames/s');
      metrics.set(SCREEN_METRICS.roomMessages, Math.round((roomMessages * 1000 * 10) / elapsed) / 10, 'msg/s');
      framesInWindow = 0;
      roomMessages = 0;
      windowStart = time;
    }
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
    metrics,
    features: loaded.api,
    results: loaded.results,
    dropLink: () => client.dropLink(),
    /** Removes everything startScreen added, stops the Features and closes the room link. */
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
