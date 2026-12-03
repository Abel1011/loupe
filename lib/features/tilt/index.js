// `tilt`: turn the phone like a steering wheel. A Permission_Button starts the
// motion sensors when pressed, and the App gets the Tilt_Reading (roll and
// pitch in degrees, -90..90) on every motion reading, which a phone sends
// about 60 times a second (Req 17). The reading is relative to the phone's
// position at the last press of the calibrate control, or to the first
// reading until the player calibrates, and it follows the screen orientation.
// Nothing leaves the phone.
//
// Feature_Api:
//   state              'off' | 'asking' | 'on' | 'unavailable'
//   roll, pitch        the latest Tilt_Reading in degrees (0 before the first reading)
//   reading            { roll, pitch } of the same
//   orientation        current screen angle: 0, 90, 180 or 270
//   calibrated         true after calibrate() or a press of the calibrate control
//   onTilt(fn)         fn({ roll, pitch }) on every reading -> off
//   calibrate()        the phone's position now becomes zero roll and zero pitch
//   off()              stops the motion sensors; the button can ask again
// Options: none.

import { tiltFromGravity } from '../../core/features/tilt/index.js';

export function start(ctx, options = {}) {
  if (options && Object.keys(options).length) throw new TypeError('tilt: this Feature has no options');

  const listeners = new Set();
  let button = null;
  let stopped = false;
  let generation = 0; // changes on every off(), so a late answer is dropped
  let offMotion = null;
  let offScreen = null;
  let latest = null; // last gravity { x, y, z }
  let reference = null; // gravity at the calibration, or the first reading
  let calibrated = false;
  let wantReference = false; // calibrate pressed before any reading
  let angle = readAngle();
  let reading = { roll: 0, pitch: 0 };

  function readAngle() {
    const a = ctx.sensors.screenAngle?.();
    return a === 90 || a === 180 || a === 270 ? a : 0;
  }

  // ---- the page parts: sensor button, calibrate button, readout -------------
  let element = null;
  let holder = null;
  let calibrateButton = null;
  let readout = null;
  let removeElement = null;
  const makeDom = (d) => {
    element = d.createElement('div');
    element.className = 'loupe-tilt';
    element.style.position = 'absolute';
    element.style.left = '8px';
    element.style.bottom = '8px';
    holder = d.createElement('div');
    element.appendChild(holder);
    calibrateButton = d.createElement('button');
    calibrateButton.className = 'loupe-tilt-calibrate';
    calibrateButton.setAttribute('type', 'button');
    calibrateButton.textContent = 'Calibrate';
    calibrateButton.hidden = true;
    calibrateButton.addEventListener('click', onCalibrateClick);
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'touchend']) {
      calibrateButton.addEventListener(type, stopEvent);
    }
    element.appendChild(calibrateButton);
    readout = d.createElement('div');
    readout.className = 'loupe-tilt-readout';
    readout.setAttribute('aria-live', 'off');
    element.appendChild(readout);
    removeElement = ctx.addElement(element);
  };
  function stopEvent(e) {
    e?.stopPropagation?.();
  }
  function onCalibrateClick(e) {
    e?.stopPropagation?.();
    calibrate();
  }

  const showReading = () => {
    if (!readout) return;
    readout.textContent = latest ? `roll ${Math.round(reading.roll)}°  pitch ${Math.round(reading.pitch)}°` : '';
    element.setAttribute('data-roll', reading.roll.toFixed(1));
    element.setAttribute('data-pitch', reading.pitch.toFixed(1));
    element.setAttribute('data-orientation', String(angle));
  };

  function compute() {
    if (!latest) return;
    if (!reference || wantReference) {
      reference = latest;
      wantReference = false;
    }
    reading = tiltFromGravity(latest, angle, reference);
    showReading();
  }

  function onMotion(m) {
    const g = m?.accelerationIncludingGravity;
    if (!g || ![g.x, g.y, g.z].every((v) => typeof v === 'number' && Number.isFinite(v))) return;
    if (g.x === 0 && g.y === 0 && g.z === 0) return;
    latest = { x: g.x, y: g.y, z: g.z };
    compute();
    const out = { roll: reading.roll, pitch: reading.pitch };
    for (const fn of [...listeners]) ctx.guard(fn)(out);
  }

  function calibrate() {
    if (stopped) return;
    calibrated = true;
    if (latest) {
      reference = latest;
      compute();
    } else {
      wantReference = true; // the next reading becomes zero
    }
  }

  function stopSensors() {
    offMotion?.();
    offMotion = null;
    offScreen?.();
    offScreen = null;
  }

  // The request runs inside the button press (Req 17.1, 7.2).
  function request() {
    const mine = ++generation;
    return Promise.resolve(ctx.sensors.requestMotion()).then((answer) => {
      if (stopped || mine !== generation) return false;
      if (answer !== 'granted') {
        throw new Error(answer === 'denied' ? 'permission to use the motion sensors was refused' : 'this phone has no motion sensors');
      }
      angle = readAngle();
      offMotion = ctx.sensors.onMotion(ctx.guard(onMotion));
      offScreen = ctx.sensors.onScreenAngle?.(
        ctx.guard(() => {
          angle = readAngle();
          compute();
          const out = { roll: reading.roll, pitch: reading.pitch };
          for (const fn of [...listeners]) ctx.guard(fn)(out);
        }),
      ) ?? null;
      calibrateButton.hidden = false;
      return true;
    });
  }

  function makeButton() {
    button = ctx.permissionButton({ label: 'Tilt', name: 'Motion sensors', request });
    holder?.appendChild(button.element);
  }

  function off() {
    generation++;
    stopSensors();
    latest = null;
    reference = null;
    calibrated = false;
    wantReference = false;
    reading = { roll: 0, pitch: 0 };
    if (calibrateButton) calibrateButton.hidden = true;
    showReading();
    if (button) {
      button.destroy();
      button = null;
    }
    if (!stopped) makeButton();
  }

  makeButton();
  makeDom(button.element.ownerDocument);
  holder.appendChild(button.element);

  const api = Object.freeze({
    get state() {
      return button ? button.state : 'off';
    },
    get roll() {
      return reading.roll;
    },
    get pitch() {
      return reading.pitch;
    },
    get reading() {
      return { roll: reading.roll, pitch: reading.pitch };
    },
    get orientation() {
      return angle;
    },
    get calibrated() {
      return calibrated;
    },
    onTilt(fn) {
      if (typeof fn !== 'function') throw new TypeError('tilt: a listener must be a function');
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    calibrate,
    off,
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      generation++;
      stopSensors();
      calibrateButton?.removeEventListener('click', onCalibrateClick);
      button?.destroy();
      button = null;
      removeElement?.();
      listeners.clear();
    },
  };
}
