// Feature: loupe-features, Property 30: Measurement_Summary statistics are correct and fit the budget
// **Validates: Requirements 20.7, 20.8, 20.11**
//
// Random timed samples of a Measurement_Run (any mix of steps, lost frames,
// missing numbers and extreme values) go through the pure summary of the
// `measure` Feature, reached with loadFeatureLogic. Each statistic is checked
// against a reference worked out here from the samples, and the serialised
// summary against the 4 KB budget. A few examples then show the guided steps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic, DEFAULT_SCENE, solveHomography } from '../../lib/index.js';
import { forAll, int, float, bool, pick } from '../rng.js';

const measure = await loadFeatureLogic('measure');
const { summarize, summaryBytes, parseSummary, createMeasureRun, frameSample, MEASURE_STEPS, STEP_IDS, SUMMARY_MAX_BYTES } = measure;

// ---- generators ---------------------------------------------------------------

/** A number that may be missing, odd or huge. */
function maybe(rng, make) {
  const r = rng();
  if (r < 0.08) return null;
  if (r < 0.1) return pick(rng, [NaN, Infinity, -Infinity, undefined]);
  if (r < 0.12) return float(rng, 1e8, 1e15);
  return make();
}

function samplesOf(rng) {
  const n = int(rng, 0, 400);
  const out = [];
  let t = float(rng, 0, 1e6);
  for (let i = 0; i < n; i++) {
    t += float(rng, 5, 80);
    const tracked = bool(rng, 0.8);
    out.push({
      t,
      step: pick(rng, STEP_IDS),
      tracked,
      detectMs: maybe(rng, () => float(rng, 0, 60)),
      fps: maybe(rng, () => float(rng, 0, 120)),
      markerPx: maybe(rng, () => float(rng, 0, 300)),
      angleDeg: tracked ? maybe(rng, () => float(rng, 0, 89)) : null,
      x: tracked ? maybe(rng, () => float(rng, -100, 1100)) : null,
      y: tracked ? maybe(rng, () => float(rng, -100, 700)) : null,
    });
  }
  const info = {
    cameraW: int(rng, 320, 4096), cameraH: int(rng, 240, 3072), viewW: int(rng, 300, 1500), viewH: int(rng, 300, 3000),
    skipped: STEP_IDS.filter(() => bool(rng, 0.3)),
  };
  return { samples: out, info };
}

// ---- reference computations ------------------------------------------------------

