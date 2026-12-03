// Blow timing: start after 150 ms of breath, strength every block while it
// lasts, end after 150 ms below the threshold. Time comes from the blocks
// (each stands for `durationMs`), so no clock and no waiting are involved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { createRng } from '../rng.js';

const { detectBlow, createBlowState } = await loadFeatureLogic('mic');

const RATE = 48000;
const N = 2048;

// Breath: 60 sines of random phase between 150 and 1800 Hz at RMS 0.2.
function breath(seed) {
  const rng = createRng(seed);
  const waves = Array.from({ length: 60 }, () => ({ f: 150 + rng() * 1650, p: rng() * 2 * Math.PI }));
  const out = new Float32Array(N);
  let sum = 0;
  for (let i = 0; i < N; i++) {
    for (const w of waves) out[i] += Math.sin((2 * Math.PI * w.f * i) / RATE + w.p);
    sum += out[i] * out[i];
  }
  const gain = 0.2 / Math.sqrt(sum / N);
  return out.map((v) => v * gain);
}
const BREATH = breath(7);
const QUIET = new Float32Array(N);
const STEP_MS = 10;

/** Runs `blocks` of 10 ms each; returns [{ at, event, strength }] with `at` the time at the end of the block. */
function run(blocks) {
  let state = createBlowState();
  let at = 0;
  return blocks.map((block) => {
    const r = detectBlow(block, RATE, state, { durationMs: STEP_MS });
    state = r.state;
    at += STEP_MS;
    return { at, event: r.event, strength: r.strength };
  });
}

const repeat = (block, n) => Array.from({ length: n }, () => block);

test('a Blow starts once the breath has lasted 150 ms, not before', () => {
  const results = run(repeat(BREATH, 30));
  const start = results.find((r) => r.event === 'start');
  assert.equal(start.at, 150);
  assert.equal(results.filter((r) => r.event === 'start').length, 1);
  assert.ok(start.strength > 0 && start.strength <= 1);
});

test('a short puff of 140 ms is not a Blow, and a gap restarts the count', () => {
  const puff = run([...repeat(BREATH, 14), ...repeat(QUIET, 5), ...repeat(BREATH, 14), ...repeat(QUIET, 20)]);
  assert.equal(puff.filter((r) => r.event).length, 0);
});

test('the strength is reported for every block while the Blow lasts, at least 10 times a second', () => {
  const results = run(repeat(BREATH, 100)); // one second
  const start = results.findIndex((r) => r.event === 'start');
  const reports = results.slice(start).filter((r) => r.event === 'start' || r.event === 'strength');
  assert.equal(reports.length, results.length - start, 'every block after the start reports');
  assert.ok(reports.length >= 10);
  for (const r of reports) assert.ok(r.strength > 0 && r.strength <= 1);

  // Real microphone blocks of 2048 samples at 48 kHz last 42.7 ms: 23 reports a second.
  let state = createBlowState();
  let reported = 0;
  for (let i = 0; i < 24; i++) {
    const r = detectBlow(BREATH, RATE, state);
    state = r.state;
    if (r.event === 'start' || r.event === 'strength') reported++;
  }
  assert.ok(reported >= 10, `${reported} reports in 1.02 s`);
});

test('the Blow ends after 150 ms below the threshold, and a shorter gap does not end it', () => {
  const ended = run([...repeat(BREATH, 30), ...repeat(QUIET, 30)]);
  const end = ended.find((r) => r.event === 'end');
  assert.equal(end.at, 300 + 150, 'ends 150 ms into the quiet');
  assert.equal(end.strength, 0);
  assert.equal(ended.filter((r) => r.event === 'end').length, 1);

  const gap = run([...repeat(BREATH, 30), ...repeat(QUIET, 14), ...repeat(BREATH, 10), ...repeat(QUIET, 30)]);
  assert.equal(gap.filter((r) => r.event === 'start').length, 1, 'a 140 ms gap keeps the same Blow');
  assert.equal(gap.filter((r) => r.event === 'end').length, 1);
});
