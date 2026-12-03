// Simulated Sensor_Source: rotation, motion and orientation readings that
// follow the Simulator's view controls, so Features that read ctx.sensors
// (layer3d, wand, tilt) work without a phone. Same shape as the lens's own
// Sensor_Source and createFakeSensorSource in tests/fake-dom.js. The
// microphone comes from `base` (the browser's own), when given.

import { createViewSensorModel } from '../core/sim/sensors.js';

/**
 * createSimulatedSensors({ getView, base }) -> Sensor_Source plus tick(time).
 *   getView()  the Simulated_Camera view
 *   base       a Sensor_Source whose openMicrophone is used (optional)
 * tick(time) emits one orientation and one motion reading (time in ms) to the
 * listeners once requestMotion() has been granted; the Simulator calls it on
 * every animation frame. stop() removes every listener.
 */
export function createSimulatedSensors({ getView, base = null } = {}) {
  const orientationListeners = new Set();
  const motionListeners = new Set();
  const model = createViewSensorModel();
  let granted = false;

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
      if (base?.openMicrophone) return base.openMicrophone();
      return Promise.reject(Object.assign(new Error('the Simulator has no microphone'), { name: 'NotFoundError' }));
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
    stop() {
      orientationListeners.clear();
      motionListeners.clear();
    },
  };
}