const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const sorted = (values) => values.slice().sort((a, b) => a - b);
function refMedian(values) {
  if (!values.length) return null;
  const s = sorted(values);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
function refP95(values) {
  if (!values.length) return null;
  const s = sorted(values);
  // Nearest rank: the smallest value with at least 95% of the values at or below it.
  for (let i = 0; i < s.length; i++) if ((i + 1) / s.length >= 0.95) return s[i];
  return s.at(-1);
}
function refJitter(samples) {
  const still = samples.filter((s) => s.step === 'still' && s.tracked && finite(s.x) && finite(s.y));
  if (still.length < 2) return null;
  const mx = still.reduce((a, s) => a + s.x, 0) / still.length;
  const my = still.reduce((a, s) => a + s.y, 0) / still.length;
  return Math.sqrt(still.reduce((a, s) => a + (s.x - mx) ** 2 + (s.y - my) ** 2, 0) / still.length);
}
function refShare(samples) {
  const moving = samples.filter((s) => s.step === 'move');
  return moving.length ? moving.filter((s) => s.tracked).length / moving.length : null;
}

/** The summary rounds to `digits` decimals: equal to the reference within half a unit of the last digit. */
function close(actual, expected, digits, label) {
  if (expected === null) {
    assert.equal(actual, null, `${label} is null`);
    return;
  }
  assert.ok(finite(actual), `${label} is a number, got ${actual}`);
  const tolerance = 0.5 * 10 ** -digits + Math.abs(expected) * 1e-12;
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs reference ${expected}`);
}

// ---- the property ----------------------------------------------------------------

test('Property 30: the Measurement_Summary statistics equal their reference computations and the summary fits 4 KB', async () => {
  await forAll(0x30a11, samplesOf, 200, ({ samples, info }) => {
    const summary = summarize(samples, info);
    const det = samples.map((s) => s.detectMs).filter((v) => finite(v) && v >= 0);
    const fps = samples.map((s) => s.fps).filter((v) => finite(v) && v > 0);
    const tracked = samples.filter((s) => s.tracked);
    const sides = tracked.map((s) => s.markerPx).filter((v) => finite(v) && v > 0);
    const angles = tracked.map((s) => s.angleDeg).filter(finite);

    close(summary.detMedianMs, refMedian(det), 2, 'median detection time');
    close(summary.detP95Ms, refP95(det), 2, '95th-percentile detection time');
    close(summary.fps, refMedian(fps), 1, 'frames per second');
    close(summary.jitterRmsPx, refJitter(samples), 3, 'still-phone jitter');
    close(summary.movingTrackedShare, refShare(samples), 3, 'tracked share while moving');
    close(summary.maxMarkerPx, sides.length ? Math.max(...sides) : null, 1, 'largest Marker side');
    close(summary.minMarkerPx, sides.length ? Math.min(...sides) : null, 1, 'smallest Marker side');
    close(summary.steepestAngleDeg, angles.length ? Math.max(...angles) : null, 1, 'steepest angle');
    assert.deepEqual([summary.cameraW, summary.cameraH, summary.viewW, summary.viewH], [info.cameraW, info.cameraH, info.viewW, info.viewH]);
    assert.equal(summary.frames, samples.length);
    assert.deepEqual(summary.skipped, info.skipped);

    // Numbers (or null) and short labels only, within the budget, and accepted as is by the screen.
    for (const [key, value] of Object.entries(summary)) {
      if (key === 'skipped') assert.ok(value.every((id) => STEP_IDS.includes(id)));
      else assert.ok(value === null || finite(value), `${key} is a number or null`);
    }
    assert.ok(summaryBytes(summary) <= SUMMARY_MAX_BYTES, `${summaryBytes(summary)} bytes`);
    assert.deepEqual(parseSummary(JSON.parse(JSON.stringify(summary))), summary);
  });
});

// ---- examples ------------------------------------------------------------------

test('measure: the screen refuses a body that is not a Measurement_Summary', () => {
  const good = summarize([], {});
  assert.deepEqual(parseSummary(good), good);
  assert.equal(parseSummary(null), null);
  assert.equal(parseSummary({ ...good, frame: [1, 2, 3] }), null, 'an unknown key');
  assert.equal(parseSummary({ ...good, fps: '30' }), null, 'a string where a number goes');
  assert.equal(parseSummary({ ...good, skipped: ['still', 'nap'] }), null, 'an unknown step label');
  assert.equal(parseSummary({ ...good, v: 2 }), null, 'an unknown version');
});

test('measure: the guided run has five steps, timed steps end on camera time and lost-tracking steps on the first loss', () => {
  assert.deepEqual(MEASURE_STEPS.map((s) => s.id), ['still', 'move', 'closer', 'back', 'turn']);
  for (const s of MEASURE_STEPS) assert.ok(s.text.length > 0 && s.text.length <= 60);
  const run = createMeasureRun();
  const at = (t, tracked = true) => ({ t, tracked });

  // Hold still: 5 s from the first sample.
  assert.equal(run.feed(at(1000)), false);
  assert.equal(run.progress(3500), 0.5);
  assert.equal(run.feed(at(5999)), false);
  assert.equal(run.feed(at(6000)), true);
  assert.equal(run.step.id, 'move');
  // Move: skipped half way.
  run.feed(at(6100));
  assert.equal(run.skip(), true);
  // Come closer: a loss before any tracked frame does not count; the first loss after one ends it.
  assert.equal(run.step.id, 'closer');
  assert.equal(run.feed(at(7000, false)), false);
  assert.equal(run.feed(at(7100)), false);
  assert.equal(run.feed(at(7200, false)), true);
  // Step back: ends after 20 s at the latest, even while tracking.
  assert.equal(run.step.id, 'back');
  run.feed(at(8000));
  assert.equal(run.feed(at(8000 + MEASURE_STEPS[3].ms)), true);
  // Turn: skipped, and the run is done.
  run.skip();
  assert.equal(run.done, true);
  assert.equal(run.step, null);
  assert.equal(run.feed(at(99999)), false, 'nothing is recorded once done');
  assert.deepEqual(run.skipped(), ['move', 'turn']);
  assert.deepEqual(run.samples().map((s) => s.step), ['still', 'still', 'still', 'move', 'closer', 'closer', 'closer', 'back', 'back']);
});

test('measure: a frame sample takes the scene centre and the view angle from the Homography', () => {
  const { width: W, height: H } = DEFAULT_SCENE;
  const corners = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
  const solve = (quad) => solveHomography(corners.map((from, i) => ({ from, to: quad[i] }))).H;
  const straight = solve([{ x: 180, y: 101 }, { x: 780, y: 101 }, { x: 780, y: 439 }, { x: 180, y: 439 }]);
  const turned = solve([{ x: 150, y: 40 }, { x: 800, y: 130 }, { x: 800, y: 410 }, { x: 150, y: 500 }]);
  const frame = (Hm) => ({ time: 10, width: 960, height: 540, markers: [], H: Hm });
  const a = frameSample(frame(straight), { scene: DEFAULT_SCENE, detectMs: 4, fps: 30 });
  assert.ok(Math.abs(a.x - 480) < 1e-6 && Math.abs(a.y - 270) < 1e-6, 'the scene centre');
  assert.ok(a.angleDeg < 1, `straight on: ${a.angleDeg}`);
  assert.deepEqual([a.tracked, a.detectMs, a.fps, a.markerPx], [true, 4, 30, null]);
  const b = frameSample(frame(turned), { scene: DEFAULT_SCENE });
  assert.ok(b.angleDeg > 20, `turned: ${b.angleDeg}`);
  const lost = frameSample(frame(null), { scene: DEFAULT_SCENE });
  assert.deepEqual([lost.tracked, lost.x, lost.angleDeg], [false, null, null]);
});
