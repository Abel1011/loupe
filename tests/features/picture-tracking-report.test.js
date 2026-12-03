// When the screen hides and shows the Marker_Frame under picture-tracking
// (Property 24), through decideFrameShown of loadFeatureLogic('picture-tracking').
//
// The property follows a generated stream of joins, leaves, reports and
// one-second ticks, keeps its own record of each Phone, and checks after
// every event:
//   - with no Phone connected, the Marker_Frame is shown;
//   - a report with sinceOkMs ≥ 2500 shows it at once;
//   - a tick while a connected Phone has been silent for 2.5 s shows it;
//   - it is hidden only while no connected Phone's latest report says 2.5 s
//     without success, and it becomes hidden only when every connected Phone
//     has sent ok reports for at least 3 s;
//   - once every connected Phone has 3 s of ok reports and none is silent,
//     it is hidden;
//   - otherwise it keeps its state, and the given state is never changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, int, pick } from '../rng.js';

const { decideFrameShown, createFrameState, HIDE_AFTER_MS, SHOW_AFTER_MS, SILENT_MS } = await loadFeatureLogic('picture-tracking');

const PHONES = ['p1', 'p2', 'p3'];

/** A stream of events, 50 to 120 long, with time moving forward by 50 ms to 1.5 s. */
function genStream(rng) {
  const events = [];
  let now = 0;
  const n = int(rng, 50, 120);
  for (let i = 0; i < n; i++) {
    now += int(rng, 50, 1500);
    const roll = rng();
    const phoneId = pick(rng, PHONES);
    if (roll < 0.08) events.push({ type: 'join', phoneId, now });
    else if (roll < 0.13) events.push({ type: 'leave', phoneId, now });
    else if (roll < 0.35) events.push({ type: 'tick', now });
    else {
      const ok = rng() < 0.75;
      const sinceOkMs = ok ? int(rng, 0, 999) : rng() < 0.5 ? int(rng, 1000, SHOW_AFTER_MS - 1) : int(rng, SHOW_AFTER_MS, 6000);
      events.push({ type: 'report', phoneId, ok, sinceOkMs, now });
    }
  }
  return events;
}

test('Property 24: the Marker_Frame is hidden only while every Phone tracks by picture', async () => {
  await forAll(2401, genStream, 200, (events) => {
    let state = createFrameState();
    let shown = true;
    const phones = new Map(); // phoneId -> { seen, streak (first ok report of the run, or null), failing }
    for (const event of events) {
      const { now } = event;
      let force = false;
      if (event.type === 'join') phones.set(event.phoneId, { seen: now, streak: phones.get(event.phoneId)?.streak ?? null, failing: false });
      if (event.type === 'leave') phones.delete(event.phoneId);
      if (event.type === 'report') {
        const ok = event.ok && event.sinceOkMs < SHOW_AFTER_MS;
        const before = phones.get(event.phoneId);
        phones.set(event.phoneId, { seen: now, streak: ok ? (before?.streak ?? now) : null, failing: event.sinceOkMs >= SHOW_AFTER_MS });
        force = event.sinceOkMs >= SHOW_AFTER_MS;
      }
      if (event.type === 'tick') {
        for (const p of phones.values()) {
          if (now - p.seen >= SILENT_MS) {
            p.streak = null;
            force = true;
          }
        }
      }

      const given = state;
      const result = decideFrameShown(state, event);
      assert.equal(given, state, 'the given state is kept');
      assert.equal(result.shown, result.state.shown);
      assert.equal(result.changed, result.shown !== shown);

      const list = [...phones.values()];
      const allTracked = list.length > 0 && list.every((p) => p.streak !== null && now - p.streak >= HIDE_AFTER_MS && now - p.seen < SILENT_MS);
      const label = `${event.type} at ${now}`;
      if (list.length === 0) assert.equal(result.shown, true, `${label}: no Phone, shown`);
      else if (force) assert.equal(result.shown, true, `${label}: a Phone without success for 2.5 s, shown`);
      else if (allTracked) assert.equal(result.shown, false, `${label}: every Phone tracks by picture, hidden`);
      else assert.equal(result.shown, shown, `${label}: unchanged`);
      if (!result.shown) {
        assert.ok(list.every((p) => !p.failing), `${label}: hidden while a Phone reports no success for 2.5 s`);
        if (shown) assert.ok(allTracked, `${label}: hidden before every Phone had 3 s of success`);
      }
      state = result.state;
      shown = result.shown;
    }
  });
});

test('one Phone: hidden after 3 s of ok reports, shown at the first report of 2.5 s without success, and shown when it leaves', () => {
  let state = createFrameState();
  const step = (event) => {
    const r = decideFrameShown(state, event);
    state = r.state;
    return r.shown;
  };
  assert.equal(step({ type: 'join', phoneId: 'a', now: 0 }), true);
  assert.equal(step({ type: 'report', phoneId: 'a', ok: true, sinceOkMs: 100, now: 1000 }), true);
  assert.equal(step({ type: 'report', phoneId: 'a', ok: true, sinceOkMs: 100, now: 2000 }), true);
  assert.equal(step({ type: 'report', phoneId: 'a', ok: true, sinceOkMs: 100, now: 3000 }), true);
  assert.equal(step({ type: 'report', phoneId: 'a', ok: true, sinceOkMs: 100, now: 4000 }), false, '3 s of success');
  assert.equal(step({ type: 'report', phoneId: 'a', ok: false, sinceOkMs: 1400, now: 5000 }), false, 'a short miss keeps it hidden');
  assert.equal(step({ type: 'report', phoneId: 'a', ok: false, sinceOkMs: 2400, now: 6000 }), false);
  assert.equal(step({ type: 'report', phoneId: 'a', ok: false, sinceOkMs: 2500, now: 6100 }), true, '2.5 s without success');
  // Back to success, then silence: a tick 2.5 s after the last report shows it.
  for (let t = 7000; t <= 10000; t += 1000) step({ type: 'report', phoneId: 'a', ok: true, sinceOkMs: 50, now: t });
  assert.equal(state.shown, false);
  assert.equal(step({ type: 'tick', now: 12400 }), false);
  assert.equal(step({ type: 'tick', now: 12500 }), true, 'silent for 2.5 s');
  for (let t = 13000; t <= 16000; t += 1000) step({ type: 'report', phoneId: 'a', ok: true, sinceOkMs: 50, now: t });
  assert.equal(state.shown, false);
  assert.equal(step({ type: 'leave', phoneId: 'a', now: 16500 }), true, 'no Phone left');
});
