// The `zoom` Feature: freeze the camera view and zoom in up to six times.
// The lens page owns the view (ctx.view); this Feature adds the two tools, a
// slider, a two-finger pinch held by an input claim and a message.
//
// Feature_Api: { state, frozen(), setFrozen(bool), zoom(), setZoom(n) }

import { clampZoom, pinchZoom } from '../../core/features/zoom/index.js';

const MESSAGE_MS = 3000;
export const NEEDS_SCREEN_MESSAGE = 'Freezing needs the screen in view';

export function start(ctx) {
  const doc = ctx.document ?? ctx.root?.ownerDocument ?? globalThis.document;
  let frozen = false;
  let zoom = 1;
  let open = false;
  let release = null;
  let messageTimer = null;
  let stopped = false;

  // ---- elements: the zoom panel with its slider, and the message ----------
  const panel = doc.createElement('div');
  panel.className = 'loupe-zoom-panel';
  Object.assign(panel.style, {
    position: 'absolute', right: '76px', top: '12px', padding: '8px 12px', borderRadius: '8px',
    background: 'rgba(0, 0, 0, 0.55)', color: '#fff', font: '600 14px system-ui, sans-serif', display: 'none',
  });
  const slider = doc.createElement('input');
  slider.setAttribute('type', 'range');
  slider.setAttribute('min', '1');
  slider.setAttribute('max', '6');
  slider.setAttribute('step', '0.1');
  slider.setAttribute('aria-label', 'Zoom');
  slider.value = '1';
  slider.style.width = '160px';
  slider.style.touchAction = 'none';
  const readout = doc.createElement('span');
  readout.className = 'loupe-zoom-readout';
  panel.appendChild(slider);
  panel.appendChild(readout);

  const message = doc.createElement('div');
  message.className = 'loupe-zoom-message';
  message.setAttribute('role', 'alert');
  Object.assign(message.style, {
    position: 'absolute', left: '50%', top: '16px', transform: 'translateX(-50%)', padding: '8px 14px', borderRadius: '8px',
    background: 'rgba(0, 0, 0, 0.7)', color: '#fff', font: '600 15px system-ui, sans-serif', display: 'none',
  });
  message.hidden = true;

  const removePanel = ctx.addElement(panel);
  const removeMessage = ctx.addElement(message);

  const showReadout = () => {
    readout.textContent = ` ${zoom.toFixed(1)}×`;
    slider.value = String(zoom);
  };
  showReadout();

  function say(text) {
    message.textContent = text;
    message.hidden = false;
    message.style.display = 'block';
    clearTimeout(messageTimer);
    messageTimer = setTimeout(hideMessage, MESSAGE_MS);
  }
  function hideMessage() {
    clearTimeout(messageTimer);
    messageTimer = null;
    message.textContent = '';
    message.hidden = true;
    message.style.display = 'none';
  }

  // ---- the view ----------------------------------------------------------
  function setZoom(n, center) {
    zoom = clampZoom(n);
    const state = ctx.view.set(center ? { zoom, center } : { zoom });
    zoom = state.zoom;
    showReadout();
    return zoom;
  }

  function setFrozen(on) {
    const want = Boolean(on);
    if (want === frozen) return frozen;
    let state = ctx.view.set({ frozen: want });
    // A frame without a Homography cannot be frozen: stay live (Req 12.5).
    if (want && !state.frozenTracked) {
      state = ctx.view.set({ frozen: false });
      say(NEEDS_SCREEN_MESSAGE);
    } else hideMessage();
    frozen = state.frozen;
    freezeTool.update({ on: frozen });
    return frozen;
  }

  const freezeTool = ctx.toolSlot({ label: 'Freeze', icon: '❄', on: false, onPress: () => setFrozen(!frozen) });

  // ---- the pinch, held by an input claim while the zoom tool is open -----
  const fingers = new Map(); // pointer id -> CSS point
  let pinch = null; // { startZoom, startDistance }
  const distance = () => {
    const [a, b] = [...fingers.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const claim = {
    predicate: () => open,
    onDown(p) {
      fingers.set(p.id, p.css);
      if (fingers.size === 2) {
        pinch = { startZoom: zoom, startDistance: distance() };
        if (zoom <= 1) {
          const [a, b] = [...fingers.values()];
          ctx.view.set({ center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } });
        }
      }
    },
    onMove(p) {
      if (!fingers.has(p.id)) return;
      fingers.set(p.id, p.css);
      if (fingers.size === 2 && pinch) setZoom(pinchZoom(pinch.startZoom, pinch.startDistance, distance()));
    },
    onUp(p) {
      fingers.delete(p.id);
      if (fingers.size < 2) pinch = null;
    },
  };

  function setOpen(on) {
    open = Boolean(on);
    panel.style.display = open ? 'block' : 'none';
    zoomTool.update({ on: open });
    if (open && !release) release = ctx.inputClaim.grab(claim);
    if (!open && release) {
      release();
      release = null;
      fingers.clear();
      pinch = null;
    }
  }

  const zoomTool = ctx.toolSlot({ label: 'Zoom', icon: '🔍', on: false, onPress: () => setOpen(!open) });

  const onSlider = () => setZoom(Number(slider.value));
  slider.addEventListener('input', onSlider);
  slider.addEventListener('change', onSlider);

  const api = Object.freeze({
    state: 'on',
    frozen: () => frozen,
    setFrozen,
    zoom: () => zoom,
    setZoom: (n) => setZoom(n),
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      slider.removeEventListener('input', onSlider);
      slider.removeEventListener('change', onSlider);
      if (release) release();
      release = null;
      clearTimeout(messageTimer);
      freezeTool();
      zoomTool();
      removePanel();
      removeMessage();
      ctx.view.clear();
    },
  };
}
