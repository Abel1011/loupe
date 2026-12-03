// Simulator: the real screen page and a simulated phone side by side.
//
// On the phone:
//   drag            touch (one finger)
//   Shift + drag    two fingers mirrored around a centre: pinch
//   Alt + drag      two fingers turning around a centre: twist
//   right drag      move the camera
//   wheel           move the camera closer or further
// The panel below the phone sets tilt, turn and the occluding hand.

import { startLens, createSensorSource } from '../lens/lens-page.js';
import { createSimulatedCamera, DEFAULT_VIEW } from './simulated-camera.js';
import { createSimulatedSensors } from './simulated-sensors.js';
import { trackingError as computeTrackingError, TRUE_POSE_METRICS } from '../core/sim/true-pose.js';
import { showError } from '../ui/panel.js';
import { createMount } from '../ui/mount.js';
import { startFeatures } from '../ui/feature-loader.js';

const FINGER_GAP = 40; // CSS px between the pointer and the fixed centre
const REALISTIC = 'realistic-camera';
const TRUTH_EVERY_MS = 250; // how often the shown errors are refreshed

/** Scene placement written by the Screen_Page on its canvas (data-scene: W H scale offsetX offsetY, canvas px). */
function sceneGeometry(canvas) {
  const parts = String(canvas?.dataset?.scene ?? '').trim().split(/\s+/).map(Number);
  if (parts.length !== 5 || !parts.every(Number.isFinite)) return null;
  const [width, height, scale, offsetX, offsetY] = parts;
  return { width, height, scale, offsetX, offsetY };
}

const round = (x, digits) => Math.round(x * 10 ** digits) / 10 ** digits;

function waitFor(predicate, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = () => {
      const value = predicate();
      if (value) return resolve(value);
      if (Date.now() - start > timeoutMs) return reject(new Error('Timed out waiting for the screen page'));
      return setTimeout(tick, 50);
    };
    tick();
  });
}

