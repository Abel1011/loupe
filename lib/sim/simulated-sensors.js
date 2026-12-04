// Simulated Sensor_Source: rotation, motion and orientation readings that
// follow the Simulator's view controls, so Features that read ctx.sensors
// (layer3d, wand, tilt) work without a phone. Same shape as the lens's own
// Sensor_Source and createFakeSensorSource in tests/fake-dom.js.
//
// The microphone is the Simulator's own: while setBlow(strength) is above 0
// it hears breath noise of that strength, as long as the Simulator's "Blow
// (hold)" button is held; otherwise it passes on the browser's microphone from
// `base` when the browser allows it, and silence when it does not.

import { createViewSensorModel } from '../core/sim/sensors.js';
import { BLOW_FULL_LEVEL } from '../core/features/mic/index.js';

const SAMPLE_RATE = 48000; // of the microphone when the browser gives none
const BREATH_HZ = 800; // breath noise keeps most of its energy below 2 kHz

/**
 * createBreathNoise(seed) -> fill(out, sampleRate, strength)
 * Fills `out` with low-passed noise whose RMS level is strength *
 * BLOW_FULL_LEVEL, so the mic Feature's Blow detection reads a Blow of that
 * strength. The same seed always gives the same samples.
 */
export function createBreathNoise(seed = 1) {
  let state = seed >>> 0 || 1;
  let low = 0;
  const random = () => {
    // xorshift32: cheap and repeatable.
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 0x100000000 - 0.5;
  };
  return (out, sampleRate, strength) => {
    const k = 1 - Math.exp((-2 * Math.PI * BREATH_HZ) / sampleRate);
    let sum = 0;
    for (let i = 0; i < out.length; i++) {
      low += k * (random() - low);
      out[i] = low;
      sum += low * low;
    }
    const rms = Math.sqrt(sum / Math.max(1, out.length));
    const gain = rms > 0 ? (Math.max(0, Math.min(1, strength)) * BLOW_FULL_LEVEL) / rms : 0;
    for (let i = 0; i < out.length; i++) out[i] *= gain;
  };
}

/**
 * createSimulatedSensors({ getView, base, seed }) -> Sensor_Source plus tick(time).
 *   getView()  the Simulated_Camera view
 *   base       a Sensor_Source whose openMicrophone is passed on (optional)
 *   seed       seed of the breath noise (optional)
 * tick(time) emits one orientation and one motion reading (time in ms) to the
 * listeners once requestMotion() has been granted; the Simulator calls it on
 * every animation frame. setBlow(strength) sets the breath the microphone
 * hears, 0..1 (0: none). stop() removes every listener and closes every
 * microphone it opened.
 */
export function createSimulatedSensors({ getView, base = null, seed = 1 } = {}) {
  const orientationListeners = new Set();
  const motionListeners = new Set();
  const microphones = new Set();
  const model = createViewSensorModel();
  const breath = createBreathNoise(seed);
  let granted = false;
  let blow = 0;

  const add = (set, fn) => {
    if (typeof fn !== 'function') throw new TypeError('a sensor listener needs a function');
    const entry = (reading) => fn(reading);
    set.add(entry);
    return () => set.delete(entry);
  };
  const emit = (set, reading) => {
    for (const fn of [...set]) {
      try {
        fn(reading);
      } catch (error) {
        console.error('Loupe simulator: a sensor listener failed', error);
      }
    }
  };

  // The browser's microphone, or null when there is none or it is not allowed.
  const openOwn = () => {
    if (!base?.openMicrophone) return Promise.resolve(null);
    return Promise.resolve().then(() => base.openMicrophone()).catch(() => null);
  };

  return {
    requestMotion() {
      granted = true;
      return Promise.resolve('granted');
    },
    onOrientation: (fn) => add(orientationListeners, fn),
    onMotion: (fn) => add(motionListeners, fn),
    screenAngle: () => 0,
    onScreenAngle: () => () => {},
    openMicrophone() {
      return openOwn().then((own) => {
        const sampleRate = own?.sampleRate ?? SAMPLE_RATE;
        const mic = {
          sampleRate,
          read(out) {
            if (blow > 0) breath(out, sampleRate, blow);
            else if (own) own.read(out);
            else out.fill(0);
          },
          close() {
            if (!microphones.delete(mic)) return;
            own?.close();
          },
        };
        microphones.add(mic);
        return mic;
      });
    },
    /** Sets the breath the microphone hears, 0..1 (0: none). */
    setBlow(strength) {
      blow = Number.isFinite(strength) ? Math.max(0, Math.min(1, strength)) : 0;
    },
    get blow() {
      return blow;
    },
    /** The readings of a still phone at the current view, whether or not anyone listens (for tests). */
    read(time = 0) {
      const view = getView();
      const still = createViewSensorModel();
      return { orientation: still.orientation(view, time), motion: still.motion(view, time) };
    },
    tick(time) {
      if (!granted || (!orientationListeners.size && !motionListeners.size)) return;
      const view = getView();
      if (orientationListeners.size) emit(orientationListeners, model.orientation(view, time));
      if (motionListeners.size) emit(motionListeners, model.motion(view, time));
    },
    get listenerCount() {
      return orientationListeners.size + motionListeners.size;
    },
    get openMicrophones() {
      return microphones.size;
    },
    stop() {
      orientationListeners.clear();
      motionListeners.clear();
      for (const mic of [...microphones]) mic.close();
      blow = 0;
    },
  };
}
