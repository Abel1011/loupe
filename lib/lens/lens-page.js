// Lens page (a phone): finds the screen in each camera picture, computes the
// homography, draws the app's layer over that same picture, and turns touches
// into scene-coordinate events. Camera pictures stay on the phone.
//
// A room may have several screens (up to three), each with its own Marker
// block. The lens looks for the Markers of all of them, follows the one in
// view, and tells the App and the Features when that changes; messages to the
// screen go to the one in view.
//
// Features the App lists start here, before the App's lens setup, each with
// its own Feature_Context (see makeFeatureContext). Every hook list is empty
// for an App without Features, and the frame loop checks the length of each
// list before it builds anything for it, so such an App runs as before.

import { loadApp } from '../ui/app-loader.js';
import { createStatus, showError } from '../ui/panel.js';
import { createMount, fillCanvas, visibleSize } from '../ui/mount.js';
import { createAudio } from '../ui/audio.js';
import { startFeatures } from '../ui/feature-loader.js';
import { createMetricsStore } from '../ui/metrics.js';
import { createLensSlots, permissionButton as createPermissionButton } from '../ui/slots.js';
import { openCamera, createCameraSource } from './camera.js';
import { createRoomClient, roomUrl } from '../network/room-client.js';
import { createDetector } from '../core/markers/detector.js';
import { buildMarkerFrame, buildWindowFrame, isWindowRect, blockIds, blockIndexForScreen, blockRange } from '../core/markers/frame.js';
import { multiply3, mapPoint, unmapPoint, homogeneousW } from '../core/geometry/homography.js';
import {
  isTrackingLost, markersInBlock, createFramePairing, scaleHomography, solveMarkerHomography, createTrackingHold,
  adaptiveLayerMesh, layerRegion,
} from '../core/tracking.js';
import { createHomographyFilter } from '../core/smoothing.js';
import { poseFromHomography } from '../core/features/layer3d/pose.js';
import { resolveFocalLength } from '../core/features/layer3d/index.js';
import { attachGestures } from './gesture-input.js';
import { drawLayer } from './layer.js';

const LAYER_MAX_PX = 2048; // longest side of the offscreen layer canvas
const ZOOM_MIN = 1;
const ZOOM_MAX = 6;
const METRICS_EVERY_MS = 250; // the Metrics_Store is written 4 times a second
const MARKER_FRAME_KEY = 'marker-frame'; // retained library message on loupe:phone
const NO_MARKERS = Object.freeze([]);

/**
 * Names of the baseline lens numbers in the Metrics_Store (Req 20.3), with
 * their units. Written whether or not the `numbers` Feature is enabled.
 */
export const LENS_METRICS = Object.freeze({
  fps: 'fps', // drawn frames per second
  detectMs: 'ms', // detection time per analysed frame (mean over the last 250 ms)
  markers: '', // Markers of the screen in view found in the last analysed frame
  reprojectionPx: 'px', // RMS reprojection error of the last marker fit, detection pixels
  markerSidePx: 'px', // median Marker side in the last analysed frame, detection pixels
  trackingSource: '', // markers | picture | held | none
  link: '', // connecting | connected | reconnecting | host-gone | room-closed | conflict
});

const GESTURE_HANDLER = {
  tap: 'onTap', drag: 'onDrag', dragstart: 'onDrag', dragmove: 'onDrag', dragend: 'onDrag', pinch: 'onPinch', twist: 'onTwist',
};

/**
 * startLens(options) renders the lens into `root` and resolves to a handle
 * with stop(), which removes everything it added (canvas, messages, touch
 * listeners), stops the camera it opened, and closes the room link.
 *
 * options:
 *   root          the element to render into (it is made position: relative)
 *   app           the app: an imported module, the app object, or a module path;
 *                 defaults to the `app` URL parameter
 *   room          the room id; defaults to the `room` URL parameter (from the join link)
 *   relay         the relay server (http(s) or ws(s) URL); defaults to the page's own server
 *   frameSource   where frames come from; by default startLens opens the rear camera.
 *                 frameSource.grab() returns { index, picture (canvas), gray, width, height }
 *                 or null: `picture` is the frame shown (any size); gray, width
 *                 and height describe the detection picture reduced from it.
 *   search        URL parameters (default: the page's own)
 *   importModule  how to import an app given by path (default: dynamic import)
 *   importFeature how to import a Feature_Module by name (default: lib/features/<name>/index.js)
 *   sensors       a Sensor_Source replacing the phone's own sensors and microphone
 *                 (same shape as createFakeSensorSource in tests/fake-dom.js)
 *   truePose      (frameIndex?) -> True_Pose of that frame (default: the latest), given by the Simulator
 *   onFrameResult ({ index, H, source, width, height }) after each analysed frame:
 *                 H is the Homography in use for that frame (scene ->
 *                 detection picture) or null; used by the Simulator for the
 *                 Tracking_Error
 *
 * On failure the handle has ok: false and an error message; stop() still
 * removes what was shown. Used by lens.html and by the simulator (with
 * simulated frames). With the `test` URL parameter, exposes window.loupeLens
 * for tests/browser.html.
 */