function slider(doc, parent, label, min, max, step, value, onInput) {
  const wrap = doc.createElement('label');
  wrap.className = 'loupe-sim-control';
  wrap.textContent = label;
  const input = doc.createElement('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  input.addEventListener('input', () => onInput(Number(input.value)));
  wrap.appendChild(input);
  parent.appendChild(wrap);
  return input;
}

/**
 * startSimulator(options) renders the real screen page (in an iframe served
 * by the Loupe server) and a simulated phone running the real lens into
 * `root`, and resolves to a handle with stop(), which removes both, the
 * controls and every listener.
 *
 * options:
 *   root    the element to render into
 *   app     the app's module path on the Loupe server; defaults to the `app` URL parameter
 *   search  URL parameters (default: the page's own)
 *   importModule  how the simulated lens imports the app (default: dynamic import)
 *   importFeature how Simulator Features (realistic-camera) are imported
 *                 (default: lib/features/<name>/index.js)
 *
 * With the `realistic` URL parameter the Realistic_Camera is on at load.
 * Simulator Features get a Feature_Context with addFrameFilter(fn),
 * controlSlot(spec), truePose(frameIndex?), trackingError(), view.get(),
 * sensors, metrics (the lens Metrics_Store) and guard(fn).
 */
export async function startSimulator(options = {}) {
  const { root, location = globalThis.location } = options;
  const search = options.search ?? new URLSearchParams(location?.search ?? '');
  const mount = createMount(root);
  const { doc, win } = mount;
  const fail = (error) => ({ ok: false, error, stop: () => mount.stop() });
  const appPath = typeof options.app === 'string' ? options.app : search.get('app');
  if (!appPath) {
    const text = 'Missing "app" parameter: add ?app=/path/to/your-app.js to the address.';
    mount.adopt(showError(root, text));
    return fail(text);
  }
  const test = search.has('test');

  const screenPane = mount.element('div', 'loupe-sim-screen');
  const iframe = mount.element('iframe', '', screenPane);
  iframe.title = 'Screen page';
  const screenParams = new URLSearchParams({ app: appPath });
  if (test) screenParams.set('test', '');
  iframe.src = `/screen?${screenParams}`;

  const phonePane = mount.element('div', 'loupe-sim-phone-pane');
  const phone = mount.element('div', 'loupe-sim-phone', phonePane);
  const controls = mount.element('div', 'loupe-sim-controls', phonePane);

  let screenBody;
  try {
    screenBody = await waitFor(() => mount.stopped || (iframe.contentDocument?.body?.dataset.room && iframe.contentDocument.body));
  } catch (error) {
    mount.adopt(showError(root, error.message));
    return fail(error.message);
  }
  if (mount.stopped) return fail('stopped');
  const roomId = screenBody.dataset.room;
  const camera = createSimulatedCamera({
    getScreenCanvas: () => iframe.contentDocument?.querySelector('canvas.loupe-screen-canvas') ?? null,
    getSceneGeometry: sceneGeometry,
    doc,
  });
  // Rotation, motion and orientation follow the view controls; the microphone is the browser's own.
  const sensors = createSimulatedSensors({ getView: () => camera.getView(), base: createSensorSource(win, mount) });
  mount.onStop(() => sensors.stop());

  // Tracking_Error of the lens Homography for each analysed frame, against that frame's True_Pose.
  let lens = null;
  let lastError = null;
  const onFrameResult = ({ index, H }) => {
    const pose = camera.truePose(index);
    lastError = pose?.H && H ? computeTrackingError(H, pose.H, pose.scene.width, pose.scene.height) : null;
    lens?.metrics?.set(TRUE_POSE_METRICS.trackingError, lastError === null ? 'none' : round(lastError, 2), 'px');
  };

  const lensParams = new URLSearchParams({ app: appPath, room: roomId });
  if (test) lensParams.set('test', '');
  lens = await startLens({
    root: phone,
    search: lensParams,
    frameSource: camera,
    location,
    importModule: options.importModule,
    sensors,
    truePose: (frameIndex) => camera.truePose(frameIndex),
    onFrameResult,
  });
  mount.onStop(() => lens.stop());
  if (mount.stopped) {
    lens.stop();
    return fail('stopped');
  }

  // Perspective controls.
  const set = (key) => (v) => camera.setView({ [key]: v });
  const inputs = {
    distance: slider(doc, controls, 'Distance', 0.5, 3, 0.01, DEFAULT_VIEW.distance, set('distance')),
    yaw: slider(doc, controls, 'Turn', -0.8, 0.8, 0.01, 0, set('yaw')),
    pitch: slider(doc, controls, 'Tilt', -0.8, 0.8, 0.01, 0, set('pitch')),
    roll: slider(doc, controls, 'Rotate', -3.14, 3.14, 0.01, 0, set('roll')),
  };
  const handLabel = doc.createElement('label');
  handLabel.className = 'loupe-sim-control';
  const hand = doc.createElement('input');
  hand.type = 'checkbox';
  handLabel.append(hand, ' Hand in front of the screen');
  controls.appendChild(handLabel);
  let handX = 0.15;
  const updateHand = () => camera.setOcclusion(hand.checked ? { x: handX * camera.width, y: camera.height * 0.35, w: camera.width * 0.3, h: camera.height * 0.4 } : null);
  hand.addEventListener('change', updateHand);
  slider(doc, controls, 'Hand position', 0, 0.7, 0.01, handX, (v) => {
    handX = v;
    updateHand();
  });

  // What the Simulator knows: the Tracking_Error, and the pose errors a Feature reports.
  const truth = doc.createElement('output');
  truth.className = 'loupe-sim-truth';
  truth.textContent = 'Tracking error: none';
  controls.appendChild(truth);
  let truthAt = -Infinity;
  const showTruth = (time) => {
    if (time - truthAt < TRUTH_EVERY_MS) return;
    truthAt = time;
    let text = `Tracking error: ${lastError === null ? 'none' : `${lastError.toFixed(2)} px`}`;
    const values = new Map(lens.metrics?.entries().map((e) => [e.name, e.value]) ?? []);
    const rot = values.get(TRUE_POSE_METRICS.rotationError);
    const pos = values.get(TRUE_POSE_METRICS.positionError);
    if (typeof rot === 'number' || typeof pos === 'number') {
      const parts = [];
      if (typeof rot === 'number') parts.push(`rotation ${rot.toFixed(2)}°`);
      if (typeof pos === 'number') parts.push(`position ${(pos * 100).toFixed(1)}%`);
      text += ` · Pose error: ${parts.join(', ')}`;
    }
    if (truth.textContent !== text) truth.textContent = text;
  };

  // Simulator Features (realistic-camera): a control turns them on and off,
  // and their own controls go into the control slot below it.
  const realisticLabel = doc.createElement('label');
  realisticLabel.className = 'loupe-sim-control';
  const realisticBox = doc.createElement('input');
  realisticBox.type = 'checkbox';
  realisticLabel.append(realisticBox, ' Realistic camera');
  controls.appendChild(realisticLabel);
  const featureControls = doc.createElement('div');
  featureControls.className = 'loupe-sim-feature-controls';
  controls.appendChild(featureControls);

  function controlSlot(spec, cleanups) {
    let el;
    if (spec && typeof spec === 'object' && typeof spec.nodeType === 'number') {
      el = spec;
      featureControls.appendChild(el);
    } else if (spec && typeof spec.onInput === 'function') {
      const { label = '', min = 0, max = 1, step = 0.01, value = min } = spec;
      el = slider(doc, featureControls, label, min, max, step, value, spec.onInput).parentNode;
    } else if (spec && typeof spec.onChange === 'function') {
      el = doc.createElement('label');
      el.className = 'loupe-sim-control';
      const box = doc.createElement('input');
      box.type = 'checkbox';
      box.checked = Boolean(spec.checked);
      box.addEventListener('change', () => spec.onChange(box.checked));
      el.append(box, ` ${spec.label ?? ''}`);
      featureControls.appendChild(el);
    } else {
      throw new TypeError('controlSlot: expected an element, { label, min, max, step, value, onInput } or { label, checked, onChange }');
    }
    const remove = () => el.remove?.();
    cleanups.push(remove);
    return remove;
  }

  function makeSimContext(name, cleanups) {
    const guard = (fn) => {
      if (typeof fn !== 'function') throw new TypeError(`Feature "${name}": guard needs a function`);
      return (...args) => {
        if (mount.stopped) return undefined;
        try {
          return fn(...args);
        } catch (error) {
          console.error(`Loupe feature error (simulator, "${name}")`, error);
          return undefined;
        }
      };
    };
    return {
      name,
      page: 'simulator',
      camera: { width: camera.width, height: camera.height },
      /** fn({ gray, width, height, index, view, truePose }) changes `gray` in place or returns a new one; returns remove(). */
      addFrameFilter(fn) {
        const remove = camera.addFilter(guard(fn));
        cleanups.push(remove);
        return remove;
      },
      controlSlot: (spec) => controlSlot(spec, cleanups),
      truePose: (frameIndex) => camera.truePose(frameIndex),
      trackingError: () => lastError,
      view: { get: () => camera.getView() },
      sensors,
      metrics: lens.metrics,
      guard,
    };
  }

  const realistic = { on: false, loaded: null, cleanups: [] };
  const stopRealistic = () => {
    realistic.loaded?.stopAll();
    for (const fn of realistic.cleanups.reverse()) fn();
    realistic.loaded = null;
    realistic.cleanups = [];
  };
  mount.onStop(stopRealistic);
  let queue = Promise.resolve();
  /** Turns the Realistic_Camera on or off; resolves once its Feature has started or stopped. */
  const setRealistic = (on) => {
    queue = queue.then(async () => {
      on = Boolean(on);
      if (mount.stopped || on === realistic.on) return;
      realistic.on = on;
      realisticBox.checked = on;
      if (!on) {
        stopRealistic();
        return;
      }
      const cleanups = [];
      realistic.cleanups = cleanups;
      realistic.loaded = await startFeatures({
        page: 'simulator',
        app: { features: [{ name: REALISTIC, options: {} }] },
        makeContext: (name) => makeSimContext(name, cleanups),
        ...(options.importFeature ? { importFeature: options.importFeature } : {}),
        root,
      });
      if (mount.stopped) stopRealistic();
    }).catch((error) => console.error('Loupe simulator: the realistic camera failed', error));
    return queue;
  };
  realisticBox.addEventListener('change', () => setRealistic(realisticBox.checked));

  mount.loop((time) => {
    sensors.tick(time);
    showTruth(time);
  });

  // Mouse on the phone: camera moves, and two-finger gestures from one mouse.
  const lensCanvas = () => phone.querySelector('canvas.loupe-lens-canvas');
  let pan = null;
  let multi = null; // { mode: 'pinch' | 'twist', cx, cy }
  const fire = (type, id, x, y, primary) => {
    const target = lensCanvas();
    if (!target) return;
    target.dispatchEvent(new win.PointerEvent(type, { pointerId: id, clientX: x, clientY: y, pointerType: 'touch', isPrimary: primary, bubbles: true, cancelable: true }));
  };
  const fingers = (e) => {
    if (multi.mode === 'pinch') {
      return [[e.clientX, e.clientY], [2 * multi.cx - e.clientX, 2 * multi.cy - e.clientY]];
    }
    const a = Math.atan2(e.clientY - multi.cy, e.clientX - multi.cx);
    return [[multi.cx + FINGER_GAP * Math.cos(a), multi.cy + FINGER_GAP * Math.sin(a)], [multi.cx - FINGER_GAP * Math.cos(a), multi.cy - FINGER_GAP * Math.sin(a)]];
  };
  mount.listen(phone, 'contextmenu', (e) => e.preventDefault());
  mount.listen(phone, 'pointerdown', (e) => {
    if (!e.isTrusted) return;
    if (e.button === 2) {
      pan = { x: e.clientX, y: e.clientY, view: camera.getView() };
    } else if (e.shiftKey || e.altKey) {
      multi = { mode: e.shiftKey ? 'pinch' : 'twist', cx: e.clientX - FINGER_GAP, cy: e.clientY };
      const [[x1, y1], [x2, y2]] = fingers(e);
      fire('pointerdown', 101, x1, y1, true);
      fire('pointerdown', 102, x2, y2, false);
    } else {
      return;
    }
    e.stopPropagation();
    e.preventDefault();
  }, true);
  mount.listen(win, 'pointermove', (e) => {
    if (!e.isTrusted) return;
    if (pan) {
      const scale = 1 / phone.clientWidth;
      camera.setView({ x: pan.view.x - (e.clientX - pan.x) * scale, y: pan.view.y - (e.clientY - pan.y) * scale });
    } else if (multi) {
      const [[x1, y1], [x2, y2]] = fingers(e);
      fire('pointermove', 101, x1, y1, true);
      fire('pointermove', 102, x2, y2, false);
    } else {
      return;
    }
    e.stopPropagation();
  }, true);
  mount.listen(win, 'pointerup', (e) => {
    if (!e.isTrusted) return;
    if (pan) {
      pan = null;
    } else if (multi) {
      const [[x1, y1], [x2, y2]] = fingers(e);
      fire('pointerup', 101, x1, y1, true);
      fire('pointerup', 102, x2, y2, false);
      multi = null;
    } else {
      return;
    }
    e.stopPropagation();
  }, true);
  mount.listen(phone, 'wheel', (e) => {
    e.preventDefault();
    const d = Math.min(3, Math.max(0.5, camera.getView().distance * (1 + e.deltaY * 0.001)));
    camera.setView({ distance: d });
    inputs.distance.value = String(d);
  }, { passive: false });

  const handle = {
    ok: true,
    roomId,
    camera,
    lens,
    screenWindow: iframe.contentWindow,
    setView: (v) => camera.setView(v),
    getView: () => camera.getView(),
    setOcclusion: (r) => camera.setOcclusion(r),
    /** True_Pose of the latest frame, or of a recent frame by its index. */
    truePose: (frameIndex) => camera.truePose(frameIndex),
    /** Tracking_Error of the lens Homography for the last analysed frame (px RMS), or null. */
    trackingError: () => lastError,
    /** The Sensor_Source given to the lens, following the view controls. */
    sensors,
    /** Turns the Realistic_Camera on or off (also the `realistic` URL parameter and its control). */
    setRealistic,
    get realistic() {
      return realistic.on;
    },
    /** Feature_Apis and results of the Simulator Features running now. */
    get features() {
      return realistic.loaded?.api ?? {};
    },
    get results() {
      return realistic.loaded?.results ?? [];
    },
    /** Removes the screen, the simulated phone, the controls and every listener. */
    stop: () => mount.stop(),
  };
  // The `realistic` Feature is imported asynchronously: publish the test handle
  // only once it has started, so a reader never sees `realistic` on with no Feature.
  if (search.has('realistic')) await setRealistic(true);
  if (mount.stopped) return fail('stopped');
  if (test) {
    win.loupeSim = handle;
    mount.onStop(() => {
      if (win.loupeSim === handle) delete win.loupeSim;
    });
  }
  mount.data('ready', 'true');
  return handle;
}
