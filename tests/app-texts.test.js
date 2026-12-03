// The large texts that the Test_Apps show for checks by hand. The apps export
// the functions that build the lines, so the wording and the numbers can be
// tested without a browser. Importing an app does nothing: no page element is
// made outside the real /screen and /lens pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../lib/index.js';
import { describeMic, levelBar } from './apps/mic-app.js';
import { describeScreen as markerScreen, describePhone as markerPhone } from './apps/marker-size-app.js';
import { describeScreen as pictureScreen, describePhone as picturePhone } from './apps/picture-tracking-app.js';

const { createFrameState, decideFrameShown, explainFrameShown, HIDE_AFTER_MS, SHOW_AFTER_MS, SILENT_MS } = await loadFeatureLogic('picture-tracking');

test('mic: the text says what to do, and the bar follows the level', () => {
  assert.equal(describeMic('off'), 'press "Microphone", then blow');
  assert.equal(describeMic('on'), 'microphone on: blow into the phone');
  assert.equal(describeMic('unavailable'), 'microphone unavailable');
  assert.equal(levelBar(0, 10), '..........');
  assert.equal(levelBar(0.5, 10), '#####.....');
  assert.equal(levelBar(2, 10), '##########', 'a level above 1 fills the bar');
  assert.equal(levelBar(-1, 10), '..........');
});

test('marker-size: the screen shows the scale and each phone report, the phone shows what it sees', () => {
  const none = markerScreen({ scale: 1, size: 108, reports: [] });
  assert.deepEqual(none, ['marker scale: x1.00', 'marker size: 108 scene px', 'no phone has reported yet']);
  const lines = markerScreen({
    scale: 1.2, size: 129.6,
    reports: [{ phoneId: 'p1', tracking: true, medianPx: 42.5, sinceMarkersMs: 10 }, { phoneId: 'p2', tracking: false, medianPx: 0, sinceMarkersMs: 4000 }],
  });
  assert.deepEqual(lines.slice(2), ['p1: tracking, sees 42.5 px', 'p2: LOST, sees no markers']);
  assert.deepEqual(markerPhone({ tracking: true, medianPx: 42.5, size: 108, changing: false }), ['TRACKING', 'markers seen: 42.5 px', 'size matched: 108 scene px']);
  assert.equal(markerPhone({ tracking: false, medianPx: 0, size: null, changing: true })[1], 'markers seen: none');
  assert.equal(markerPhone({ tracking: false, medianPx: 0, size: 100, changing: true })[2], 'size matched: 100 scene px (changing)');
});

test('picture-tracking: the phone says what it tracks by, the screen says why the Markers are shown', () => {
  assert.deepEqual(picturePhone({ source: 'picture', inliers: 31, timeMs: 7.25, state: 'on' }), ['tracking by: PICTURE', 'inliers: 31', 'picture time: 7.3 ms per frame']);
  assert.equal(picturePhone({ source: 'markers', inliers: null, timeMs: null, state: 'on' })[0], 'tracking by: MARKERS');
  assert.equal(picturePhone({ source: 'markers', inliers: null, timeMs: null, state: 'on' })[2], 'picture time: - ms per frame');
  assert.equal(picturePhone({ source: 'none', inliers: 0, timeMs: 1, state: 'unavailable' }).length, 4);
  assert.deepEqual(pictureScreen({ reason: 'shown: no phone connected', keypoints: 120 }), ['shown: no phone connected', 'scene fingerprint: 120 keypoints']);
});

test('picture-tracking: explainFrameShown names the reason and agrees with decideFrameShown', () => {
  let state = createFrameState();
  const feed = (event) => {
    const r = decideFrameShown(state, event);
    state = r.state;
    return r.shown;
  };
  assert.equal(explainFrameShown(state, 0), 'shown: no phone connected');
  feed({ type: 'join', phoneId: 'p1', now: 0 });
  feed({ type: 'report', phoneId: 'p1', ok: false, sinceOkMs: 9000, now: 100 });
  assert.equal(explainFrameShown(state, 100), 'shown: p1 is not tracking by picture');
  feed({ type: 'report', phoneId: 'p1', ok: true, sinceOkMs: 0, now: 1000 });
  assert.match(explainFrameShown(state, 2000), /^shown: every phone tracks by picture, 1\.0 s of 3\.0 s$/);
  let shown = true;
  for (let t = 1000; t <= 1000 + HIDE_AFTER_MS; t += 500) {
    feed({ type: 'report', phoneId: 'p1', ok: true, sinceOkMs: 0, now: t });
    shown = feed({ type: 'tick', now: t });
  }
  assert.equal(shown, false);
  assert.equal(explainFrameShown(state, 4000), 'hidden: every phone tracked by picture for 3.0 s');
  // A phone that lost the screen brings the Markers back, and the text names it.
  shown = feed({ type: 'report', phoneId: 'p1', ok: false, sinceOkMs: SHOW_AFTER_MS, now: 4500 });
  assert.equal(shown, true);
  assert.equal(explainFrameShown(state, 4500), 'shown: p1 is not tracking by picture');
  // A phone that sends nothing is named too.
  feed({ type: 'report', phoneId: 'p1', ok: true, sinceOkMs: 0, now: 5000 });
  feed({ type: 'tick', now: 5000 + SILENT_MS });
  assert.match(explainFrameShown(state, 5000 + SILENT_MS), /^shown: p1 sent nothing for 2\.5 s$/);
  // The text starts with the word that decideFrameShown's `shown` says.
  assert.equal(explainFrameShown(state, 6000).startsWith(state.shown ? 'shown:' : 'hidden:'), true);
});
