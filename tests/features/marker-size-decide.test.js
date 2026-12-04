// Feature: loupe-features, Property 18: Marker_Scale controller grows, shrinks and waits correctly
// **Validates: Requirements 14.2, 14.4, 14.5, 14.9, 14.10**
//
// The controller is pure logic reached through loadFeatureLogic('marker-size'),
// the way an author tests a Feature's logic. Each generated stream of report,
// leave, visibility and tick events is run through the controller and through
// a plain reference model of the rules; the scale must match after every event.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic, markerSize, buildMarkerFrame, DEFAULT_SCENE } from '../../lib/index.js';
import { forAll, int, float, bool, pick } from '../rng.js';

const logic = await loadFeatureLogic('marker-size');
const { createMarkerScaleState, decideMarkerScale, markerSizeForScale } = logic;

/** The rules of design §14 written out plainly, one phone record per id. */
function referenceModel() {
  let scale = 1;
  let lastChange = -Infinity;
  let shown = true;
  let shownAt = -Infinity;
  const phones = new Map();
  return (e) => {
    if (e.type === 'report') {
      const old = phones.get(e.phoneId);
      const big = e.tracking && e.medianPx > 30;
      phones.set(e.phoneId, { at: e.now, tracking: e.tracking, px: e.medianPx, since: e.sinceMarkersMs, bigFrom: big ? (old?.bigFrom ?? e.now) : null });
    } else if (e.type === 'leave') {
      phones.delete(e.phoneId);
    } else if (e.type === 'frameShown' && e.shown !== shown) {
      shown = e.shown;
      if (shown) shownAt = e.now;
      for (const p of phones.values()) p.bigFrom = null;
    }
    if (!shown || e.now - lastChange < 1500) return scale;
    const live = [...phones.values()].filter((p) => e.now - p.at <= 5000);
    const from = Math.max(shownAt, lastChange);
    const wantsGrow = live.some((p) => (p.since >= 2500 && p.at - from >= 2500) || (p.tracking && p.px > 0 && p.px < 18 && p.at > lastChange));
    // Every connected phone tracks, on its latest report since the last change.
    const wantsShrink = live.length > 0 && live.every((p) => p.tracking && p.bigFrom !== null && p.at > lastChange);
    let next = scale;
    if (wantsGrow) next = Math.min(2.6, scale * 1.2);
    else if (wantsShrink) next = Math.max(1, scale / 1.12);
    if (next !== scale) {
      scale = next;
      lastChange = e.now;
      for (const p of phones.values()) p.bigFrom = null;
    }
    return scale;
  };
}

/** A stream of events with times that never go back. Phone reports lean towards the interesting cases. */
function eventStream(rng) {
  const ids = ['a', 'b', 'c'].slice(0, int(rng, 1, 3));
  const mood = pick(rng, ['blind', 'small', 'large', 'mixed']);
  let now = int(rng, 0, 5000);
  return Array.from({ length: int(rng, 20, 120) }, () => {
    now += pick(rng, [0, 100, 500, 1000, 1000, 1000, 2500, 3000]);
    const roll = rng();
    if (roll < 0.62) {
      const tracking = mood === 'blind' ? bool(rng, 0.2) : bool(rng, 0.9);
      const medianPx = mood === 'small' ? float(rng, 5, 30) : mood === 'large' ? float(rng, 80, 140) : float(rng, 5, 140);
      const sinceMarkersMs = mood === 'blind' && bool(rng, 0.8) ? int(rng, 2000, 9000) : int(rng, 0, 1500);
      return { type: 'report', phoneId: pick(rng, ids), tracking, medianPx, sinceMarkersMs, now };
    }
    if (roll < 0.72) return { type: 'leave', phoneId: pick(rng, ids), now };
    if (roll < 0.82) return { type: 'frameShown', shown: bool(rng, 0.6), now };
    return { type: 'tick', now };
  });
}