export async function startLens(options = {}) {
  const { root, location = globalThis.location, backoffMin, backoffMax, importModule, importFeature } = options;
  const search = options.search ?? new URLSearchParams(location?.search ?? '');
  const mount = createMount(root);
  const { doc, win } = mount;
  const fail = (error) => ({ ok: false, error, stop: () => mount.stop() });
  let loadError = null;
  const app = await loadApp(search, {
    root,
    origin: location.origin,
    app: options.app ?? null,
    ...(importModule ? { importModule } : {}),
    onError: (text) => {
      loadError = text;
      mount.adopt(showError(root, text));
    },
  });
  if (!app) return fail(loadError);
  const { width: W, height: H } = app.scene;
  const roomId = options.room ?? search.get('room');
  if (!roomId) {
    const text = 'Missing "room" parameter: scan the QR code on the screen.';
    mount.adopt(showError(root, text));
    return fail(text);
  }

  // Frames: given (simulator, tests) or from the camera, which stop() closes.
  let frameSource = options.frameSource;
  let cameraStream = null;
  if (!frameSource) {
    const video = mount.element('video');
    video.hidden = true;
    video.muted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    mount.onStop(() => {
      const stream = video.srcObject;
      if (stream?.getTracks) for (const track of stream.getTracks()) track.stop();
      video.srcObject = null;
      cameraStream = null;
    });
    const opened = await openCamera(video, { win });
    if (mount.stopped) return fail('stopped');
    if (!opened.ok) {
      mount.adopt(showError(root, opened.message));
      return fail(opened.message);
    }
    cameraStream = video.srcObject ?? null;
    const camera = createCameraSource(video, { doc });
    mount.onStop(() => camera.stop());
    frameSource = camera;
  }

  mount.position();
  mount.fitVisible(); // the standalone page follows the visible area, not 100vh
  const canvas = fillCanvas(mount.element('canvas', 'loupe-lens-canvas'));
  canvas.style.touchAction = 'none';
  const g = canvas.getContext('2d');
  const hint = createStatus(root, 'loupe-hint');
  const status = createStatus(root);
  mount.adopt(hint.element);
  mount.adopt(status.element);
  // The layer canvas holds the scene region in view at screen sharpness.
  const layer = doc.createElement('canvas');
  const lg = layer.getContext('2d');

  let link = 'connecting'; // connecting | connected | reconnecting | host-gone | room-closed | conflict
  // The screens of the room by Screen_Number (one, or up to MAX_SCREENS). Each
  // has its own Marker block and its own Marker_Frame from its retained
  // "marker-frame" message; the lens tracks the one in view (`current`).
  const screens = new Map();
  let primary = null; // the room's first Screen_Number: messages without a screen tag come from it
  let current = null; // the screen the lens looks at now, or looked at last
  let ids = null; // the Marker ids of every screen of the room
  let tracking = false; // live tracking (Tracking_Lost does not hold)
  let touchable = false; // the shown picture (live or frozen) has a homography
  let Hcss = null; // scene -> CSS px of what is shown, including the view (zoom)
  let shownH = null; // scene -> detection picture of what is shown, or null
  let shownW = 0; // size of that detection picture
  let shownHeight = 0;
  let shownFront = 1; // sign of the homogeneous w of scene points in front of the camera, through Hcss
  let viewW = 0; // the lens view in CSS px
  let viewH = 0;
  let poseCache = { H: null, pose: null }; // the Phone_Pose of the App api, for one shown homography
  let shownSource = null; // markers | picture | held of the shown homography
  let liveSource = 'none'; // the same for the live camera picture, or none
  let myColor = null; // Phone_Colour from the screen
  const pairing = createFramePairing();
  const smoother = createHomographyFilter();
  const hold = createTrackingHold();
  let pickedLayout = null; // index of the layout the markers matched while several layouts are set (null: one layout)
  const detector = createDetector(); // keeps its arrays between frames
  const metrics = createMetricsStore();
  const now = () => (win.performance ?? globalThis.performance ?? Date).now();

  // Feature hook lists. Each is replaced (never changed in place) when a hook
  // is added or removed, so a loop over one is safe while a callback unregisters.
  const hooks = { frame: [], homography: [], tracking: [], under: [], over: [], sources: [], markerFrame: [], screen: [] };
  let featureDetectorOptions = new Map(); // Feature name -> options
  let detectorOptions; // merged options of every Feature, or undefined
  let layoutOverride = null; // layouts set by a Feature to pair detected Markers against
  // The view hook: zoom about a centre, and a frozen frame with its homography.
  const view = { zoom: 1, center: null, frozen: null, version: 0 };
  let frozenCanvas = null;

  const setStatus = () => {
    if (mount.stopped) return;
    const s = link === 'connected' ? (tracking ? 'tracking' : 'tracking-lost') : link;
    mount.data('status', s);
    if (link === 'reconnecting') status.show('Reconnecting…');
    else if (link === 'host-gone') status.show('Screen disconnected, waiting…');
    else if (link === 'room-closed') status.show('This room has closed. Scan the QR code on the screen again.');
    else if (link === 'connecting') status.show('Joining the room…');
    else status.hide();
    if (link === 'connected' && !tracking && !view.frozen) hint.show('Point at the screen');
    else hint.hide();
  };

  const client = createRoomClient({ url: roomUrl(location, options.relay), role: 'phone', roomId, appChannel: app.id, backoffMin, backoffMax });
  mount.onStop(() => client.close());

  // Tools and buttons: the slot manager is made on first use, so an App that
  // adds none gets no extra element.
  let slots = null;
  const runGuarded = (fn) => {
    try {
      fn();
    } catch (error) {
      console.error('Loupe: control handler failed', error);
    }
  };
  const getSlots = () => {
    if (!slots) slots = createLensSlots(mount, { guard: runGuarded, insets: () => mount.insets(), look: app.lens.look ?? null });
    return slots;
  };
  /** Adds an element above the camera canvas and below the Tool_Column, removed when the lens stops; returns remove(). */
  const addElement = (el, who) => {
    if (!el || typeof el !== 'object') throw new TypeError(`${who}: addElement needs an element`);
    if (slots && typeof root.insertBefore === 'function') root.insertBefore(el, slots.container);
    else {
      root.appendChild(el);
      if (slots) root.appendChild(slots.container); // keeps the Tool_Column last
    }
    mount.adopt(el);
    return () => el.remove?.();
  };

  // The mapping of what is shown, for the App api and every Feature_Context alike.
  const toCss = (p) => (Hcss ? mapPoint(Hcss, p) : null);
  const toScenePoint = (p) => (Hcss ? unmapPoint(Hcss, p) : null);
  // The Phone_Colour the screen in view gave (with several screens each gives its own).
  const ownColor = () => current?.color ?? myColor;

  // The scene point under the middle of the view, or null when the view's centre ray misses the screen's plane.
  function viewCenter() {
    const p = toScenePoint({ x: viewW / 2, y: viewH / 2 });
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    return Math.sign(homogeneousW(Hcss, p)) === shownFront ? p : null;
  }

  /**
   * The Phone_Pose of the shown homography with the pure pose code of layer3d and the
   * Focal_Length it uses (the Simulated_Camera's own, else the 68 degree default):
   * { distance, position, angle, R, f }, or null without a homography. distance is the
   * camera's distance to the screen's plane in scene units, position the camera centre in
   * Scene_Space (z > 0 in front of the screen), angle the angle in degrees between the
   * view axis and the screen's normal, R the rotation quaternion and f the Focal_Length
   * in detection picture pixels.
   */
  function phonePose() {
    if (!shownH) return null;
    if (poseCache.H === shownH) return poseCache.pose;
    const tp = typeof options.truePose === 'function' ? options.truePose() : null;
    const camera = tp && tp.f > 0 && tp.width > 0 ? tp.f * (shownW / tp.width) : null;
    const { f } = resolveFocalLength({ width: shownW, height: shownHeight, camera });
    const p = poseFromHomography(shownH, f, { width: shownW, height: shownHeight }, { width: W, height: H });
    // matrix[8] is the cosine between the camera's optical axis and the screen's normal.
    const pose = p
      ? Object.freeze({
        distance: Math.abs(p.position.z),
        position: Object.freeze({ ...p.position }),
        angle: (Math.acos(Math.min(1, Math.abs(p.matrix[8]))) * 180) / Math.PI,
        R: Object.freeze([...p.R]),
        f,
      })
      : null;
    poseCache = { H: shownH, pose };
    return pose;
  }

  const api = {
    scene: { width: W, height: H },
    audio: createAudio(),
    phoneId: () => client.phoneId,
    /** The Screen_Number of the screen in view (or last in view); null before the room answered. */
    screenNumber: () => current?.number ?? null,
    /** Every Screen_Number of the room, its first screen first. */
    screens: () => [...screens.keys()],
    /** To the screen in view (the room's first screen until one was seen). */
    sendToHost: (body) => client.sendToHost(body),
    buttonSlot: (spec) => getSlots().buttonSlot(spec),
    /** Adds the App's own element over the view (same rules as a Feature's addElement); returns remove(). */
    addElement: (el) => addElement(el, 'Loupe app'),
    /** The lens page's document, to make the elements for addElement. */
    document: doc,
    /** True while a Homography is in use: the picture shown is glued to the screen in view. */
    tracking: () => Hcss !== null,
    /** The scene point under a point of the view in CSS px, or null while there is no Homography. */
    toScene: toScenePoint,
    /** Where a scene point appears in the view in CSS px, or null while there is no Homography. */
    toCss,
    /** The scene point under the middle of the view (the plain Aim_Point), or null. */
    viewCenter,
    /** The Phone_Pose { distance, position, angle, R, f } from the Homography in use, or null; see phonePose. */
    pose: phonePose,
    /** This phone's Phone_Colour from the screen in view; null until a screen gave one. */
    myColor: ownColor,
    features: {},
  };
  const call = (fn, ...args) => {
    if (typeof fn !== 'function' || mount.stopped) return;
    try {
      fn.call(app.lens, ...args);
    } catch (error) {
      console.error('Loupe app error (lens)', error);
    }
  };
  // The guard for Feature code: an error is logged with the Feature's name
  // and the lens keeps drawing.
  const featureCall = (name, fn, a, b) => {
    if (mount.stopped) return undefined;
    try {
      return fn(a, b);
    } catch (error) {
      console.error(`Loupe feature error (lens, "${name}")`, error);
      return undefined;
    }
  };
  const runHooks = (list, a, b) => {
    for (let i = 0; i < list.length; i++) featureCall(list[i].name, list[i].fn, a, b);
  };

  const gestures = attachGestures(canvas, {
    sceneW: W,
    sceneH: H,
    deliver: (handler, event) => call(app.lens[handler], event, api),
    // Asked on every touch: touches count as soon as the room and tracking allow them.
    isActive: () => touchable && client.touchesAllowed(),
  });
  mount.onStop(() => gestures.detach());

  // The Marker_Frame of one screen: from its marker-frame message, or the default along the scene edge.
  const rebuildFrame = (screen) => {
    try {
      screen.frameMarkers = screen.frameWin
        ? buildWindowFrame(screen.frameWin, screen.block, screen.frameSize, { faint: screen.frameFaint })
        : buildMarkerFrame(W, H, screen.block, screen.frameSize ?? undefined);
    } catch (error) {
      console.error('Loupe: the screen sent a Marker_Size that does not fit, using the default', error);
      screen.frameWin = null;
      screen.frameFaint = false;
      screen.frameMarkers = buildMarkerFrame(W, H, screen.block);
    }
  };
  const newScreen = (number) => {
    const screen = { number, block: blockIndexForScreen(number), frameMarkers: null, frameWin: null, frameFaint: false, frameSize: null, frameSeq: null, color: null };
    rebuildFrame(screen);
    return screen;
  };

  // Tells the Features the Marker_Frame of a screen, once its marker-frame message came.
  const announceFrame = (screen) => {
    if (!hooks.markerFrame.length || screen.frameSize === null) return;
    const info = { size: screen.frameSize, seq: screen.frameSeq, win: screen.frameWin ? [...screen.frameWin] : null, faint: screen.frameFaint, layout: screen.frameMarkers };
    if (screens.size > 1) info.screen = screen.number;
    runHooks(hooks.markerFrame, info);
  };

  /**
   * Turns the lens to another screen. Tracking starts afresh there, so the filter and the
   * hold never mix two screens; Marker layouts a Feature set were for the old screen, so
   * they go, and the Features hear the new screen's Marker_Frame. sendToHost follows.
   */
  function turnTo(screen) {
    if (!screen || screen === current) return;
    const previous = current;
    current = screen;
    client.setTargetScreen(screen.number);
    mount.data('block', String(screen.block));
    if (previous) {
      smoother.reset();
      hold.reset();
      pickedLayout = null;
      layoutOverride = null;
      announceFrame(screen);
    }
    const change = { screen: screen.number, previous: previous ? previous.number : null };
    if (hooks.screen.length) runHooks(hooks.screen, change);
    call(app.lens.onScreenChange, change, api);
  }

  // The screen whose Markers the frame shows most of; the current one on a tie or when none shows.
  function screenInView(markers) {
    let best = current;
    let most = countInBlock(markers, current.block);
    for (const screen of screens.values()) {
      const n = countInBlock(markers, screen.block);
      if (n > most) {
        best = screen;
        most = n;
      }
    }
    return best;
  }

  client.on('welcome', ({ phoneId }) => {
    mount.data('phone', phoneId);
  });
  // Every screen of the room, the first one first: each keeps what the lens
  // knows of it, and the lens looks for the Markers of all of them.
  client.on('screens', (numbers) => {
    primary = numbers[0];
    const known = new Map(screens);
    screens.clear();
    for (const number of numbers) screens.set(number, known.get(number) ?? newScreen(number));
    ids = new Set();
    for (const screen of screens.values()) for (const id of blockIds(screen.block)) ids.add(id);
    turnTo(current && screens.get(current.number) === current ? current : screens.get(primary));
  });
  client.on('status', (s) => {
    link = s;
    setStatus();
    gestures.setActive(touchable && client.touchesAllowed());
  });
  client.on('stopped', () => {
    if (link !== 'room-closed' && link !== 'conflict') link = 'room-closed';
    setStatus();
  });
  // With several screens the App also learns which screen sent a message (`screen`).
  client.on('message', ({ body, retained, screen }) => call(app.lens.onMessage, body, screen === undefined ? { from: null, retained } : { from: null, retained, screen }, api));
  // Library messages from a screen on loupe:phone: the Phone_Colour and the
  // Marker_Frame size. The size is used as that screen's Marker layout at once
  // (also the one replayed after a join), so tracking is right from the first
  // frame. A message without a screen tag comes from the room's first screen.
  client.on('library', ({ body, retained, screen: from }) => {
    if (!body || typeof body !== 'object') return;
    const screen = screens.get(from ?? primary);
    if (retained === MARKER_FRAME_KEY) {
      if (!screen || !(Number.isFinite(body.size) && body.size > 0)) return;
      screen.frameSize = body.size;
      screen.frameSeq = body.seq ?? null;
      screen.frameWin = isWindowRect(body.win) ? [...body.win] : null;
      screen.frameFaint = body.faint === true;
      rebuildFrame(screen);
      if (screen === current) announceFrame(screen);
    } else if (typeof body.color === 'string') {
      if (screen) screen.color = body.color;
      myColor = body.color;
    }
  });

  // ---- Feature_Context -------------------------------------------------------

  const sensors = options.sensors ?? createSensorSource(win, mount);
  const permissionButtons = new Set();
  mount.onStop(() => {
    for (const pb of permissionButtons) pb.destroy();
    permissionButtons.clear();
  });

  function addHook(listName, name, fn) {
    if (typeof fn !== 'function') throw new TypeError(`Feature "${name}": a hook needs a function`);
    const entry = { name, fn };
    hooks[listName] = [...hooks[listName], entry];
    return () => {
      hooks[listName] = hooks[listName].filter((e) => e !== entry);
    };
  }

  function setView({ zoom, center, frozen } = {}) {
    if (zoom !== undefined) {
      const z = Number(zoom);
      if (!Number.isFinite(z)) throw new TypeError('view.set: zoom must be a number');
      view.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    }
    if (center !== undefined) {
      if (center === null) view.center = null;
      else if (Number.isFinite(center?.x) && Number.isFinite(center?.y)) view.center = { x: center.x, y: center.y };
      else throw new TypeError('view.set: center must be { x, y } in CSS px or null');
    }
    if (frozen === true && !view.frozen) {
      const live = pairing.current();
      if (live) view.frozen = freezePair(live);
    } else if (frozen === false) {
      view.frozen = null;
    }
    view.version++;
    return viewState();
  }
  const viewState = () => ({ zoom: view.zoom, center: view.center ? { ...view.center } : null, frozen: Boolean(view.frozen), frozenTracked: Boolean(view.frozen?.H) });

  // A frozen frame keeps its own copy of the picture: frame sources reuse their canvases.
  function freezePair(pair) {
    const p = pair.frame;
    frozenCanvas ??= doc.createElement('canvas');
    frozenCanvas.width = p.picture.width;
    frozenCanvas.height = p.picture.height;
    frozenCanvas.getContext('2d')?.drawImage(p.picture, 0, 0);
    return { index: pair.index, frame: { ...p, picture: frozenCanvas }, H: pair.H };
  }

  function updateDetectorOptions(name, value) {
    const next = new Map(featureDetectorOptions);
    if (value === null || value === undefined) next.delete(name);
    else if (typeof value === 'object') next.set(name, { ...value });
    else throw new TypeError('detectorOptions.set: expected an object or null');
    featureDetectorOptions = next;
    detectorOptions = next.size ? Object.assign({}, ...next.values()) : undefined;
  }

  function setLayouts(layouts) {
    if (layouts === null || layouts === undefined) {
      layoutOverride = null;
      return;
    }
    const list = Array.isArray(layouts) && layouts.length && !Array.isArray(layouts[0]) && layouts[0]?.corners ? [layouts] : layouts;
    if (!Array.isArray(list) || !list.length || !list.every((l) => Array.isArray(l) && l.length && l.every((m) => Number.isInteger(m?.id) && Array.isArray(m?.corners)))) {
      throw new TypeError('markerLayout.set: expected one or more Marker layouts from buildMarkerFrame');
    }
    layoutOverride = list.map((l) => [...l]);
  }

  function makeFeatureContext(name, order) {
    const room = client.feature(name);
    const subscriptions = new Set();
    const claims = new Set();
    const guard = (fn) => {
      if (typeof fn !== 'function') throw new TypeError(`Feature "${name}": guard needs a function`);
      return (...args) => {
        if (mount.stopped) return undefined;
        try {
          return fn(...args);
        } catch (error) {
          console.error(`Loupe feature error (lens, "${name}")`, error);
          return undefined;
        }
      };
    };
    const addClaim = (claim) => {
      if (!claim || typeof claim.predicate !== 'function') throw new TypeError(`Feature "${name}": an input claim needs a predicate function`);
      const release = gestures.addClaim({
        order,
        predicate: guard(claim.predicate),
        onDown: claim.onDown ? guard(claim.onDown) : undefined,
        onMove: claim.onMove ? guard(claim.onMove) : undefined,
        onUp: claim.onUp ? guard(claim.onUp) : undefined,
      });
      const off = () => {
        if (claims.delete(off)) release();
      };
      claims.add(off);
      return off;
    };
    // inputClaim(claim) -> release; also inputClaim.grab(claim) and
    // inputClaim.release() (releases every claim of this Feature).
    const inputClaim = (claim) => addClaim(claim);
    inputClaim.grab = (claim) => addClaim(typeof claim === 'function' ? { predicate: claim } : claim);
    inputClaim.release = () => {
      for (const off of [...claims]) off();
    };
    // After the Feature stopped: drop what it left behind.
    mount.onStop(() => {
      inputClaim.release();
      for (const off of subscriptions) off();
      subscriptions.clear();
    });

    return {
      name,
      page: 'lens',
      scene: { width: W, height: H },
      look: { ...app.look },
      onFrame: (fn) => addHook('frame', name, fn),
      onHomography: (fn) => addHook('homography', name, fn),
      onTracking: (fn) => addHook('tracking', name, fn),
      addTrackingSource: (fn) => addHook('sources', name, fn),
      onDrawUnderLayer: (fn) => addHook('under', name, fn),
      onDrawOverLayer: (fn) => addHook('over', name, fn),
      /** Adds an element above the camera canvas and below the Tool_Column; returns remove(). */
      addElement: (el) => addElement(el, `Feature "${name}"`),
      view: {
        set: setView,
        clear: () => setView({ zoom: 1, center: null, frozen: false }),
        get: viewState,
      },
      inputClaim,
      deliverGesture(kind, event = {}) {
        const handler = GESTURE_HANDLER[kind];
        if (!handler) throw new TypeError(`Feature "${name}": deliverGesture kind must be tap, drag, pinch or twist`);
        const type = kind === 'drag' ? (event.type ?? 'dragmove') : (event.type ?? kind);
        call(app.lens[handler], { ...event, type, source: name }, api);
      },
      toScene: toScenePoint,
      toCss,
      cameraTrack: () => cameraStream?.getVideoTracks?.()[0] ?? null,
      sensors,
      markerLayout: {
        set: setLayouts,
        get: () => layoutOverride ?? (current?.frameMarkers ? [current.frameMarkers] : []),
        onFrame: (fn) => addHook('markerFrame', name, fn),
      },
      detectorOptions: {
        set: (value) => updateDetectorOptions(name, value),
      },
      room: {
        sendToHost: (body, opts) => room.sendToHost(body, opts),
        on(fn) {
          const off = room.on(guard(fn));
          subscriptions.add(off);
          return () => {
            subscriptions.delete(off);
            off();
          };
        },
      },
      toolSlot: (spec) => getSlots().toolSlot(spec),
      buttonSlot: (spec) => getSlots().buttonSlot(spec),
      slots: { setLayout: (fn) => getSlots().setLayout(fn) },
      permissionButton(spec) {
        const pb = createPermissionButton(doc, spec);
        permissionButtons.add(pb);
        return pb;
      },
      metrics,
      // The Phone_Colour the screen in view gave (with several screens each gives its own).
      phoneColor: ownColor,
      /** The Screen_Number of the screen in view (or last in view); null before the room answered. */
      screenNumber: () => current?.number ?? null,
      /** Every Screen_Number of the room, its first screen first. */
      screens: () => [...screens.keys()],
      /** fn({ screen, previous }) when the lens turns to another screen of the room (and once on joining); returns off(). */
      onScreenChange: (fn) => addHook('screen', name, fn),
      // truePose() is the latest frame's; truePose(frameIndex) a recent frame's (frame.index of onFrame).
      truePose: (frameIndex) => (typeof options.truePose === 'function' ? options.truePose(frameIndex) ?? null : null),
      guard,
      root,
      document: doc,
      window: win,
      // `features` (the Features started before this one) is set by the Feature_Loader.
    };
  }

  // Features start before the App's lens setup, in the order of the App's list.
  let order = 0;
  const features = await startFeatures({
    page: 'lens',
    app,
    root: mount.root,
    ...(importFeature ? { importFeature } : {}),
    makeContext: (name) => makeFeatureContext(name, order++),
  });
  mount.onStop(() => features.stopAll());
  if (mount.stopped) {
    features.stopAll();
    return fail('stopped');
  }
  api.features = features.api;

  // ---- Baseline metrics (Req 20.3) -----------------------------------------

  const stats = { frames: 0, detectSum: 0, detectCount: 0, markers: 0, reprojection: 0, side: 0, since: null };
  const sides = new Float64Array(64);
  const writeMetrics = (time) => {
    const elapsed = stats.since === null ? 0 : time - stats.since;
    metrics.set('fps', elapsed > 0 ? Math.round((stats.frames * 10000) / elapsed) / 10 : 0, LENS_METRICS.fps);
    metrics.set('detectMs', stats.detectCount ? Math.round((stats.detectSum / stats.detectCount) * 100) / 100 : 0, LENS_METRICS.detectMs);
    metrics.set('markers', stats.markers, LENS_METRICS.markers);
    metrics.set('reprojectionPx', Math.round(stats.reprojection * 100) / 100, LENS_METRICS.reprojectionPx);
    metrics.set('markerSidePx', Math.round(stats.side * 10) / 10, LENS_METRICS.markerSidePx);
    metrics.set('trackingSource', liveSource, LENS_METRICS.trackingSource);
    metrics.set('link', link, LENS_METRICS.link);
    stats.frames = 0;
    stats.detectSum = 0;
    stats.detectCount = 0;
    stats.since = time;
  };
  writeMetrics(0);
  stats.since = null;

  // Median side and count of the joined screen's Markers, without allocating.
  function markerStats(markers) {
    let n = 0;
    for (let i = 0; i < markers.length && n < sides.length; i++) {
      const c = markers[i].corners;
      let side = 0;
      for (let k = 0; k < 4; k++) {
        const a = c[k];
        const b = c[(k + 1) & 3];
        side += Math.hypot(b.x - a.x, b.y - a.y) / 4;
      }
      let j = n++;
      while (j > 0 && sides[j - 1] > side) {
        sides[j] = sides[j - 1];
        j--;
      }
      sides[j] = side;
    }
    stats.markers = n;
    stats.side = n ? (n & 1 ? sides[n >> 1] : (sides[(n >> 1) - 1] + sides[n >> 1]) / 2) : 0;
  }

  function solveMarkers(markers) {
    if (!layoutOverride) {
      const solved = solveMarkerHomography(markers, current.frameMarkers);
      if (solved.ok) stats.reprojection = rmsError(solved.H, markers, current.frameMarkers);
      return solved;
    }
    // Several layouts (during a Marker_Size change): keep the best fit.
    let best = null;
    let bestError = Infinity;
    for (const [index, layout] of layoutOverride.entries()) {
      const solved = solveMarkerHomography(markers, layout);
      if (!solved.ok) continue;
      const error = rmsError(solved.H, markers, layout);
      if (error < bestError) {
        best = { ...solved, layoutIndex: index };
        bestError = error;
      }
    }
    if (best) stats.reprojection = bestError;
    return best ?? { ok: false, reason: 'no-markers' };
  }

  // The lens app is set up once; a resumed phone keeps its state.
  call(app.lens.setup, api);
  setStatus();
  client.start();

  function fitCanvas() {
    const dpr = win.devicePixelRatio || 1;
    const visible = visibleSize(win);
    const cssW = root.clientWidth || visible.width || win.innerWidth;
    const cssH = root.clientHeight || visible.height || win.innerHeight;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      canvas.style.width = `${cssW}px`;
      canvas.style.height = `${cssH}px`;
    }
    return { dpr, cssW, cssH };
  }

  let lastHomography = null; // the shown detection homography last given to onHomography
  let lastHomographySource = null;
  let lastViewVersion = 0;

  mount.loop((time) => {
    const { dpr, cssW, cssH } = fitCanvas();
    viewW = cssW;
    viewH = cssH;
    stats.frames++;
    if (stats.since === null) stats.since = time;
    // Each new camera frame is analysed once: between frames the last one stays.
    const frame = pairing.busy ? null : frameSource.grab();
    if (frame && pairing.offer(frame)) {
      const t = frame.time ?? time;
      // Homography into the detection picture: robust, smoothed, and held
      // through short losses so the layer and the current gesture stay.
      let found = null;
      let source = null;
      let markers = NO_MARKERS;
      if (ids) {
        const t0 = now();
        markers = detector.detect(frame.gray, frame.width, frame.height, ids, detectorOptions);
        stats.detectSum += now() - t0;
        stats.detectCount++;
        // With several screens: follow the one whose Markers are in view, and count only its own.
        if (screens.size > 1) turnTo(screenInView(markers));
        markerStats(screens.size > 1 ? markersInBlock(markers, current.block) : markers);
        if (!isTrackingLost(markers, current.block)) {
          const solved = solveMarkers(markers);
          if (solved.ok) {
            // When the winning layout changes during a Marker_Size change, the screen has drawn its new frame:
            // the scene sits somewhere else in the picture (the strip grew), so the filter restarts there.
            const picked = solved.layoutIndex ?? null;
            if (picked !== pickedLayout) {
              if (pickedLayout !== null && picked !== null) smoother.reset();
              pickedLayout = picked;
            }
            const smoothed = smoother.filter(solved.H, t, { width: frame.width, height: frame.height, ref: solved.ref });
            found = { H: smoothed, ref: solved.ref };
            source = 'markers';
          }
        }
      }
      // Feature tracking sources, asked only when the Markers give none.
      const info = hooks.sources.length || hooks.frame.length
        ? { index: frame.index, gray: frame.gray, width: frame.width, height: frame.height, time: t, markers, H: null, source: null }
        : null;
      if (!found && hooks.sources.length) {
        const list = hooks.sources;
        for (let i = 0; i < list.length && !found; i++) {
          const r = featureCall(list[i].name, list[i].fn, info);
          const Hs = r ? (r.Hdetection ?? r.H) : null;
          if (Array.isArray(Hs) && Hs.length === 9) {
            found = { H: Hs, ref: r.ref ?? { x: W / 2, y: H / 2 } };
            source = typeof r.source === 'string' ? r.source : 'picture';
          }
        }
      }
      const held = hold.update(found?.H ?? null, t, found?.ref ?? null);
      // The filter carries on through a brief miss; it restarts once the last good fit is 250 ms old.
      if (held.resetFilter) smoother.reset();
      if (held.held) source = 'held';
      pairing.finish(frame.index, held.H ? { H: held.H, ref: held.extra, source } : null);
      if (typeof options.onFrameResult === 'function') {
        try {
          options.onFrameResult({ index: frame.index, H: held.H ?? null, source: held.H ? source : null, width: frame.width, height: frame.height });
        } catch (error) {
          console.error('Loupe: onFrameResult failed', error);
        }
      }
      if (info && hooks.frame.length) {
        info.H = held.H;
        info.source = held.H ? source : null;
        runHooks(hooks.frame, info);
      }
    }
    const live = pairing.current();
    const wasTracking = tracking;
    tracking = Boolean(live?.H);
    liveSource = tracking ? (live.H.source ?? 'markers') : 'none';
    const shown = view.frozen ?? live;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#000';
    g.fillRect(0, 0, canvas.width, canvas.height);
    if (shown) {
      // Show the full picture to cover the canvas; s maps picture px -> CSS px.
      // The view hook zooms by z about the centre (cx, cy), for the picture,
      // the layer and the touches alike.
      const p = shown.frame;
      const pw = p.picture.width;
      const ph = p.picture.height;
      const z = view.zoom;
      const cx = view.center ? view.center.x : cssW / 2;
      const cy = view.center ? view.center.y : cssH / 2;
      const s = Math.max(cssW / pw, cssH / ph) * z;
      const ox = ((cssW - (pw * s) / z) / 2) * z + cx * (1 - z);
      const oy = ((cssH - (ph * s) / z) / 2) * z + cy * (1 - z);
      g.setTransform(s * dpr, 0, 0, s * dpr, ox * dpr, oy * dpr);
      g.drawImage(p.picture, 0, 0);
      g.setTransform(1, 0, 0, 1, 0, 0);
      if (shown.H) {
        const Hpic = scaleHomography(shown.H.H, p.width, p.height, pw, ph);
        Hcss = multiply3([s, 0, ox, 0, s, oy, 0, 0, 1], Hpic);
        shownSource = shown.H.source ?? 'markers';
        const front = Math.sign(homogeneousW(Hcss, shown.H.ref)) || 1;
        shownH = shown.H.H;
        shownW = p.width;
        shownHeight = p.height;
        shownFront = front;
        const viewBox = { x0: 0, y0: 0, x1: cssW, y1: cssH };
        const region = layerRegion(Hcss, W, H, viewBox, { dpr, maxPx: LAYER_MAX_PX, front });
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
          if (hooks.under.length) {
            // Feature drawing in scene coordinates, under the App's layer.
            lg.save();
            runHooks(hooks.under, lg, time);
            lg.restore();
          }
          call(app.lens.draw, lg, api, time);
          const mesh = adaptiveLayerMesh(Hcss, W, H, { view: viewBox, front });
          drawLayer(g, layer, region, mesh, dpr);
        }
        gestures.setHomography(Hcss);
      } else {
        Hcss = null;
        shownH = null;
      }
    } else {
      Hcss = null;
      shownH = null;
    }
    touchable = Boolean(shown?.H);
    if (hooks.over.length) {
      // Feature drawing in CSS px, over the App's layer.
      g.save();
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      runHooks(hooks.over, g, time);
      g.restore();
      g.setTransform(1, 0, 0, 1, 0, 0);
    }
    if (hooks.homography.length) {
      const Hd = shown?.H?.H ?? null;
      const src = Hd ? shownSource : null;
      if (Hd !== lastHomography || src !== lastHomographySource || view.version !== lastViewVersion) {
        lastHomography = Hd;
        lastHomographySource = src;
        lastViewVersion = view.version;
        runHooks(hooks.homography, { Hdetection: Hd, Hcss, source: src, width: shown?.frame.width ?? null, height: shown?.frame.height ?? null });
      }
    }
    if (tracking !== wasTracking && hooks.tracking.length) runHooks(hooks.tracking, tracking);
    gestures.setActive(touchable && client.touchesAllowed());
    setStatus();
    if (time - stats.since >= METRICS_EVERY_MS) writeMetrics(time);
  });

  const handle = {
    ok: true,
    client,
    canvas,
    metrics,
    features: features.api,
    results: features.results,
    get status() {
      return root.dataset.status;
    },
    get phoneId() {
      return client.phoneId;
    },
    /** The Marker block of the screen in view (or last in view). */
    get block() {
      return current?.block ?? null;
    },
    /** The Screen_Number of the screen in view (or last in view). */
    get screenNumber() {
      return current?.number ?? null;
    },
    /** Every Screen_Number of the room, its first screen first. */
    get screens() {
      return [...screens.keys()];
    },
    /** Test hook: where a scene point appears on the lens, in CSS px relative to the canvas. */
    sceneToCss: toCss,
    cssToScene: toScenePoint,
    dropLink: () => client.dropLink(),
    /** Removes everything startLens added, stops its camera and closes the room link. */
    stop: () => mount.stop(),
  };
  if (search.has('test')) {
    win.loupeLens = handle;
    mount.onStop(() => {
      if (win.loupeLens === handle) delete win.loupeLens;
    });
  }
  return handle;
}

