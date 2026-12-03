// Sound: every page starts with sound off. Sound turns on only when the person
// asks for it (the browser also needs a user gesture to start audio).

export function createAudio({ AudioContextImpl } = {}) {
  let enabled = false;
  let context = null;
  return {
    get enabled() {
      return enabled;
    },
    /** Call from a user gesture (a tap or click). */
    enable() {
      const Impl = AudioContextImpl ?? globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Impl) return false;
      context = context ?? new Impl();
      enabled = true;
      return true;
    },
    disable() {
      enabled = false;
    },
    /** A short tone; does nothing while sound is off. */
    beep(frequency = 660, ms = 80, volume = 0.1) {
      if (!enabled || !context) return;
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.frequency.value = frequency;
      gain.gain.value = volume;
      osc.connect(gain).connect(context.destination);
      osc.start();
      osc.stop(context.currentTime + ms / 1000);
    },
  };
}