test('property: the scale follows the reference rules and stays within 1 to 2.6, with at most one change every 1.5 s', async () => {
  await forAll(18, eventStream, 300, (events) => {
    let state = createMarkerScaleState();
    assert.equal(state.scale, 1, 'the scale starts at 1');
    const model = referenceModel();
    let shown = true;
    let last = { scale: 1, now: -Infinity };
    for (const e of events) {
      if (e.type === 'frameShown') shown = e.shown;
      const result = decideMarkerScale(state, e);
      state = result.state;
      assert.equal(result.scale, state.scale);
      assert.equal(result.scale, model(e), `the scale after ${e.type} at ${e.now}`);
      assert.ok(result.scale >= 1 && result.scale <= 2.6 + 1e-12, `scale ${result.scale} is within 1 to 2.6`);
      assert.equal(result.changed, result.scale !== last.scale, 'changed tells whether the scale moved');
      if (result.changed) {
        const ratio = result.scale / last.scale;
        const grew = Math.abs(ratio - 1.2) < 1e-9 || result.scale === 2.6;
        const shrank = Math.abs(ratio - 1 / 1.12) < 1e-9 || result.scale === 1;
        assert.ok(grew || shrank, `a change is x1.2 (capped) or /1.12 (floored): ${last.scale} -> ${result.scale}`);
        assert.ok(e.now - last.now >= 1500, 'never two changes within 1.5 s');
        assert.ok(shown, 'the scale is held while the Marker_Frame is hidden');
        last = { scale: result.scale, now: e.now };
      }
    }
  });
});

test('property: Marker_Size is the frame marker side for the scale (round(shorter side x 6.8% x scale / 6) x 6, 36 px to 22%) and equals the default size at scale 1', async () => {
  await forAll(1801, (rng) => ({ w: int(rng, 400, 4000), h: int(rng, 400, 4000), scale: float(rng, 1, 2.6) }), 200, ({ w, h, scale }) => {
    const side = Math.min(Math.max(6, Math.floor((Math.min(w, h) * 0.22) / 6) * 6), Math.max(36, Math.round((Math.min(w, h) * 0.068 * scale) / 6) * 6));
    assert.equal(markerSizeForScale(scale, w, h), side);
    assert.equal(markerSizeForScale(1, w, h), markerSize(w, h));
  });
});

const report = (now, over = {}) => ({ type: 'report', phoneId: 'p', tracking: true, medianPx: 50, sinceMarkersMs: 0, now, ...over });

test('a phone without Markers for 2.5 s grows the scale by 1.2, and the next grow comes 2.5 s later', () => {
  let s = createMarkerScaleState();
  let r = decideMarkerScale(s, report(1000, { tracking: false, medianPx: 0, sinceMarkersMs: 2400 }));
  assert.equal(r.changed, false, '2.4 s is not enough');
  r = decideMarkerScale(r.state, report(2000, { tracking: false, medianPx: 0, sinceMarkersMs: 3400 }));
  assert.equal(r.scale, 1.2);
  assert.equal(r.changed, true);
  r = decideMarkerScale(r.state, report(3000, { tracking: false, medianPx: 0, sinceMarkersMs: 4400 }));
  assert.equal(r.changed, false, 'too soon after a change');
  r = decideMarkerScale(r.state, report(4400, { tracking: false, medianPx: 0, sinceMarkersMs: 5800 }));
  assert.equal(r.changed, false, '2.4 s after the last change is too soon');
  r = decideMarkerScale(r.state, report(4500, { tracking: false, medianPx: 0, sinceMarkersMs: 5900 }));
  assert.ok(Math.abs(r.scale - 1.44) < 1e-12);
  s = r.state;
  assert.equal(markerSizeForScale(r.scale, 1920, 1080), 108);
});

test('a median Marker side under 18 px grows; the scale stops at 2.6', () => {
  let r = { state: createMarkerScaleState() };
  const seen = [];
  for (let t = 0; t < 40; t++) {
    r = decideMarkerScale(r.state, report(t * 3000, { medianPx: 12 }));
    if (r.changed) seen.push(Number(r.scale.toFixed(3)));
  }
  assert.deepEqual(seen, [1.2, 1.44, 1.728, 2.074, 2.488, 2.6]);
});

