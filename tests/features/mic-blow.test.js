// Blow detection (Feature_Logic_Module of `mic`), through loadFeatureLogic.
// The sound is synthetic: breath is many sine waves of random phase spread
// over 150 to 1800 Hz (broadband, mostly below 2 kHz); a tone is one sine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFeatureLogic } from '../../lib/index.js';
import { forAll, createRng, float, int, pick } from '../rng.js';

const logic = await loadFeatureLogic('mic');
const { detectBlow, createBlowState } = logic;

const RATES = [16000, 44100, 48000];

/** `n` samples of the sum of `parts` sines of random phase in [lowHz, highHz], scaled to RMS `rms`. */
function noise(rng, { n, rate, rms, lowHz = 150, highHz = 1800, parts = 60 }) {
  const out = new Float32Array(n);
  const waves = Array.from({ length: parts }, () => ({ f: float(rng, lowHz, highHz), p: float(rng, 0, 2 * Math.PI) }));
  let sum = 0;
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (const w of waves) v += Math.sin((2 * Math.PI * w.f * i) / rate + w.p);
    out[i] = v;
    sum += v * v;
  }
  const gain = rms / Math.sqrt(sum / n);
  for (let i = 0; i < n; i++) out[i] *= gain;
  return out;
}

function tone(rng, { n, rate, hz, amplitude }) {
  const out = new Float32Array(n);
  const phase = float(rng, 0, 2 * Math.PI);
  for (let i = 0; i < n; i++) out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / rate + phase);
  return out;
}

/** Feeds `blocks` one after the other; returns every result. */
function feed(blocks, rate) {
  let state = createBlowState();
  return blocks.map((block) => {
    const r = detectBlow(block, rate, state);
    state = r.state;
    return r;
  });
}

test('Feature: loupe-features, Property 25: Blow detection distinguishes breath from tone and silence', async () => {
  // Breath above the threshold starts a Blow within 150 ms plus one block, with a strength in 0..1.
  await forAll(2501, (rng) => ({ rng, rate: pick(rng, RATES), n: pick(rng, [1024, 2048]), rms: float(rng, 0.03, 0.6), seed: int(rng, 1, 1e6) }), 100, ({ rng, rate, n, rms }) => {
    const blockMs = (n / rate) * 1000;
    const count = Math.ceil(150 / blockMs) + 1;
    const results = feed(Array.from({ length: count }, () => noise(rng, { n, rate, rms })), rate);
    const start = results.find((r) => r.event === 'start');
    assert.ok(start, `breath at rms ${rms.toFixed(3)} (${n} samples at ${rate} Hz) starts a Blow`);
    assert.ok(start.strength >= 0 && start.strength <= 1, `strength ${start.strength} is in 0..1`);
    for (const r of results) assert.ok(r.strength >= 0 && r.strength <= 1);
  });

  // A pure tone, at any pitch and loudness, never starts a Blow.
  await forAll(2502, (rng) => ({ rng, rate: pick(rng, RATES), hz: pick(rng, [440, float(rng, 60, 7000)]), amplitude: float(rng, 0.05, 0.95) }), 100, ({ rng, rate, hz, amplitude }) => {
    const results = feed(Array.from({ length: 12 }, () => tone(rng, { n: 2048, rate, hz, amplitude })), rate);
    assert.equal(results.filter((r) => r.event).length, 0, `a ${hz.toFixed(0)} Hz tone at ${amplitude.toFixed(2)} gives no event`);
    assert.ok(results.every((r) => r.strength === 0));
  });

  // Silence and sound below the threshold never start a Blow.
  await forAll(2503, (rng) => ({ rng, rate: pick(rng, RATES), rms: pick(rng, [0, float(rng, 0.0005, 0.015)]) }), 100, ({ rng, rate, rms }) => {
    const block = () => (rms === 0 ? new Float32Array(2048) : noise(rng, { n: 2048, rate, rms }));
    const results = feed(Array.from({ length: 12 }, block), rate);
    assert.equal(results.filter((r) => r.event).length, 0);
  });

  // Broadband sound that lies above 2 kHz (hiss) is not breath.
  await forAll(2504, (rng) => ({ rng, rms: float(rng, 0.05, 0.5) }), 100, ({ rng, rms }) => {
    const results = feed(Array.from({ length: 12 }, () => noise(rng, { n: 2048, rate: 48000, rms, lowHz: 3500, highHz: 12000 })), 48000);
    assert.equal(results.filter((r) => r.event).length, 0);
  });

  // The Blow ends once the breath has stopped for 150 ms.
  await forAll(2505, (rng) => ({ rng, rate: pick(rng, RATES), rms: float(rng, 0.05, 0.5) }), 100, ({ rng, rate, rms }) => {
    const n = 2048;
    const blocks = [
      ...Array.from({ length: 8 }, () => noise(rng, { n, rate, rms })),
      ...Array.from({ length: 8 }, () => new Float32Array(n)),
    ];
    const events = feed(blocks, rate).map((r) => r.event).filter((e) => e && e !== 'strength');
    assert.deepEqual(events, ['start', 'end']);
  });
});

test('detectBlow is pure: the same block and state give the same result and the input state is not changed', () => {
  const rng = createRng(5);
  const block = noise(rng, { n: 2048, rate: 48000, rms: 0.2 });
  const state = createBlowState();
  const a = detectBlow(block, 48000, state);
  const b = detectBlow(block, 48000, state);
  assert.deepEqual(a, b);
  assert.deepEqual(state, createBlowState());
});
