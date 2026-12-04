// Simulator: the real screen page and one or more simulated phones side by
// side, in the same room.
//
// On a phone:
//   drag            touch (one finger)
//   Shift + drag    two fingers mirrored around a centre: pinch
//   Alt + drag      two fingers turning around a centre: twist
//   right drag      move the camera
//   wheel           move the camera closer or further
// Pressing or turning the wheel on a phone selects it. The panel below the
// phones drives the selected phone: tilt, turn, pose presets, landscape (the
// phone on its side), a hand that shakes or hides the screen, wand gestures
// and a blow into the microphone.
// The screen view shows where each phone's camera looks.

import { startLens, createSensorSource } from '../lens/lens-page.js';
import { createSimulatedCamera, DEFAULT_VIEW, VIEW_PRESETS, turnInPlace, handTremor, viewOutline } from './simulated-camera.js';
import { createSimulatedSensors } from './simulated-sensors.js';
import { trackingError as computeTrackingError, TRUE_POSE_METRICS } from '../core/sim/true-pose.js';
import { showError } from '../ui/panel.js';
import { createMount } from '../ui/mount.js';
import { startFeatures } from '../ui/feature-loader.js';

const FINGER_GAP = 40; // CSS px between the pointer and the fixed centre
const REALISTIC = 'realistic-camera';
const TRUTH_EVERY_MS = 250; // how often the shown errors are refreshed
const MAX_PHONES = 3;
const PHONE_NAMES = ['First', 'Second', 'Third'];
const PHONE_COLOURS = ['#7cffb2', '#ffb347', '#c79bff']; // the camera outlines on the screen view
const PHONE_OFFSETS = [0, 0.2, -0.2]; // a new phone stands a little to the side of the others
const LANDSCAPE_SIZE = [960, 540]; // the camera picture of a phone on its side, wide x high (upright: 540 x 960)
const BLOW_STRENGTH = 0.8; // the breath the "Blow (hold)" button gives, 0..1
const MIN_DISTANCE = 0.2;
const MAX_DISTANCE = 3;

// Out fast, hold a moment, back slowly: a hand flicking the phone. The hold
// lets the lens see the aim stop, and the slow return is no gesture of its own.
function stroke(t, outMs, holdMs, backMs) {
  if (t < outMs) return Math.sin(((t / outMs) * Math.PI) / 2);
  if (t < outMs + holdMs) return 1;
  const k = Math.min(1, (t - outMs - holdMs) / backMs);
  return (1 + Math.cos(k * Math.PI)) / 2;
}

/**
 * Wand gestures of the Simulator: each moves the phone fast for a moment, and
 * its simulated motion sensors and the lens see the gesture as on a real phone.
 * at(view, t) gives the view `t` ms after the start.
 */
export const SIM_GESTURES = Object.freeze({
  'flick-up': { label: 'Flick ↑', ms: 1150, at: (v, t) => turnInPlace(v, { up: 0.35 * stroke(t, 100, 150, 900) }) },
  'flick-right': { label: 'Flick →', ms: 1150, at: (v, t) => turnInPlace(v, { right: 0.35 * stroke(t, 100, 150, 900) }) },
  twist: { label: 'Twist ↻', ms: 1200, at: (v, t) => turnInPlace(v, { clockwise: 0.9 * stroke(t, 150, 150, 900) }) },
  // Left and right 5.5 times a second, 3 cm each way: about 36 m/s² at the turns.
  shake: { label: 'Shake', ms: 1100, at: (v, t) => ({ ...v, x: v.x + 0.03 * Math.sin((t / 1000) * 2 * Math.PI * 5.5) }) },
});

const PRESET_LABELS = { front: 'Front', corner: 'Close to a corner', steep: 'Steep angle', far: 'Far' };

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

function checkbox(doc, parent, label, className = 'loupe-sim-control') {
  const wrap = doc.createElement('label');
  wrap.className = className;
  const box = doc.createElement('input');
  box.type = 'checkbox';
  wrap.append(box, ` ${label}`);
  parent.appendChild(wrap);
  return box;
}

