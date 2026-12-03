// The `realistic-camera` Feature: the Simulator's camera gets blur, noise and
// vignette, each with its own control in the Simulator's control slot. It is
// turned on in the Simulator (control or `realistic` URL parameter), never by
// an App.
//
// Options (all optional): { blur, noise, vignette, seed }; defaults are
// blur 1.0 px, noise 6 levels, vignette 30%, seed 1.
// Feature_Api: { state, get() -> { blur, noise, vignette, seed }, set(partial) }

import { DEFAULT_EFFECTS, applyRealisticEffects } from '../../core/features/realistic-camera/index.js';

export const CONTROLS = Object.freeze({
  blur: Object.freeze({ label: 'Blur (px)', min: 0, max: 3, step: 0.1 }),
  noise: Object.freeze({ label: 'Noise (levels)', min: 0, max: 20, step: 0.5 }),
  vignette: Object.freeze({ label: 'Vignette (corner darkening)', min: 0, max: 0.6, step: 0.05 }),
});

function number(options, name, min, max) {
  const v = options[name];
  if (v === undefined) return DEFAULT_EFFECTS[name];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new Error(`realistic-camera: option ${name} must be a number from ${min} to ${max}, got ${String(v)}`);
  }
  return v;
}

export function start(ctx, options = {}) {
  const settings = {
    blur: number(options, 'blur', CONTROLS.blur.min, CONTROLS.blur.max),
    noise: number(options, 'noise', CONTROLS.noise.min, CONTROLS.noise.max),
    vignette: number(options, 'vignette', CONTROLS.vignette.min, CONTROLS.vignette.max),
    seed: options.seed === undefined ? DEFAULT_EFFECTS.seed : Number(options.seed) >>> 0,
  };
  const undo = [];

  undo.push(ctx.addFrameFilter(({ gray, width, height, view }) => applyRealisticEffects(gray, width, height, { ...settings, view })));

  for (const name of Object.keys(CONTROLS)) {
    undo.push(ctx.controlSlot({ ...CONTROLS[name], value: settings[name], onInput: (value) => { settings[name] = value; } }));
  }

  let stopped = false;
  const api = Object.freeze({
    state: 'on',
    get: () => ({ ...settings }),
    set(partial = {}) {
      for (const name of ['blur', 'noise', 'vignette']) if (partial[name] !== undefined) settings[name] = number(partial, name, CONTROLS[name].min, CONTROLS[name].max);
      if (partial.seed !== undefined) settings.seed = Number(partial.seed) >>> 0;
    },
  });
  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      for (const fn of undo.reverse()) fn();
    },
  };
}