// RMS reprojection error, in detection pixels, of the detected Markers that
// the layout holds, mapped through H. No allocation.
function rmsError(H, markers, layout) {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < markers.length; i++) {
    const d = markers[i];
    const m = markerById(layout, d.id);
    if (!m) continue;
    for (let k = 0; k < 4; k++) {
      const from = m.corners[k];
      const to = d.corners[k];
      const w = H[6] * from.x + H[7] * from.y + H[8];
      const x = (H[0] * from.x + H[1] * from.y + H[2]) / w;
      const y = (H[3] * from.x + H[4] * from.y + H[5]) / w;
      sum += (x - to.x) ** 2 + (y - to.y) ** 2;
      n++;
    }
  }
  return n ? Math.sqrt(sum / n) : 0;
}

// How many of the detected Markers belong to a block. No allocation.
function countInBlock(markers, block) {
  const { start, end } = blockRange(block);
  let n = 0;
  for (let i = 0; i < markers.length; i++) if (markers[i].id >= start && markers[i].id < end) n++;
  return n;
}

function markerById(layout, id) {
  const guess = layout[id - layout[0].id];
  if (guess && guess.id === id) return guess;
  for (let i = 0; i < layout.length; i++) if (layout[i].id === id) return layout[i];
  return null;
}

/**
 * The phone's own Sensor_Source (the shape of createFakeSensorSource in
 * tests/fake-dom.js). Nothing is listened to or opened until a Feature asks,
 * and stop() of the page removes every listener and closes every microphone.
 *   requestMotion() -> Promise<'granted' | 'denied' | 'unavailable'>; call it inside a press
 *   onOrientation(fn) -> off   fn({ alpha, beta, gamma, absolute, time })
 *   onMotion(fn) -> off        fn({ acceleration, accelerationIncludingGravity, rotationRate, interval, time })
 *   screenAngle() -> 0 | 90 | 180 | 270, onScreenAngle(fn) -> off
 *   openMicrophone() -> Promise<{ sampleRate, read(out), close() }>
 */
