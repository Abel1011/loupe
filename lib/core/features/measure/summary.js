// The Measurement_Summary of a guided Measurement_Run, computed from timed
// samples (Req 20.7, 20.8, 20.11). Pure: runs in Node with no browser globals.
//
// A sample is what the Lens_Page saw in one analysed frame:
//   { t, step, tracked, detectMs, fps, markerPx, angleDeg, x, y }
//   t         camera time of the frame, ms
//   step      the step it was taken in: still | move | closer | back | turn
//   tracked   whether a Homography was in use for the frame
//   detectMs  detection time, ms (null when unknown)
//   fps       drawn frames per second at that moment (null when unknown)
//   markerPx  median Marker side in Detection_Picture px (null without Markers)
//   angleDeg  view angle of the screen in degrees (null without a Homography)
//   x, y      where the scene centre lands in the Detection_Picture (null without a Homography)
//
// The summary holds numbers (or null for what was not measured) and short
// step labels only. Its JSON is at most SUMMARY_MAX_BYTES bytes.

/** The largest serialised Measurement_Summary, in bytes (Req 20.8). */
export const SUMMARY_MAX_BYTES = 4096;

/** The step labels of a Measurement_Run, in order. */
export const STEP_IDS = Object.freeze(['still', 'move', 'closer', 'back', 'turn']);

/** Every key of a Measurement_Summary sent by a phone. */
export const SUMMARY_KEYS = Object.freeze([
  'v', 'frames', 'detMedianMs', 'detP95Ms', 'fps', 'jitterRmsPx', 'movingTrackedShare',
  'maxMarkerPx', 'minMarkerPx', 'steepestAngleDeg', 'cameraW', 'cameraH', 'viewW', 'viewH', 'skipped',
]);

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const round = (v, digits) => (v === null ? null : Math.round(v * 10 ** digits) / 10 ** digits);
const size = (v) => (isNumber(v) && v >= 0 ? Math.round(v) : null);

/** Median of numbers (the mean of the two middle ones for an even count); null for none. */
export function median(values) {
  if (!values.length) return null;
  const s = Float64Array.from(values).sort();
  const n = s.length;
  return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/** Nearest-rank percentile p (0 < p <= 100) of numbers; null for none. */
export function percentile(values, p) {
  if (!values.length) return null;
  const s = Float64Array.from(values).sort();
  const rank = Math.ceil((p / 100) * s.length);
  return s[Math.min(s.length, Math.max(1, rank)) - 1];
}

/**
 * summarize(samples, info) -> Measurement_Summary
 *   info: { cameraW, cameraH, viewW, viewH, skipped: [step id] }
 * Detection times: median and 95th percentile over every sample with a time.
 * fps: median of the drawn frames per second. Jitter: RMS distance of the
 * tracked still-step scene centres from their mean (needs 2 samples). Moving
 * share: tracked samples / samples of the move step. Marker sides and the
 * steepest angle: over tracked samples of every step.
 */
export function summarize(samples, info = {}) {
  const list = Array.isArray(samples) ? samples.filter((s) => s && typeof s === 'object') : [];
  const det = list.map((s) => s.detectMs).filter((v) => isNumber(v) && v >= 0);
  const fps = list.map((s) => s.fps).filter((v) => isNumber(v) && v > 0);

  const still = list.filter((s) => s.step === 'still' && s.tracked === true && isNumber(s.x) && isNumber(s.y));
  let jitter = null;
  if (still.length >= 2) {
    let mx = 0;
    let my = 0;
    for (const s of still) {
      mx += s.x / still.length;
      my += s.y / still.length;
    }
    let sum = 0;
    for (const s of still) sum += (s.x - mx) ** 2 + (s.y - my) ** 2;
    jitter = Math.sqrt(sum / still.length);
  }

  const moving = list.filter((s) => s.step === 'move');
  const share = moving.length ? moving.filter((s) => s.tracked === true).length / moving.length : null;

  const tracked = list.filter((s) => s.tracked === true);
  const sides = tracked.map((s) => s.markerPx).filter((v) => isNumber(v) && v > 0);
  const angles = tracked.map((s) => s.angleDeg).filter(isNumber);
  const extreme = (values, pick) => (values.length ? values.reduce((a, b) => pick(a, b)) : null);

  const skipped = [];
  for (const id of Array.isArray(info.skipped) ? info.skipped : []) if (STEP_IDS.includes(id) && !skipped.includes(id)) skipped.push(id);

  return {
    v: 1,
    frames: list.length,
    detMedianMs: round(median(det), 2),
    detP95Ms: round(percentile(det, 95), 2),
    fps: round(median(fps), 1),
    jitterRmsPx: round(jitter, 3),
    movingTrackedShare: round(share, 3),
    maxMarkerPx: round(extreme(sides, Math.max), 1),
    minMarkerPx: round(extreme(sides, Math.min), 1),
    steepestAngleDeg: round(extreme(angles, Math.max), 1),
    cameraW: size(info.cameraW),
    cameraH: size(info.cameraH),
    viewW: size(info.viewW),
    viewH: size(info.viewH),
    skipped,
  };
}

/** Bytes of the summary's JSON, as sent over the Room (UTF-8). */
export function summaryBytes(summary) {
  return new TextEncoder().encode(JSON.stringify(summary)).length;
}

/**
 * parseSummary(body) -> a clean copy of a Measurement_Summary, or null when
 * the body is not one: only the known keys, each a finite number or null
 * (`skipped` a list of step labels), at most SUMMARY_MAX_BYTES bytes.
 */
export function parseSummary(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const keys = Object.keys(body);
  if (keys.some((k) => !SUMMARY_KEYS.includes(k))) return null;
  const out = {};
  for (const key of SUMMARY_KEYS) {
    const value = body[key];
    if (key === 'skipped') {
      if (value === undefined) out.skipped = [];
      else if (Array.isArray(value) && value.length <= STEP_IDS.length && value.every((id) => STEP_IDS.includes(id))) out.skipped = value.slice();
      else return null;
    } else if (value === undefined || value === null) {
      out[key] = null;
    } else if (isNumber(value)) {
      out[key] = value;
    } else {
      return null;
    }
  }
  if (out.v !== 1) return null;
  return summaryBytes(out) <= SUMMARY_MAX_BYTES ? out : null;
}
