// Marker_Scale controller of the `marker-size` Feature. Pure: no clock, no
// browser globals. The caller gives every event its own time `now` in ms.
//
// The scale starts at 1. It grows by 1.2 (up to 2.6) when any connected phone
// has gone 2.5 s without Markers while the Marker_Frame is shown, or reports a
// median Marker side under 18 px. Otherwise it shrinks by 1.12 (down to 1)
// when every connected phone tracks the screen and each one saw a median
// above 30 px in its latest report since the last change. A phone that does
// not see the screen holds the size, so a blind phone and a close one never
// make the Markers grow and shrink in turn. Grow wins over shrink. At most one change every 1.5 s, and none while the Marker_Frame is
// hidden.

import { markerSize } from '../../markers/frame.js';

export const SCALE_MIN = 1;
export const SCALE_MAX = 2.6;
export const GROW_FACTOR = 1.2;
export const SHRINK_FACTOR = 1.12;
export const BLIND_MS = 2500; // a phone without Markers this long triggers a grow
export const SMALL_PX = 18; // a median Marker side below this triggers a grow
export const LARGE_PX = 30; // a median Marker side above this lets the Markers shrink: they settle just
// big enough for the farthest phone (30 / 1.12 stays above 18, so they never bounce)
export const MIN_CHANGE_MS = 1500; // at least this long between two changes
export const STALE_MS = 5000; // a report older than this is ignored

/** A controller at scale 1 with the Marker_Frame shown. */
export function createMarkerScaleState() {
  return { scale: SCALE_MIN, lastChange: -Infinity, shown: true, shownAt: -Infinity, phones: new Map() };
}

/** The Marker_Size in the units of a rectangle w x h (the window) for a scale: markerSize(w, h, { scale }) of the frame. */
export function markerSizeForScale(scale, w, h) {
  return markerSize(w, h, { scale });
}

/**
 * decideMarkerScale(state, event) -> { state, scale, changed }
 * Events (each with `now` in ms):
 *   { type: 'report', phoneId, tracking, medianPx, sinceMarkersMs }
 *   { type: 'leave', phoneId }
 *   { type: 'frameShown', shown }
 *   { type: 'tick' }
 * The given state is not changed; `state` of the result is the next one.
 */
export function decideMarkerScale(state, event) {
  const now = event.now;
  const phones = new Map(state.phones);
  let { shown, shownAt } = state;

  if (event.type === 'report') {
    const before = phones.get(event.phoneId);
    const tracking = event.tracking === true;
    const medianPx = Number.isFinite(event.medianPx) ? event.medianPx : 0;
    const since = Number.isFinite(event.sinceMarkersMs) ? event.sinceMarkersMs : 0;
    const large = tracking && medianPx > LARGE_PX;
    phones.set(event.phoneId, {
      at: now,
      tracking,
      medianPx,
      sinceMarkersMs: since,
      largeSince: large ? (before?.largeSince ?? now) : null,
    });
  } else if (event.type === 'leave') {
    phones.delete(event.phoneId);
  } else if (event.type === 'frameShown') {
    const next = event.shown === true;
    if (next !== shown) {
      shown = next;
      if (next) shownAt = now;
      // What phones saw while the frame was hidden says nothing about the Markers.
      for (const [id, p] of phones) phones.set(id, { ...p, largeSince: null });
    }
  }

  let scale = state.scale;
  let lastChange = state.lastChange;
  let changed = false;
  if (shown && now - lastChange >= MIN_CHANGE_MS) {
    const fresh = [...phones.values()].filter((p) => now - p.at <= STALE_MS);
    // Evidence counts only from the moment the Markers could have been seen.
    const since = Math.max(shownAt, lastChange);
    const grow = fresh.some((p) => {
      const blind = Math.min(p.sinceMarkersMs, p.at - since) >= BLIND_MS;
      const small = p.tracking && p.medianPx > 0 && p.medianPx < SMALL_PX && p.at > lastChange;
      return blind || small;
    });
    // Shrink on what every phone reports now, measured on the current size.
    const shrink = !grow && fresh.length > 0
      && fresh.every((p) => p.tracking && p.largeSince !== null && p.at > lastChange);
    if (grow && scale < SCALE_MAX) {
      scale = Math.min(SCALE_MAX, scale * GROW_FACTOR);
      changed = true;
    } else if (shrink && scale > SCALE_MIN) {
      scale = Math.max(SCALE_MIN, scale / SHRINK_FACTOR);
      changed = true;
    }
    if (changed) {
      lastChange = now;
      for (const [id, p] of phones) phones.set(id, { ...p, largeSince: null });
    }
  }
  return { state: { scale, lastChange, shown, shownAt, phones }, scale, changed };
}