function button(doc, parent, label, className, onPress) {
  const el = doc.createElement('button');
  el.type = 'button';
  el.className = className;
  el.textContent = label;
  if (onPress) el.addEventListener('click', onPress);
  parent.appendChild(el);
  return el;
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
 * sensors, metrics (the lens Metrics_Store) and guard(fn). Their frame
 * filters run on every phone's camera; the rest is the first phone's.
 *
 * "+ Second phone" adds another simulated phone in the same room (at most
 * three). The handle's own camera, lens, sensors and view calls are the first
 * phone's; `phones` lists every phone with the same calls plus gesture(name),
 * setHandShake(on), setLandscape(on), setBlow(strength) and preset(name).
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
  const outline = mount.element('canvas', 'loupe-sim-outline', screenPane);

  const phonePane = mount.element('div', 'loupe-sim-phone-pane');
  const phoneRow = mount.element('div', 'loupe-sim-phones', phonePane);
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
  const screenCanvas = () => iframe.contentDocument?.querySelector('canvas.loupe-screen-canvas') ?? null;

  // Frame filters of the Simulator Features, added to every phone's camera, also to phones added later:
  // filter -> the remove() of each camera it was added to.
  const frameFilters = new Map();
  const phones = [];
  let selected = null;
  let addPhoneControl = null;

  /** Adds a simulated phone that runs the real lens in the same room; resolves to the phone. */
  async function addPhone() {
    if (mount.stopped || phones.length >= MAX_PHONES) return null;
    const index = phones.length;
    const box = mount.element('div', 'loupe-sim-phone-box', phoneRow);
    const name = mount.element('div', 'loupe-sim-phone-name', box);
    name.textContent = `Phone ${index + 1}`;
    name.style.color = PHONE_COLOURS[index];
    const element = mount.element('div', 'loupe-sim-phone', box);
    const camera = createSimulatedCamera({ getScreenCanvas: screenCanvas, getSceneGeometry: sceneGeometry, doc });
    // Rotation, motion and orientation follow the view; the microphone hears the Blow button and the browser's own.
    const sensors = createSimulatedSensors({ getView: () => camera.getView(), base: createSensorSource(win, mount), seed: index + 1 });
    mount.onStop(() => sensors.stop());
    for (const [fn, removes] of frameFilters) removes.push(camera.addFilter(fn));

    const phone = {
      index,
      name: `Phone ${index + 1}`,
      box,
      element,
      camera,
      sensors,
      lens: null,
      lastError: null,
      held: { ...DEFAULT_VIEW, x: PHONE_OFFSETS[index] }, // the view the controls set
      shake: false,
      gesture: null, // { name, start } while a gesture runs
      moving: false, // the camera shows a moved view (gesture or hand shake)
      hand: { on: false, x: 0.15 },
      landscape: false, // the phone turned on its side
    };
    camera.setView(phone.held);
    phones.push(phone);

    // Tracking_Error of the lens Homography for each analysed frame, against that frame's True_Pose.
    const onFrameResult = ({ index: frameIndex, H }) => {
      const pose = camera.truePose(frameIndex);
      phone.lastError = pose?.H && H ? computeTrackingError(H, pose.H, pose.scene.width, pose.scene.height) : null;
      phone.lens?.metrics?.set(TRUE_POSE_METRICS.trackingError, phone.lastError === null ? 'none' : round(phone.lastError, 2), 'px');
    };
    const lensParams = new URLSearchParams({ app: appPath, room: roomId });
    // Only the first lens is window.loupeLens; each further phone gets its own
    // copy of the App module, as separate phones would.
    if (test && index === 0) lensParams.set('test', '');
    const importApp = options.importModule ?? ((url) => import(url));
    const importModule = index === 0 ? options.importModule : (url) => {
      const copy = new URL(url);
      copy.searchParams.set('loupe-phone', String(index + 1));
      return importApp(copy.href);
    };
    phone.lens = await startLens({
      root: element,
      search: lensParams,
      frameSource: camera,
      location,
      importModule,
      sensors,
      truePose: (frameIndex) => camera.truePose(frameIndex),
      onFrameResult,
    });
    mount.onStop(() => phone.lens.stop());
    if (mount.stopped) {
      phone.lens.stop();
      return null;
    }
    listenToPhone(phone);
    phone.handle = phoneHandle(phone);
    if (index > 0) {
      const option = doc.createElement('option');
      option.value = String(index);
      option.textContent = phone.name;
      phoneSelect.appendChild(option);
    }
    if (addPhoneControl) {
      addPhoneControl.textContent = `+ ${PHONE_NAMES[phones.length] ?? 'Another'} phone`;
      addPhoneControl.disabled = phones.length >= MAX_PHONES;
    }
    if (index > 0) select(index);
    return phone.handle;
  }

  // ---- the selected phone and its controls ---------------------------------
  const phoneLabel = doc.createElement('label');
  phoneLabel.className = 'loupe-sim-control loupe-sim-phone-select';
  phoneLabel.textContent = 'Phone';
  const phoneSelect = doc.createElement('select');
  const firstOption = doc.createElement('option');
  firstOption.value = '0';
  firstOption.textContent = 'Phone 1';
  phoneSelect.appendChild(firstOption);
  phoneSelect.addEventListener('change', () => select(Number(phoneSelect.value)));
  phoneLabel.appendChild(phoneSelect);
  controls.appendChild(phoneLabel);
  addPhoneControl = button(doc, controls, '+ Second phone', 'loupe-sim-add-phone', () => {
    addPhone().catch((error) => console.error('Loupe simulator: the phone could not be added', error));
  });

  const setHeld = (phone, partial) => {
    phone.held = { ...phone.held, ...partial };
    phone.camera.setView(phone.held);
  };
  const set = (key) => (v) => selected && setHeld(selected, { [key]: v });
  const inputs = {
    distance: slider(doc, controls, 'Distance', MIN_DISTANCE, MAX_DISTANCE, 0.01, DEFAULT_VIEW.distance, set('distance')),
    yaw: slider(doc, controls, 'Turn', -1.2, 1.2, 0.01, 0, set('yaw')),
    pitch: slider(doc, controls, 'Tilt', -1, 1, 0.01, 0, set('pitch')),
    roll: slider(doc, controls, 'Rotate', -3.14, 3.14, 0.01, 0, set('roll')),
  };
  const showView = () => {
    if (!selected) return;
    for (const key of Object.keys(inputs)) inputs[key].value = String(selected.held[key]);
  };

  const presets = doc.createElement('div');
  presets.className = 'loupe-sim-presets';
  controls.appendChild(presets);
  for (const [key, label] of Object.entries(PRESET_LABELS)) {
    const el = button(doc, presets, label, 'loupe-sim-preset', () => selected?.handle.preset(key));
    el.dataset.preset = key;
  }

  // The phone on its side: a wide view and a wide camera picture, as a real phone turned to landscape.
  const landscapeBox = checkbox(doc, controls, 'Landscape', 'loupe-sim-control loupe-sim-landscape');
  const setLandscape = (phone, on) => {
    phone.landscape = Boolean(on);
    phone.element.className = phone.landscape ? 'loupe-sim-phone landscape' : 'loupe-sim-phone';
    phone.camera.setSize(phone.landscape ? LANDSCAPE_SIZE[0] : LANDSCAPE_SIZE[1], phone.landscape ? LANDSCAPE_SIZE[1] : LANDSCAPE_SIZE[0]);
    updateHand(phone);
    if (phone === selected) landscapeBox.checked = phone.landscape;
  };
  landscapeBox.addEventListener('change', () => selected && setLandscape(selected, landscapeBox.checked));

  const shakeBox = checkbox(doc, controls, 'Hand shake', 'loupe-sim-control loupe-sim-shake');
  shakeBox.addEventListener('change', () => selected?.handle.setHandShake(shakeBox.checked));

  const hand = checkbox(doc, controls, 'Hand in front of the screen');
  const updateHand = (phone) => {
    const { camera } = phone;
    camera.setOcclusion(phone.hand.on ? { x: phone.hand.x * camera.width, y: camera.height * 0.35, w: camera.width * 0.3, h: camera.height * 0.4 } : null);
  };
  hand.addEventListener('change', () => {
    if (!selected) return;
    selected.hand.on = hand.checked;
    updateHand(selected);
  });
  const handX = slider(doc, controls, 'Hand position', 0, 0.7, 0.01, 0.15, (v) => {
    if (!selected) return;
    selected.hand.x = v;
    updateHand(selected);
  });

  const gestures = doc.createElement('div');
  gestures.className = 'loupe-sim-gestures';
  controls.appendChild(gestures);
  for (const [key, { label }] of Object.entries(SIM_GESTURES)) {
    const el = button(doc, gestures, label, 'loupe-sim-gesture', () => selected?.handle.gesture(key));
    el.dataset.gesture = key;
  }
  // Held down, the selected phone hears a blow; let go, no phone does.
  const blowButton = button(doc, gestures, 'Blow (hold)', 'loupe-sim-blow');
  const blowOff = () => {
    for (const phone of phones) phone.sensors.setBlow(0);
  };
  mount.listen(blowButton, 'pointerdown', () => selected?.sensors.setBlow(BLOW_STRENGTH));
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) mount.listen(blowButton, type, blowOff);

  /** Makes phone `index` the one the controls and the mouse drive. */
  function select(index) {
    const phone = phones[index];
    if (!phone) return;
    selected = phone;
    phoneSelect.value = String(index);
    for (const p of phones) p.box.classList?.toggle('loupe-sim-selected', p === phone);
    showView();
    shakeBox.checked = phone.shake;
    landscapeBox.checked = phone.landscape;
    hand.checked = phone.hand.on;
    handX.value = String(phone.hand.x);
    truthAt = -Infinity;
  }

  // What the Simulator knows: the Tracking_Error, and the pose errors a Feature reports.
  const truth = doc.createElement('output');
  truth.className = 'loupe-sim-truth';
  truth.textContent = 'Tracking error: none';
  controls.appendChild(truth);
  let truthAt = -Infinity;
  const showTruth = (time) => {
    if (time - truthAt < TRUTH_EVERY_MS || !selected) return;
    truthAt = time;
    const lastError = selected.lastError;
    let text = `Tracking error: ${lastError === null ? 'none' : `${lastError.toFixed(2)} px`}`;
    const values = new Map(selected.lens?.metrics?.entries().map((e) => [e.name, e.value]) ?? []);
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
  const realisticBox = checkbox(doc, controls, 'Realistic camera');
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
      const box = checkbox(doc, featureControls, spec.label ?? '');
      box.checked = Boolean(spec.checked);
      box.addEventListener('change', () => spec.onChange(box.checked));
      el = box.parentNode;
    } else {
      throw new TypeError('controlSlot: expected an element, { label, min, max, step, value, onInput } or { label, checked, onChange }');
    }
    const remove = () => el.remove?.();
    cleanups.push(remove);
    return remove;
  }

  function addFrameFilter(fn) {
    const removes = phones.map((p) => p.camera.addFilter(fn));
    frameFilters.set(fn, removes);
    return () => {
      frameFilters.delete(fn);
      for (const remove of removes) remove();
    };
  }

  function makeSimContext(name, cleanups) {
    const first = phones[0];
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
      camera: { width: first.camera.width, height: first.camera.height },
      /** fn({ gray, width, height, index, view, truePose }) changes `gray` in place or returns a new one; returns remove(). */
      addFrameFilter(fn) {
        const remove = addFrameFilter(guard(fn));
        cleanups.push(remove);
        return remove;
      },
      controlSlot: (spec) => controlSlot(spec, cleanups),
      truePose: (frameIndex) => first.camera.truePose(frameIndex),
      trackingError: () => first.lastError,
      view: { get: () => first.camera.getView() },
      sensors: first.sensors,
      metrics: first.lens.metrics,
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

  // ---- motion: gestures and hand shake move the camera away from the held view
  function move(phone, time) {
    let view = phone.held;
    if (phone.shake) view = handTremor(view, time);
    if (phone.gesture) {
      phone.gesture.start ??= time;
      const t = time - phone.gesture.start;
      const gesture = SIM_GESTURES[phone.gesture.name];
      if (t >= gesture.ms) phone.gesture = null;
      else view = gesture.at(view, t);
    }
    const moving = view !== phone.held;
    if (moving || phone.moving) phone.camera.setView(view);
    phone.moving = moving;
  }

  // ---- where each camera looks, drawn over the screen view
  const og = outline.getContext('2d');
  function drawOutlines() {
    const screen = screenCanvas();
    const pane = screenPane.getBoundingClientRect();
    if (!og || !screen || !(pane.width > 0)) return;
    const w = Math.round(pane.width);
    const h = Math.round(pane.height);
    if (outline.width !== w || outline.height !== h) {
      outline.width = w;
      outline.height = h;
    }
    og.clearRect(0, 0, w, h);
    const frame = iframe.getBoundingClientRect();
    const rect = screen.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return;
    const left = frame.left - pane.left + rect.left;
    const top = frame.top - pane.top + rect.top;
    for (const phone of phones) {
      const corners = viewOutline(phone.camera.getView(), rect.width, rect.height, phone.camera.width, phone.camera.height);
      if (!corners) continue;
      const mine = phone === selected;
      og.beginPath();
      corners.forEach((p, k) => (k ? og.lineTo(left + p.x, top + p.y) : og.moveTo(left + p.x, top + p.y)));
      og.closePath();
      og.setLineDash(mine ? [] : [6, 5]);
      og.lineWidth = mine ? 2.5 : 1.2;
      og.strokeStyle = PHONE_COLOURS[phone.index];
      og.stroke();
    }
  }

  // ---- the mouse on a phone: camera moves, and two-finger gestures from one mouse
  let pan = null; // { phone, x, y, view }
  let multi = null; // { phone, mode: 'pinch' | 'twist', cx, cy }
  const fire = (phone, type, id, x, y, primary) => {
    const target = phone.element.querySelector('canvas.loupe-lens-canvas');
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
  const fireBoth = (type, e) => {
    const [[x1, y1], [x2, y2]] = fingers(e);
    fire(multi.phone, type, 101, x1, y1, true);
    fire(multi.phone, type, 102, x2, y2, false);
  };
  function listenToPhone(phone) {
    const { element } = phone;
    mount.listen(phone.box, 'pointerdown', () => {
      if (selected !== phone) select(phone.index);
    });
    mount.listen(element, 'contextmenu', (e) => e.preventDefault());
    mount.listen(element, 'pointerdown', (e) => {
      if (!e.isTrusted) return;
      if (e.button === 2) {
        pan = { phone, x: e.clientX, y: e.clientY, view: { ...phone.held } };
      } else if (e.shiftKey || e.altKey) {
        multi = { phone, mode: e.shiftKey ? 'pinch' : 'twist', cx: e.clientX - FINGER_GAP, cy: e.clientY };
        fireBoth('pointerdown', e);
      } else {
        return;
      }
      e.stopPropagation();
      e.preventDefault();
    }, true);
    mount.listen(element, 'wheel', (e) => {
      e.preventDefault();
      if (selected !== phone) select(phone.index);
      const d = Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, phone.held.distance * (1 + e.deltaY * 0.001)));
      setHeld(phone, { distance: d });
      inputs.distance.value = String(d);
    }, { passive: false });
  }
  mount.listen(win, 'pointermove', (e) => {
    if (!e.isTrusted) return;
    if (pan) {
      // per screen pixel of the phone as shown (it is drawn scaled down)
      const scale = 1 / (pan.phone.element.getBoundingClientRect?.().width || pan.phone.element.clientWidth);
      setHeld(pan.phone, { x: pan.view.x - (e.clientX - pan.x) * scale, y: pan.view.y - (e.clientY - pan.y) * scale });
      if (pan.phone === selected) showView();
    } else if (multi) {
      fireBoth('pointermove', e);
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
      fireBoth('pointerup', e);
      multi = null;
    } else {
      return;
    }
    e.stopPropagation();
  }, true);

  /** The calls a test or an author uses on one phone. */
  function phoneHandle(phone) {
    const { camera, sensors } = phone;
    return {
      index: phone.index,
      name: phone.name,
      camera,
      lens: phone.lens,
      sensors,
      /** Sets the held view (what the controls show); a running gesture or hand shake moves on from it. */
      setView: (partial) => {
        setHeld(phone, partial);
        if (phone === selected) showView();
      },
      getView: () => ({ ...phone.held }),
      setOcclusion: (r) => camera.setOcclusion(r),
      /** True_Pose of the latest frame, or of a recent frame by its index. */
      truePose: (frameIndex) => camera.truePose(frameIndex),
      /** Tracking_Error of the lens Homography for the last analysed frame (px RMS), or null. */
      trackingError: () => phone.lastError,
      /** Starts a wand gesture: 'flick-up', 'flick-right', 'twist' or 'shake' (SIM_GESTURES). */
      gesture(name) {
        if (!SIM_GESTURES[name]) throw new TypeError(`unknown Simulator gesture "${name}"`);
        phone.gesture = { name, start: null };
      },
      get gestureRunning() {
        return phone.gesture !== null;
      },
      setHandShake(on) {
        phone.shake = Boolean(on);
        if (phone === selected) shakeBox.checked = phone.shake;
      },
      get handShake() {
        return phone.shake;
      },
      /** Turns the phone on its side (true) or back upright (false). */
      setLandscape: (on) => setLandscape(phone, on),
      get landscape() {
        return phone.landscape;
      },
      /** The breath this phone's microphone hears, 0..1 (0: none). */
      setBlow: (strength) => sensors.setBlow(strength),
      /** Moves the phone to a pose preset: 'front', 'corner', 'steep' or 'far' (VIEW_PRESETS). */
      preset(name) {
        const view = VIEW_PRESETS[name];
        if (!view) throw new TypeError(`unknown Simulator pose preset "${name}"`);
        setHeld(phone, view);
        if (phone === selected) showView();
      },
      /** Where this phone's camera looks on the screen picture (srcW x srcH px), or null. */
      outline: (srcW, srcH) => viewOutline(camera.getView(), srcW, srcH, camera.width, camera.height),
    };
  }

  const first = await addPhone();
  if (!first) return fail('stopped');
  select(0);

  mount.loop((time) => {
    for (const phone of phones) {
      move(phone, time);
      phone.sensors.tick(time);
    }
    drawOutlines();
    showTruth(time);
  });

  const handle = {
    ok: true,
    roomId,
    camera: first.camera,
    lens: first.lens,
    screenWindow: iframe.contentWindow,
    setView: first.setView,
    getView: first.getView,
    setOcclusion: first.setOcclusion,
    /** True_Pose of the latest frame, or of a recent frame by its index. */
    truePose: first.truePose,
    /** Tracking_Error of the lens Homography for the last analysed frame (px RMS), or null. */
    trackingError: first.trackingError,
    /** The Sensor_Source given to the lens, following the view controls. */
    sensors: first.sensors,
    /** Every simulated phone, the first one first. */
    get phones() {
      return phones.filter((p) => p.handle).map((p) => p.handle);
    },
    /** Adds a phone in the same room (as "+ Second phone" does); resolves to it, or null at the limit. */
    addPhone,
    /** Makes phone `index` the one the controls and the mouse drive. */
    select,
    get selected() {
      return selected?.handle ?? null;
    },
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
    /** Removes the screen, the simulated phones, the controls and every listener. */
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
