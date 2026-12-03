// Simulator: the real screen page and a simulated phone side by side.
//
// On the phone:
//   drag            touch (one finger)
//   Shift + drag    two fingers mirrored around a centre: pinch
//   Alt + drag      two fingers turning around a centre: twist
//   right drag      move the camera
//   wheel           move the camera closer or further
// The panel below the phone sets tilt, turn and the occluding hand.

import { startLens } from '../lens/lens-page.js';
import { createSimulatedCamera, DEFAULT_VIEW } from './simulated-camera.js';
import { showError } from '../ui/panel.js';
import { createMount } from '../ui/mount.js';

const FINGER_GAP = 40; // CSS px between the pointer and the fixed centre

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
    doc,
  });

  const lensParams = new URLSearchParams({ app: appPath, room: roomId });
  if (test) lensParams.set('test', '');
  const lens = await startLens({ root: phone, search: lensParams, frameSource: camera, location, importModule: options.importModule });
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
    /** Removes the screen, the simulated phone, the controls and every listener. */
    stop: () => mount.stop(),
  };
  if (test) {
    win.loupeSim = handle;
    mount.onStop(() => {
      if (win.loupeSim === handle) delete win.loupeSim;
    });
  }
  mount.data('ready', 'true');
  return handle;
}
