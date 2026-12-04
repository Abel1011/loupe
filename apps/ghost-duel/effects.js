// Ghost Duel: the Shot_Effects the screen draws. { kind: 'miss' | 'hit', at, x, y, phoneId, points?, name?, golden? }.
// The effect keeps the shooter's phone id; the screen draws it in that phone's Phone_Colour.

import { EFFECT_MS } from './constants.js';

/** A miss ring or a hit burst at (x, y) for the shooter `phoneId`, started at Clock_Time `at`. */
export function shotEffect(kind, at, x, y, phoneId, extra = {}) {
  const effect = { kind, at, x, y, phoneId };
  if (kind === 'hit') Object.assign(effect, { points: extra.points ?? 1, name: extra.name ?? '', golden: !!extra.golden });
  return effect;
}

/** Age over duration, clamped to [0, 1]. */
export function effectProgress(effect, now) {
  return Math.max(0, Math.min(1, (now - effect.at) / EFFECT_MS));
}

/** True once the effect has run its course. */
export function isEffectDone(effect, now) {
  return effectProgress(effect, now) >= 1;
}