export function createSensorSource(win, mount) {
  const subscriptions = new Set();
  const microphones = new Set();
  const nowMs = () => (win.performance ?? globalThis.performance ?? Date).now();

  const listen = (target, type, handler) => {
    if (!target?.addEventListener) return () => {};
    target.addEventListener(type, handler);
    const entry = { target, type, handler };
    subscriptions.add(entry);
    return () => {
      if (subscriptions.delete(entry)) target.removeEventListener(type, handler);
    };
  };
  const angle = () => {
    const a = win.screen?.orientation?.angle ?? win.orientation ?? 0;
    return (((Math.round(a / 90) * 90) % 360) + 360) % 360;
  };
  mount.onStop(() => {
    for (const { target, type, handler } of subscriptions) target.removeEventListener(type, handler);
    subscriptions.clear();
    for (const mic of [...microphones]) mic.close();
  });

  return {
    requestMotion() {
      const O = win.DeviceOrientationEvent;
      const M = win.DeviceMotionEvent;
      if (!O && !M) return Promise.resolve('unavailable');
      // Both requests start now, inside the player's press.
      const asks = [O, M].filter((E) => typeof E?.requestPermission === 'function').map((E) => {
        try {
          return Promise.resolve(E.requestPermission()).catch(() => 'denied');
        } catch {
          return Promise.resolve('denied');
        }
      });
      return Promise.all(asks).then((answers) => (answers.every((a) => a === 'granted') ? 'granted' : 'denied'));
    },
    onOrientation: (fn) =>
      listen(win, 'deviceorientation', (e) => fn({ alpha: e.alpha, beta: e.beta, gamma: e.gamma, absolute: Boolean(e.absolute), time: e.timeStamp ?? e.time ?? nowMs() })),
    onMotion: (fn) =>
      listen(win, 'devicemotion', (e) =>
        fn({
          acceleration: e.acceleration,
          accelerationIncludingGravity: e.accelerationIncludingGravity,
          rotationRate: e.rotationRate,
          interval: e.interval,
          time: e.timeStamp ?? e.time ?? nowMs(),
        })),
    screenAngle: angle,
    onScreenAngle(fn) {
      const target = win.screen?.orientation?.addEventListener ? win.screen.orientation : win;
      const type = target === win ? 'orientationchange' : 'change';
      return listen(target, type, () => fn(angle()));
    },
    async openMicrophone() {
      const media = win.navigator?.mediaDevices;
      if (!media?.getUserMedia) throw Object.assign(new Error('this browser has no microphone access'), { name: 'NotFoundError' });
      const AudioContextImpl = win.AudioContext ?? win.webkitAudioContext;
      if (!AudioContextImpl) throw Object.assign(new Error('this browser has no Web Audio'), { name: 'NotFoundError' });
      const stream = await media.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const stopTracks = () => {
        for (const track of stream.getTracks?.() ?? []) track.stop();
      };
      if (mount.stopped) {
        stopTracks();
        throw Object.assign(new Error('the page has stopped'), { name: 'AbortError' });
      }
      let ctx;
      let source;
      let analyser;
      try {
        ctx = new AudioContextImpl();
        ctx.resume?.()?.catch?.(() => {});
        source = ctx.createMediaStreamSource(stream);
        analyser = ctx.createAnalyser();
        analyser.fftSize = 2048;
        source.connect(analyser); // never to the speakers: nothing is played
      } catch (error) {
        stopTracks();
        ctx?.close?.()?.catch?.(() => {});
        throw error;
      }
      let open = true;
      const mic = {
        sampleRate: ctx.sampleRate,
        read(out) {
          if (!open) {
            out.fill(0);
            return false;
          }
          analyser.getFloatTimeDomainData(out);
          return true;
        },
        close() {
          if (!open) return;
          open = false;
          microphones.delete(mic);
          try {
            source.disconnect();
          } catch {
            // already disconnected
          }
          stopTracks();
          ctx.close?.()?.catch?.(() => {});
        },
      };
      microphones.add(mic);
      return mic;
    },
  };
}
