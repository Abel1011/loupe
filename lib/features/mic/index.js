// `mic`: blow into the phone. A Permission_Button asks for the microphone
// when pressed, a Level_Meter shows the sound level, and the App gets Blow
// start, strength and end events (Req 16). Audio stays on the phone: it is
// read into a small buffer, measured and dropped. Nothing is recorded,
// played or sent to the room.
//
// Feature_Api:
//   state            'off' | 'asking' | 'on' | 'unavailable'
//   level            Level_Meter value, 0..1
//   blowing          true while a Blow lasts
//   strength         strength of the Blow now, 0..1 (0 when none)
//   onBlowStart(fn)  fn({ strength })  -> off
//   onBlowStrength(fn) fn({ strength }) -> off, at least 10 times a second while a Blow lasts
//   onBlowEnd(fn)    fn({ strength: 0 }) -> off
//   off()            turns the microphone off; the button can ask again
// Options: { threshold } the Blow threshold as an RMS level (default 0.02).

import { blockLevel, createBlowState, detectBlow, BLOW_THRESHOLD } from '../../core/features/mic/index.js';

const BLOCK_SAMPLES = 1024;
// One block lasts 21 ms at 48 kHz, so reading every 20 ms keeps up with the
// microphone and updates the Level_Meter about 50 times a second.
const READ_MS = 20;

export function start(ctx, options = {}) {
  const threshold = options.threshold ?? BLOW_THRESHOLD;
  if (!(typeof threshold === 'number' && threshold > 0 && threshold < 1)) {
    throw new TypeError('mic: option "threshold" must be a number above 0 and below 1');
  }

  const listeners = { start: new Set(), strength: new Set(), end: new Set() };
  const block = new Float32Array(BLOCK_SAMPLES);
  let mic = null;
  let timer = null;
  let generation = 0; // changes on every off(), so a late microphone is dropped
  let stopped = false;
  let level = 0;
  let blow = createBlowState();
  let strength = 0;
  let button = null;

  // ---- the page parts: button, Level_Meter ---------------------------------
  let element = null;
  let meterBar = null;
  let buttonHolder = null;
  let removeElement = null;
  const makeDom = (d) => {
    element = d.createElement('div');
    element.className = 'loupe-mic';
    element.style.position = 'absolute';
    element.style.left = '8px';
    element.style.top = '8px';
    buttonHolder = d.createElement('div');
    element.appendChild(buttonHolder);
    const meter = d.createElement('div');
    meter.className = 'loupe-mic-meter';
    meter.setAttribute('role', 'meter');
    meter.setAttribute('aria-label', 'Microphone level');
    meter.style.width = '120px';
    meter.style.height = '8px';
    meter.style.background = 'rgba(0,0,0,0.5)';
    meterBar = d.createElement('div');
    meterBar.className = 'loupe-mic-level';
    meterBar.style.height = '100%';
    meterBar.style.width = '0%';
    meterBar.style.background = '#7fd';
    meter.appendChild(meterBar);
    element.appendChild(meter);
    removeElement = ctx.addElement(element);
  };

  const showLevel = () => {
    if (!meterBar) return;
    meterBar.style.width = `${Math.round(level * 100)}%`;
    element.setAttribute('data-level', level.toFixed(3));
  };

  const emit = (type, value) => {
    for (const fn of [...listeners[type]]) ctx.guard(fn)({ strength: value });
  };

  function endBlow() {
    if (blow.blowing) emit('end', 0);
    blow = createBlowState();
    strength = 0;
  }

  function tick() {
    if (!mic) return;
    mic.read(block);
    level = blockLevel(block);
    showLevel();
    const result = detectBlow(block, mic.sampleRate, blow, { threshold, durationMs: (BLOCK_SAMPLES / mic.sampleRate) * 1000 });
    blow = result.state;
    strength = blow.blowing ? result.strength : 0;
    if (result.event === 'start') {
      emit('start', result.strength);
      emit('strength', result.strength);
    } else if (result.event === 'strength') emit('strength', result.strength);
    else if (result.event === 'end') emit('end', 0);
  }

  function closeMic() {
    if (timer !== null) clearInterval(timer);
    timer = null;
    const open = mic;
    mic = null;
    try {
      open?.close();
    } catch {
      // The microphone is gone either way.
    }
  }

  // The request runs inside the button press (Req 16.1, 7.2).
  function request() {
    const mine = ++generation;
    return ctx.sensors.openMicrophone().then((opened) => {
      if (stopped || mine !== generation) {
        opened.close();
        return false;
      }
      mic = opened;
      timer = setInterval(ctx.guard(tick), READ_MS);
      return true;
    });
  }

  function makeButton() {
    button = ctx.permissionButton({ label: 'Microphone', name: 'Microphone', request });
    buttonHolder?.appendChild(button.element);
  }

  function off() {
    generation++;
    closeMic();
    endBlow();
    level = 0;
    showLevel();
    if (button) {
      button.destroy();
      button = null;
    }
    if (!stopped) makeButton();
  }

  makeButton();
  makeDom(button.element.ownerDocument);
  buttonHolder.appendChild(button.element);

  const on = (type) => (fn) => {
    if (typeof fn !== 'function') throw new TypeError('mic: a listener must be a function');
    listeners[type].add(fn);
    return () => listeners[type].delete(fn);
  };

  const api = Object.freeze({
    get state() {
      return button ? button.state : 'off';
    },
    get level() {
      return level;
    },
    get blowing() {
      return blow.blowing;
    },
    get strength() {
      return strength;
    },
    onBlowStart: on('start'),
    onBlowStrength: on('strength'),
    onBlowEnd: on('end'),
    off,
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      generation++;
      closeMic();
      blow = createBlowState();
      button?.destroy();
      button = null;
      removeElement?.();
      for (const set of Object.values(listeners)) set.clear();
    },
  };
}