test('Markers shrink by 1.12 when every phone tracks and reports them above 30 px, one step every 1.5 s, never below 1', () => {
  let r = { state: { ...createMarkerScaleState(), scale: 1.44 } };
  const feed = (now, over) => {
    r = decideMarkerScale(r.state, report(now, over));
    return r;
  };
  assert.equal(feed(0, { medianPx: 35 }).changed, true, 'a report above 30 px shrinks');
  assert.ok(Math.abs(r.scale - 1.44 / 1.12) < 1e-12);
  assert.equal(feed(1000, { medianPx: 35 }).changed, false, 'too soon after a change');
  assert.equal(feed(1500, { medianPx: 29 }).changed, false, 'measured on the new size: 29 px is not above 30');
  assert.equal(feed(2500, { medianPx: 32 }).changed, true, 'the next step');
  assert.ok(Math.abs(r.scale - 1.44 / 1.12 ** 2) < 1e-12);
  // A second phone that sees them small, or has lost tracking, stops the shrink.
  r = { state: { ...createMarkerScaleState(), scale: 2 } };
  for (let t = 0; t <= 6000; t += 1000) {
    r = decideMarkerScale(r.state, report(t, { phoneId: 'q', medianPx: 25 }));
    r = decideMarkerScale(r.state, report(t, { medianPx: 120 }));
  }
  assert.equal(r.scale, 2, 'one phone at 25 px keeps the size');
  r = { state: { ...createMarkerScaleState(), scale: 2 } };
  for (let t = 0; t <= 6000; t += 1000) {
    r = decideMarkerScale(r.state, report(t, { phoneId: 'q', tracking: false, medianPx: 0, sinceMarkersMs: 1000 }));
    r = decideMarkerScale(r.state, report(t, { medianPx: 120 }));
  }
  assert.equal(r.scale, 2, 'a phone that lost tracking keeps the size');
  // Floor at 1.
  r = { state: { ...createMarkerScaleState(), scale: 1.05 } };
  for (let t = 0; t <= 20000; t += 1000) r = decideMarkerScale(r.state, report(t, { medianPx: 120 }));
  assert.equal(r.scale, 1);
});

test('grow wins when both rules hold, and a phone that leaves stops counting', () => {
  // The last change was at 0: the large report at 1000 waits, and the blind one at 2500 meets it.
  let r = { state: { ...createMarkerScaleState(), scale: 1.44, lastChange: 0 } };
  r = decideMarkerScale(r.state, report(1000, { medianPx: 120 }));
  assert.equal(r.changed, false, 'too soon after the last change');
  r = decideMarkerScale(r.state, report(2500, { phoneId: 'q', tracking: false, medianPx: 0, sinceMarkersMs: 2500 }));
  assert.ok(Math.abs(r.scale - 1.728) < 1e-12, 'the blind phone wins over the large one');
  r = decideMarkerScale(r.state, { type: 'leave', phoneId: 'q', now: 2600 });
  assert.equal(r.changed, false);
});

test('a hidden Marker_Frame holds the scale, and counting starts again when it is shown', () => {
  let r = decideMarkerScale(createMarkerScaleState(), { type: 'frameShown', shown: false, now: 0 });
  r = decideMarkerScale(r.state, report(6000, { tracking: false, medianPx: 0, sinceMarkersMs: 6000 }));
  assert.equal(r.scale, 1, 'no change while hidden');
  r = decideMarkerScale(r.state, { type: 'frameShown', shown: true, now: 6500 });
  r = decideMarkerScale(r.state, report(7000, { tracking: false, medianPx: 0, sinceMarkersMs: 7000 }));
  assert.equal(r.changed, false, 'the time without Markers while hidden does not count');
  r = decideMarkerScale(r.state, report(8900, { tracking: false, medianPx: 0, sinceMarkersMs: 8900 }));
  assert.equal(r.changed, false, '2.4 s after the frame was shown again');
  r = decideMarkerScale(r.state, report(9000, { tracking: false, medianPx: 0, sinceMarkersMs: 9000 }));
  assert.equal(r.scale, 1.2, '2.5 s after the frame was shown again');
});

test('a report older than 5 s is ignored, and the controller does not change the state it is given', () => {
  const start = createMarkerScaleState();
  const frozen = JSON.stringify([start.scale, start.lastChange, [...start.phones]]);
  const r = decideMarkerScale(start, report(100, { tracking: false, sinceMarkersMs: 100 }));
  assert.equal(JSON.stringify([start.scale, start.lastChange, [...start.phones]]), frozen);
  const stale = decideMarkerScale(r.state, { type: 'tick', now: 20000 });
  assert.equal(stale.changed, false);
});

test('the layout re-export gives the 24-Marker frame at the default size and fewer at larger sizes, up to the largest scale, 2.6', () => {
  const { width: W, height: H } = DEFAULT_SCENE;
  const base = logic.markerLayout(W, H, 0, markerSize(W, H));
  assert.deepEqual(base, buildMarkerFrame(W, H, 0));
  assert.equal(base.length, 24);
  let last = 24;
  for (let s = 1; s <= 2.6; s *= 1.2) {
    const n = logic.markerLayout(W, H, 0, markerSizeForScale(s, W, H)).length;
    assert.ok(n <= last && n <= 24 && n >= 4);
    last = n;
  }
});
