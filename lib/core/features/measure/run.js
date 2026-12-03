// The steps of a guided Measurement_Run (Req 20.6) and the sample of one
// analysed frame. Pure: runs in Node with no browser globals.

import { mapPoint } from '../../geometry/homography.js';
import { poseFromHomography, defaultFocalLength, viewAngleDeg } from '../layer3d/pose.js';

/** How long a step that waits for tracking to be lost may last, ms. */
export const UNTIL_LOST_LIMIT_MS = 20000;

/**
 * The five steps, in order. A `timed` step lasts `ms` of camera time; an
 * `untilLost` step ends on the first untracked frame after a tracked one, or
 * after `ms`. Every step can be skipped.
 */
export const MEASURE_STEPS = Object.freeze([
  { id: 'still', kind: 'timed', ms: 5000, text: 'Hold the phone still' },
  { id: 'move', kind: 'timed', ms: 5000, text: 'Move the phone slowly sideways' },
  { id: 'closer', kind: 'untilLost', ms: UNTIL_LOST_LIMIT_MS, text: 'Come closer until tracking is lost' },
  { id: 'back', kind: 'untilLost', ms: UNTIL_LOST_LIMIT_MS, text: 'Step back until tracking is lost' },
  { id: 'turn', kind: 'untilLost', ms: UNTIL_LOST_LIMIT_MS, text: 'Turn sideways to the steepest angle that still tracks' },
].map((s) => Object.freeze(s)));

/**
 * createMeasureRun() -> {
 *   index, step, done,     the current step (null once done)
 *   progress(t) -> 0..1,   share of the current step at camera time t
 *   feed(sample) -> boolean  records a sample (see summary.js) in the current
 *                            step; true when it ended the step
 *   skip() -> boolean      ends the current step and marks it skipped
 *   samples(), skipped()
 * }
 * A step's clock starts at its first sample.
 */
export function createMeasureRun() {
  let index = 0;
  let start = null;
  let seenTracked = false;
  const samples = [];
  const skipped = [];
  const next = () => {
    index++;
    start = null;
    seenTracked = false;
  };
  return {
    get index() {
      return index;
    },
    get step() {
      return MEASURE_STEPS[index] ?? null;
    },
    get done() {
      return index >= MEASURE_STEPS.length;
    },
    progress(t) {
      const step = MEASURE_STEPS[index];
      if (!step) return 1;
      if (start === null || !Number.isFinite(t)) return 0;
      return Math.min(1, Math.max(0, (t - start) / step.ms));
    },
    feed(sample) {
      const step = MEASURE_STEPS[index];
      if (!step || !sample || !Number.isFinite(sample.t)) return false;
      samples.push({ ...sample, step: step.id });
      if (start === null) start = sample.t;
      const elapsed = sample.t - start;
      if (step.kind === 'untilLost') {
        if (sample.tracked) seenTracked = true;
        else if (seenTracked) {
          next();
          return true;
        }
      }
      if (elapsed >= step.ms) {
        next();
        return true;
      }
      return false;
    },
    skip() {
      const step = MEASURE_STEPS[index];
      if (!step) return false;
      skipped.push(step.id);
      next();
      return true;
    },
    samples: () => samples.slice(),
    skipped: () => skipped.slice(),
  };
}

/** Median side in pixels of detected Markers ([{ corners }]); null for none. */
function medianSide(markers) {
  const sides = [];
  for (const m of markers) {
    if (!Array.isArray(m?.corners) || m.corners.length !== 4) continue;
    let side = 0;
    for (let i = 0; i < 4; i++) {
      const a = m.corners[i];
      const b = m.corners[(i + 1) % 4];
      side += Math.hypot(b.x - a.x, b.y - a.y) / 4;
    }
    sides.push(side);
  }
  if (!sides.length) return null;
  sides.sort((a, b) => a - b);
  const n = sides.length;
  return n % 2 ? sides[n >> 1] : (sides[n / 2 - 1] + sides[n / 2]) / 2;
}

/**
 * frameSample(frame, { scene, detectMs, fps }) -> a sample without its step.
 *   frame: { time, width, height, markers, H } as given to the lens onFrame hook
 *          (H: scene -> Detection_Picture, or null)
 * The view angle comes from the Phone_Pose of the Homography with the default
 * 68-degree field of view.
 */
export function frameSample(frame, { scene, detectMs = null, fps = null } = {}) {
  const H = Array.isArray(frame?.H) && frame.H.length === 9 && frame.H.every(Number.isFinite) ? frame.H : null;
  let x = null;
  let y = null;
  let angleDeg = null;
  if (H && scene?.width > 0 && scene?.height > 0) {
    const c = mapPoint(H, { x: scene.width / 2, y: scene.height / 2 });
    if (Number.isFinite(c.x) && Number.isFinite(c.y)) {
      x = c.x;
      y = c.y;
    }
    if (frame.width > 0 && frame.height > 0) {
      const picture = { width: frame.width, height: frame.height };
      const pose = poseFromHomography(H, defaultFocalLength(frame.width, frame.height), picture, scene);
      const angle = pose ? viewAngleDeg(pose, scene) : NaN;
      if (Number.isFinite(angle)) angleDeg = angle;
    }
  }
  return {
    t: frame?.time,
    tracked: H !== null,
    detectMs: Number.isFinite(detectMs) ? detectMs : null,
    fps: Number.isFinite(fps) ? fps : null,
    markerPx: Array.isArray(frame?.markers) && frame.markers.length ? medianSide(frame.markers) : null,
    angleDeg,
    x,
    y,
  };
}
