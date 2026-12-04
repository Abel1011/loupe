// Screen page (the host): draws the app's shared scene inside the marker frame (a light
// strip with the markers along the window edges), and the join QR code; hosts the room and passes phone messages to
// the app. Keeps drawing while it reconnects. Starts the App's optional
// Features with a Feature_Context each (draw stages, Marker_Frame settings,
// scene pictures, phones, room, metrics, buttons).

import { loadApp } from '../ui/app-loader.js';
import { showError, createStatus } from '../ui/panel.js';
import { createMount, fillCanvas } from '../ui/mount.js';
import { createAudio } from '../ui/audio.js';
import { startFeatures } from '../ui/feature-loader.js';
import { createScreenSlots, SCREEN_MIN_PX } from '../ui/slots.js';
import { createMetricsStore } from '../ui/metrics.js';
import { createRoomClient, roomUrl } from '../network/room-client.js';
import { buildJoinUrl } from '../core/url.js';
import { MAX_SCREENS } from '../core/protocol.js';
import { buildWindowFrame, blockIndexForScreen, frameGeometry } from '../core/markers/frame.js';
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
// Width of the column kept free at the right edge for screen buttons, outside the frame.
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
 *   room       the room to host; defaults to the `room` URL parameter. Without it the
 *              screen makes a new room. With it the screen joins that room as its
 *              second or third screen (or creates it), with its own Screen_Number
 *              and Marker block; its join QR code leads to the same room
 *   relay      the relay server (http(s) or ws(s) URL); defaults to the page's own server
 *   publicUrl  public HTTPS address for the join link; defaults to the `public` URL parameter
 *   lensPath   path of the lens page on that address (default /lens)
 *   appPath    `app` parameter added to the join link (default: the app path, if any)
 *   projector  true for a projector: the markers are larger (10% of the window's shorter side
 *              instead of 6.8%); defaults to the `projector` URL parameter (1 or true)
 *   search     URL parameters (default: the page's own)
 *   importModule   how to import an app given by path (default: dynamic import)
 *   importFeature  how to import a Feature_Module by name (default: dynamic
 *              import of lib/features/<name>/index.js); a test seam
 *
 * The handle also has `metrics` (the page's Metrics_Store), `features` (the
 * Feature_Apis by name), `frame` (the Marker side and window rectangle now shown, in scene units) and `results` ([{ name, ok, error }] per Feature).
 *
 * Keyboard: Q shows or hides the join QR code (`joinShown` on the handle).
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
  // A room given to the page is joined as another screen; otherwise a new room.
  const givenRoom = options.room ?? search.get('room');
  const roomId = givenRoom || randomRoomId();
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
  // The screen's keyboard: Q shows or hides the join QR code, unless the key
  // is meant for a text field.
  mount.listen(win, 'keydown', (event) => {
    const el = event.target;
    if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    if (event.key === 'q' || event.key === 'Q') joinPanel.hidden = !joinPanel.hidden;
  });

  // Metrics_Store with the baseline screen numbers (Req 7.9, 20.4).
  const metrics = createMetricsStore();
  let roomMessages = 0; // messages sent and received in the current window
  const countMessage = () => {
    roomMessages++;
  };

  // Marker_Frame settings (Req 3.3, 3.4). The loop draws `markers` with
  // `frame`, so a change shows from the next animation frame on.
  // `light` is the colour of the strip along the window edges and of the Markers' quiet
  // zones and 0 bits; it starts as the App's paper colour. `scale` is the Marker_Scale:
  // the Marker side is `scale` times 6.8% of the window's shorter side (10% on a projector).
  // `faint` is on while a Feature draws faint colours: the strip is deeper then.
  const projectorParam = String(search.get('projector') ?? '').toLowerCase();
  const projector = options.projector ?? (projectorParam === '1' || projectorParam === 'true');
  const frame = { scale: 1, dark: '#000', light: app.look.paper, shown: true, faint: false };
  let geo = null; // frameGeometry of the current window (in canvas pixels) and scale
  let sentKey = null; // what the phones were last told: size, window and faint strip
  let frameSeq = 0;
  let block = null;
  let markers = null;
  const rebuildMarkers = () => {
    markers = block !== null && geo ? buildWindowFrame(geo.win, block, geo.size, { faint: geo.faint }) : null;
  };
  // Tells the phones the Marker size, the window rectangle (both in scene units) and
  // whether the strip is the deeper faint one, when they changed: the retained
  // "marker-frame" message { size, seq, win } plus `faint: true` while faint colours are on.
  const announceFrame = () => {
    const key = JSON.stringify([geo.size, geo.win, geo.faint]);
    if (key === sentKey) return;
    sentKey = key;
    frameSeq++;
    countMessage();
    client.library.sendRetained(MARKER_FRAME_KEY, { size: geo.size, seq: frameSeq, win: geo.win, ...(geo.faint ? { faint: true } : {}) });
    metrics.set(SCREEN_METRICS.markerSize, geo.size, 'scene px');
  };

  const phones = new Set();
  // Phone_Colour by phone id (Req 7.7). A resumed phone keeps its id, so it
  // keeps its colour; a colour is freed when its phone leaves.
  const colors = new Map();
  const phoneColor = (phoneId) => colors.get(phoneId) ?? null;
  const client =createRoomClient({ url: roomUrl(location, options.relay), role: 'host', roomId, appChannel: app.id, addScreen: Boolean(givenRoom) });
  mount.onStop(() => client.close());
  const api = {
    scene: { width: W, height: H },
    roomId,
    /** This screen's Screen_Number (null until the relay gave it). */
    screenNumber: () => client.screenNumber,
    audio: createAudio(),
    phones: () => [...phones],
    /** The Phone_Colour this screen gave a phone of the room, or null for a phone it does not know. */
    phoneColor,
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
    rebuildMarkers();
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
    else if (s === 'room-full') status.show(`Room "${roomId}" already has ${MAX_SCREENS} screens. Close one of them, then reload this page.`);
    else status.hide();
  });

  // ---------- layout ----------

  let slots = null;
  let view = null;
  const sceneRect = () => {
    const fit = view?.fit ?? { scale: 1, offsetX: 0, offsetY: 0 };
    return { left: fit.offsetX, top: fit.offsetY, width: W * fit.scale, height: H * fit.scale };
  };
  // The window of the frame: the whole canvas, less a column at the right edge
  // while screen buttons exist (they sit outside the strip, so they never cover a Marker).
  const frameWidth = (cssW) => (slots && slots.count > 0 ? Math.max(cssW - BUTTON_STRIP_PX, 1) : cssW);
  const frameRect = () => ({ left: 0, top: 0, width: frameWidth(view?.cssW ?? 0), height: view?.cssH ?? 0 });

  // Fits the frame to the canvas: the strip along the window edges, the scene
  // inside it (see frameGeometry, in canvas pixels), and tells the phones when that changed.
  // The 22% limit of the Marker side keeps room for the scene at every Marker_Scale.
  function layout(scale = frame.scale) {
    const dpr = win.devicePixelRatio || 1;
    const cssW = root.clientWidth || win.innerWidth;
    const cssH = root.clientHeight || win.innerHeight;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const frameDev = slots && slots.count > 0 ? Math.max(canvas.width - Math.round(BUTTON_STRIP_PX * dpr), 1) : canvas.width;
    geo = frameGeometry({ sceneW: W, sceneH: H, winW: frameDev, winH: Math.max(canvas.height, 1), scale, projector, faint: frame.faint });
    frame.scale = scale;
    // The page works in CSS px: the same geometry divided by the pixel ratio.
    const fit = { scale: geo.fit.scale / dpr, offsetX: geo.fit.offsetX / dpr, offsetY: geo.fit.offsetY / dpr };
    const frameW = frameDev / dpr;
    const inner = { x: geo.inner.x / dpr, y: geo.inner.y / dpr, w: geo.inner.w / dpr, h: geo.inner.h / dpr };
    // The join panel sits inside the scene, at its bottom-right corner.
    joinPanel.style.right = `${cssW - (fit.offsetX + W * fit.scale) + 12}px`;
    joinPanel.style.bottom = `${cssH - (fit.offsetY + H * fit.scale) + 12}px`;
    joinPanel.style.maxWidth = `${Math.max(120, W * fit.scale * 0.22)}px`;
    view = { dpr, fit, cssW, cssH, frameW, inner };
    // Where the scene sits in the canvas, in canvas pixels, for the Simulator's True_Pose.
    canvas.dataset.scene = `${W} ${H} ${geo.fit.scale} ${geo.fit.offsetX} ${geo.fit.offsetY}`;
    rebuildMarkers();
    announceFrame();
    slots?.relayout();
    return view;
  }

  if (screenFeatures.length) {
    slots = createScreenSlots(mount, {
      sceneRect: frameRect,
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
    /** The Marker side in scene units now (it follows the window and the Marker_Scale). */
    getSize: () => geo.size,
    getScale: () => frame.scale,
    /**
     * Sets the Marker_Scale: the Marker side is scale times 6.8% of the window's shorter side
     * (10% on a projector), at most 22% of it, and the strip along the window edges grows
     * with it while the scene shrinks to fit inside. Sends the retained "marker-frame"
     * message { size, seq, win } on "loupe:phone" first, then draws the new frame from the
     * next animation frame.
     */
    setScale(scale) {
      if (!(Number.isFinite(scale) && scale > 0)) throw new TypeError(`markerFrame.setScale: expected a positive number, got ${scale}`);
      if (scale === frame.scale) return;
      layout(scale);
    },
    isFaint: () => frame.faint,
    /**
     * Turns the deeper strip for faint colours on or off (0.75 marker sides more on every
     * edge). The phones are told in the "marker-frame" message (`faint: true`).
     */
    setFaint(faint) {
      const next = Boolean(faint);
      if (next === frame.faint) return;
      frame.faint = next;
      layout();
    },
    getColors: () => ({ dark: frame.dark, light: frame.light }),
    /** Sets the Marker colours as CSS colours: dark for the border and 1 bits, light for the strip, the quiet zones and the 0 bits. */
    setColors(dark, light) {
      if (typeof dark !== 'string' || !dark || typeof light !== 'string' || !light) {
        throw new TypeError('markerFrame.setColors: expected two CSS colour strings');
      }
      frame.dark = dark;
      frame.light = light;
    },
    isShown: () => frame.shown,
    setShown(shown) {
      frame.shown = Boolean(shown);
    },
  });

  /**
   * Paints the whole canvas as the page shows it, into a context whose units are
   * canvas pixels divided by (kx, ky): the paper of the strip, the App's background
   * inside it, the scene (App and Feature scene stages), then the Markers
   * in the strip, which lie outside the scene so nothing covers them.
   */
  function paintWindow(gc, time, kx, ky) {
    const { fit, cssW, cssH, inner } = view;
    gc.setTransform(kx, 0, 0, ky, 0, 0);
    // The whole canvas in paper, the inner rectangle in the App's background. Without the
    // frame there is no strip: the whole canvas is the background.
    gc.fillStyle = frame.shown ? frame.light : app.look.background;
    gc.fillRect(0, 0, cssW + 1, cssH + 1); // one more pixel: the canvas size is rounded
    if (frame.shown) {
      gc.fillStyle = app.look.background;
      gc.fillRect(inner.x, inner.y, inner.w, inner.h);
    }
    gc.setTransform(kx * fit.scale, 0, 0, ky * fit.scale, kx * fit.offsetX, ky * fit.offsetY);
    gc.save();
    gc.beginPath();
    gc.rect(0, 0, W, H);
    gc.clip();
    gc.fillStyle = '#fff';
    gc.fillRect(0, 0, W, H);
    runStage(hooks.under, gc, time);
    call(app.screen.draw, gc, api, time);
    runStage(hooks.over, gc, time);
    gc.restore();
    // The marker frame is drawn after the scene, so neither the app nor a
    // Feature's scene stage can cover it.
    if (markers) drawMarkerFrame(gc, markers, { dark: frame.dark, light: frame.light, shown: frame.shown });
  }

  /**
   * renderScene({ width, height, withFrame }) -> an offscreen canvas of the
   * App's scene (and the Feature scene stages) at the requested size. With
   * withFrame true the canvas is instead the whole window as the page shows it
   * (background, strip, scene and Markers) scaled to width x height; give it
   * the window's aspect ratio.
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
      if (withFrame) {
        paintWindow(gc, lastTime, out.width / view.cssW, out.height / view.cssH);
      } else {
        gc.setTransform(out.width / W, 0, 0, out.height / H, 0, 0);
        gc.fillStyle = '#fff';
        gc.fillRect(0, 0, W, H);
        runStage(hooks.under, gc, lastTime);
        gc.save();
        call(app.screen.draw, gc, api, lastTime);
        gc.restore();
        runStage(hooks.over, gc, lastTime);
      }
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
      look: { ...app.look },
      roomId,
      onDrawUnderScene: (fn) => register(hooks.under, name, fn, 'onDrawUnderScene'),
      onDrawOverScene: (fn) => register(hooks.over, name, fn, 'onDrawOverScene'),
      onDrawPage: (fn) => register(hooks.page, name, fn, 'onDrawPage'),
      markerFrame,
      renderScene,
      onPhoneJoin: (fn) => register(hooks.join, name, fn, 'onPhoneJoin'),
      onPhoneLeave: (fn) => register(hooks.leave, name, fn, 'onPhoneLeave'),
      phones: () => [...phones],
      phoneColor,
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
  metrics.set(SCREEN_METRICS.markerSize, geo.size, 'scene px');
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
    const { dpr, cssW, cssH } = view;
    paintWindow(g, time, dpr, dpr);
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
    /** True while the join QR code is shown (Q hides and shows it). */
    get joinShown() {
      return !joinPanel.hidden;
    },
    canvas,
    /** The frame now shown: Marker side and window rectangle in scene units (as sent to the phones), the Marker_Scale and whether the strip is the deeper faint one. */
    get frame() {
      return { size: geo.size, win: [...geo.win], scale: frame.scale, faint: geo.faint };
    },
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
