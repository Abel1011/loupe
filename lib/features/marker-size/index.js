// `marker-size`: the Markers follow how far the phones are (Req 14). Each phone
// reports once a second how well it sees the Markers; the screen grows the
// Marker_Scale when a phone cannot find them or sees them small, and shrinks
// it when every phone sees them large. A size change is announced to the
// phones before the new frame is drawn, and during the change the phone
// solves against both the old and the new layout so tracking stays exact.
//
// Channel "loupe:marker-size", phone to screen:
//   { tracking, medianPx, sinceMarkersMs }   once a second
//
// The screen sets the Marker_Scale (ctx.markerFrame.setScale): the Markers grow by
// 1.2 up to 2.6 times their default side (6.8% of the window's shorter side, at most 22%), and the
// strip they sit in grows with them while the scene shrinks to fit inside it.
//
// The **+** and **−** keys on the screen (also = and -) step the Marker_Scale by hand,
// by the same factors and within the same limits. The automatic rule goes on from
// there: it waits as after any change, then follows the phones again.
//
// Feature_Api:
//   screen: { scale, size, reports }  the Marker_Scale and the Marker_Size now (scene units),
//                                 and the latest report of each phone [{ phoneId, tracking, medianPx, sinceMarkersMs }]
//   lens:   { size, changing, tracking, medianPx }  the Marker_Size the phone matches, whether it is
//                                 solving against two layouts, whether it tracks now, and the
//                                 median Marker side it sees in detection pixels (0: none seen lately)

import {
  createMarkerScaleState, decideMarkerScale, createLayoutChange, medianMarkerSide, sameLayout,
  SCALE_MIN, SCALE_MAX, GROW_FACTOR, SHRINK_FACTOR,
} from '../../core/features/marker-size/index.js';

const REPORT_MS = 1000; // one report and one tick a second
const clock = () => (globalThis.performance ?? Date).now();
const GROW_KEYS = ['+', '='];
const SHRINK_KEYS = ['-', '−'];

/**
 * The state after a step by hand: up by GROW_FACTOR or down by SHRINK_FACTOR,
 * within SCALE_MIN..SCALE_MAX. It counts as a change, so the automatic rule
 * waits as after its own and forgets what phones saw on the old size.
 */
export function stepMarkerScale(state, up, now) {
  const scale = up ? Math.min(SCALE_MAX, state.scale * GROW_FACTOR) : Math.max(SCALE_MIN, state.scale / SHRINK_FACTOR);
  if (scale === state.scale) return { state, scale, changed: false };
  const phones = new Map([...state.phones].map(([id, p]) => [id, { ...p, largeSince: null }]));
  return { state: { ...state, scale, lastChange: now, phones }, scale, changed: true };
}

export function start(ctx) {
  return ctx.page === 'screen' ? startScreen(ctx) : startLens(ctx);
}

// ---- the screen ----------------------------------------------------------------

function startScreen(ctx) {
  let state = createMarkerScaleState();

  const feed = (event) => {
    const result = decideMarkerScale(state, { ...event, now: clock() });
    state = result.state;
    if (result.changed) ctx.markerFrame.setScale(result.scale);
  };
  // The Marker_Frame can be hidden by another Feature at any time.
  const feedShown = () => {
    const shown = ctx.markerFrame.isShown();
    if (shown !== state.shown) feed({ type: 'frameShown', shown });
  };

  const reports = new Map(); // phone id -> the latest report, for the Feature_Api

  const offMessages = ctx.room.on(({ body, from }) => {
    if (typeof from !== 'string' || !body || typeof body !== 'object') return;
    reports.set(from, { phoneId: from, tracking: body.tracking === true, medianPx: Number(body.medianPx) || 0, sinceMarkersMs: Number(body.sinceMarkersMs) || 0 });
    feedShown();
    feed({ type: 'report', phoneId: from, tracking: body.tracking, medianPx: body.medianPx, sinceMarkersMs: body.sinceMarkersMs });
  });
  const offLeave = ctx.onPhoneLeave((phoneId) => {
    reports.delete(phoneId);
    feed({ type: 'leave', phoneId });
  });
  const offDraw = ctx.onDrawOverScene(feedShown);
  const timer = setInterval(ctx.guard(() => {
    feedShown();
    feed({ type: 'tick' });
  }), REPORT_MS);

  // The screen's keyboard, unless the key is meant for a text field.
  const win = ctx.window ?? globalThis;
  const onKey = ctx.guard((event) => {
    const el = event.target;
    if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const up = GROW_KEYS.includes(event.key);
    if (!up && !SHRINK_KEYS.includes(event.key)) return;
    const result = stepMarkerScale(state, up, clock());
    state = result.state;
    if (result.changed) ctx.markerFrame.setScale(result.scale);
  });
  win.addEventListener?.('keydown', onKey);

  const api = Object.freeze({
    get scale() {
      return state.scale;
    },
    get size() {
      return ctx.markerFrame.getSize();
    },
    get reports() {
      return [...reports.values()].map((r) => ({ ...r }));
    },
  });
  return {
    api,
    stop() {
      clearInterval(timer);
      win.removeEventListener?.('keydown', onKey);
      for (const off of [offMessages, offLeave, offDraw]) off?.();
    },
  };
}

// ---- the phone -------------------------------------------------------------------

function startLens(ctx) {
  let tracking = false;
  let lastSeen = clock(); // when a frame last held Markers (the start counts as not seen)
  let lastMedian = 0;
  let frameTime = null; // the camera time of the latest frame
  let current = null; // the layout the screen shows
  let change = null; // the Marker_Size change in progress, or null

  const finish = () => {
    change = null;
    ctx.markerLayout.set(null); // back to the layout the library follows: the new one
  };

  const offFrame = ctx.onFrame((frame) => {
    frameTime = frame.time;
    if (frame.markers.length) {
      lastSeen = clock();
      lastMedian = medianMarkerSide(frame.markers);
    }
    if (!current && !change) current = ctx.markerLayout.get()[0] ?? null;
    if (change && change.step(frame.markers, frame.time).done) finish();
  });
  const offTracking = ctx.onTracking((on) => {
    tracking = on;
  });
  const offLayout = ctx.markerLayout.onFrame(({ layout }) => {
    const known = change ? change.layouts[1] : current;
    if (!known) {
      // The first announcement: nothing to pair yet, just follow it.
      current = ctx.markerLayout.get()[0] ?? null;
      return;
    }
    if (!layout || sameLayout(known, layout)) return;
    const next = layout;
    change = createLayoutChange(known, next, frameTime);
    current = next;
    ctx.markerLayout.set([known, next]);
  });

  const timer = setInterval(ctx.guard(() => {
    const since = Math.round(clock() - lastSeen);
    ctx.room.sendToHost({ tracking, medianPx: since < REPORT_MS * 1.5 ? Math.round(lastMedian * 10) / 10 : 0, sinceMarkersMs: since });
  }), REPORT_MS);

  const api = Object.freeze({
    get size() {
      return current?.[0].size ?? null;
    },
    get changing() {
      return change !== null;
    },
    get tracking() {
      return tracking;
    },
    get medianPx() {
      return clock() - lastSeen < REPORT_MS * 1.5 ? Math.round(lastMedian * 10) / 10 : 0;
    },
  });
  return {
    api,
    stop() {
      clearInterval(timer);
      for (const off of [offFrame, offTracking, offLayout]) off?.();
      change = null;
    },
  };
}
