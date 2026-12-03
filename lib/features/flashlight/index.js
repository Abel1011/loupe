// `flashlight`: the phone's Torch as a button. The first press turns the Torch
// of the rear camera on, the next press turns it off (Req 17.6). Without a
// camera track that supports the Torch, or when the frames come from a given
// frame source, the button says the flashlight is not available on this
// phone (Req 17.7). The Torch is switched through the camera track already
// open, so no second camera request is made and nothing leaves the phone.
//
// Feature_Api:
//   state   'off' | 'asking' | 'on' | 'unavailable'
//   off()   turns the Torch off; the button can turn it on again

import { torchSupported } from '../../core/features/flashlight/index.js';

const NOT_AVAILABLE = 'Flashlight is not available on this phone';

export function start(ctx) {
  let button = null;
  let stopped = false;
  let generation = 0; // changes on every off(), so a late answer is dropped
  let track = null; // the camera track while the Torch is on

  const setTorch = (value) => track.applyConstraints({ advanced: [{ torch: value }] });

  // The press that turns the Torch on runs inside the button's click.
  function request() {
    const mine = ++generation;
    const candidate = ctx.cameraTrack();
    let capabilities = null;
    try {
      capabilities = candidate?.getCapabilities?.() ?? null;
    } catch {
      capabilities = null;
    }
    if (!candidate || !torchSupported(capabilities)) return false;
    track = candidate;
    return setTorch(true).then(
      () => {
        if (stopped || mine !== generation) {
          release();
          return false;
        }
        return true;
      },
      (error) => {
        track = null;
        throw error;
      },
    );
  }

  function release() {
    const open = track;
    track = null;
    if (!open) return;
    try {
      open.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
    } catch {
      // The track is gone, and so is the light.
    }
  }

  function makeButton() {
    const pb = ctx.permissionButton({ label: 'Flashlight', name: 'Flashlight', request });
    pb.onChange((state) => {
      if (state === 'unavailable') {
        pb.message.textContent = NOT_AVAILABLE;
      } else if (state === 'on') {
        pb.button.textContent = 'Flashlight off';
        pb.button.disabled = false; // the next press turns the Torch off
      }
    });
    pb.button.addEventListener('click', () => {
      if (pb.state === 'on' && pb === button) off();
    });
    button = pb;
    holder.appendChild(pb.element);
  }

  function off() {
    generation++;
    release();
    button?.destroy();
    button?.element.remove?.();
    button = null;
    if (!stopped) makeButton();
  }

  const holder = ctx.document.createElement('div');
  holder.className = 'loupe-flashlight';
  holder.style.position = 'absolute';
  holder.style.right = '8px';
  holder.style.top = '8px';
  const removeHolder = ctx.addElement(holder);
  makeButton();

  const api = Object.freeze({
    get state() {
      return button ? button.state : 'off';
    },
    off,
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      generation++;
      release();
      button?.destroy();
      button = null;
      removeHolder?.();
    },
  };
}
