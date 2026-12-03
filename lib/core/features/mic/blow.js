// Blow detection: a pure function of audio sample blocks and their sample
// rate, runnable in Node (Req 16.3 to 16.6, 16.9).
//
// A block counts as breath when
//   - its RMS level is above the Blow threshold,
//   - most of its energy lies below 2 kHz, and
//   - the energy is spread over many frequencies (broadband). A pure tone
//     puts nearly all its energy into a few neighbouring frequency bins,
//     breath noise does not, so a 440 Hz tone is never a Blow.
// Breath that lasts 150 ms starts a Blow; 150 ms without breath ends it.
//
// The spectrum comes from a Hann-windowed FFT of the largest power-of-two
// prefix of the block (at most 4096 samples). Blocks should hold at least
// 1024 samples at 44.1 kHz or 48 kHz so the low band has enough bins.

/** RMS level (samples in -1..1) above which a block can be breath. */
export const BLOW_THRESHOLD = 0.02;
/** RMS level that counts as a strength of 1. */
export const BLOW_FULL_LEVEL = 0.2;
/** Time breath must last to start a Blow, and stay absent to end it, in ms. */
export const BLOW_HOLD_MS = 150;
/** Most of the energy of breath lies below this frequency, in Hz. */
export const BLOW_LOW_HZ = 2000;
/** The share of the energy that must lie below BLOW_LOW_HZ. */
export const BLOW_LOW_SHARE = 0.6;
/** A block is a tone when this share of the energy sits in five neighbouring bins. */
export const BLOW_TONE_SHARE = 0.6;

const MAX_FFT = 4096;
const MIN_FFT = 64;

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** Level of a block, 0..1: its RMS against BLOW_FULL_LEVEL (the Level_Meter value). */
export function blockLevel(block) {
  const n = block?.length ?? 0;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += block[i] * block[i];
  return clamp01(Math.sqrt(sum / n) / BLOW_FULL_LEVEL);
}

// In-place iterative radix-2 FFT of re/im (length a power of two).
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const next = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = next;
      }
    }
  }
}

/**
 * analyzeBlock(block, sampleRate) -> { rms, lowShare, toneShare }
 *   rms        RMS level of the block
 *   lowShare   share of the spectral energy below BLOW_LOW_HZ (0..1)
 *   toneShare  largest share of the energy in five neighbouring bins (0..1)
 * A block that is too short or silent gives zeros.
 */
export function analyzeBlock(block, sampleRate) {
  const none = { rms: 0, lowShare: 0, toneShare: 1 };
  const length = block?.length ?? 0;
  if (length < MIN_FFT || !(sampleRate > 0)) return none;
  let n = MIN_FFT;
  while (n * 2 <= length && n * 2 <= MAX_FFT) n *= 2;

  let mean = 0;
  for (let i = 0; i < n; i++) mean += block[i];
  mean /= n;
  let sum = 0;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = block[i] - mean;
    sum += v * v;
    re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  const rms = Math.sqrt(sum / n);
  if (!(rms > 0)) return { rms: 0, lowShare: 0, toneShare: 1 };

  fft(re, im);
  const half = n / 2;
  const power = new Float64Array(half);
  let total = 0;
  let low = 0;
  const binHz = sampleRate / n;
  for (let k = 1; k < half; k++) {
    const p = re[k] * re[k] + im[k] * im[k];
    power[k] = p;
    total += p;
    if (k * binHz < BLOW_LOW_HZ) low += p;
  }
  if (!(total > 0)) return { rms, lowShare: 0, toneShare: 1 };

  let span = 0;
  for (let k = 1; k < 6 && k < half; k++) span += power[k];
  let best = span;
  for (let k = 6; k < half; k++) {
    span += power[k] - power[k - 5];
    if (span > best) best = span;
  }
  return { rms, lowShare: low / total, toneShare: best / total };
}

/** The state before any block: no Blow, nothing counted. */
export function createBlowState() {
  return { blowing: false, aboveMs: 0, belowMs: 0 };
}

/**
 * detectBlow(block, sampleRate, state, options) -> { event, strength, state }
 *   block        Float32Array of samples in -1..1
 *   sampleRate   Hz
 *   state        the `state` of the previous result (createBlowState() first)
 *   options      { durationMs, threshold }; durationMs is how much time the
 *                block stands for (default: its length at the sample rate)
 * Returns
 *   event     'start' when a Blow starts, 'end' when it ends, 'strength' for
 *             every block while it lasts, otherwise null
 *   strength  0..1, the breath strength of this block (0 when there is none
 *             and at 'end')
 *   state     the state to pass with the next block (a new object)
 * Pure: the same inputs always give the same result.
 */
export function detectBlow(block, sampleRate, state = createBlowState(), options = {}) {
  const threshold = options.threshold ?? BLOW_THRESHOLD;
  const durationMs = options.durationMs ?? (block?.length && sampleRate > 0 ? (block.length / sampleRate) * 1000 : 0);
  const { rms, lowShare, toneShare } = analyzeBlock(block, sampleRate);
  const breath = rms > threshold && lowShare >= BLOW_LOW_SHARE && toneShare < BLOW_TONE_SHARE;
  const strength = breath ? clamp01(rms / BLOW_FULL_LEVEL) : 0;

  if (!state.blowing) {
    const aboveMs = breath ? state.aboveMs + durationMs : 0;
    if (breath && aboveMs >= BLOW_HOLD_MS) {
      return { event: 'start', strength, state: { blowing: true, aboveMs: 0, belowMs: 0 } };
    }
    return { event: null, strength, state: { blowing: false, aboveMs, belowMs: 0 } };
  }
  const belowMs = breath ? 0 : state.belowMs + durationMs;
  if (belowMs >= BLOW_HOLD_MS) {
    return { event: 'end', strength: 0, state: createBlowState() };
  }
  return { event: 'strength', strength, state: { blowing: true, aboveMs: 0, belowMs } };
}
