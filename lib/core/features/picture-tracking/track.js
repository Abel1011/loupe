// Picture_Tracking (design §15): the Homography from the Scene_Fingerprint to
// a Detection_Picture without Markers. Pure: runs in Node.
//
// With the Homography of the previous frame (the tracking path), each
// fingerprint Keypoint is projected into the picture, the frame level that
// matches the Keypoints' scale is chosen, FAST runs only in small windows
// around the predictions and each prediction is matched to the best corner
// near it. RANSAC (the previous Homography first, then at most 32 samples),
// a least-squares fit and 2 Gauss–Newton steps give the new Homography.
//
// Without it (the First_Search), FAST runs on the whole 3-level frame
// pyramid, the corners are matched against every Keypoint by brute force,
// the matches whose turn and scale disagree with the majority are dropped,
// and adaptive RANSAC (at most 400 samples) finds the screen. The tracking
// path then runs once from that result for its precision.
//
// A tracker keeps every buffer between frames, so a frame allocates nothing
// but its small result once the picture size is known.

import {
  createLevel, resizeLevel, downsampleInto, boxBlur5, createCornerList, createFastWork, detectCorners, detectCornersInWindows, spreadCorners,
} from './fast.js';
import { orientationStep, describe, DESCRIPTOR_WORDS, ANGLE_STEPS } from './brief.js';
import {
  POPCOUNT16, MAX_HAMMING, RATIO, matchDescriptors, createMatchSet, addMatch, normalizeMatches, normalizeHomography, denormalize, ransac,
  fitInliers, gaussNewton, markInliers, medianInlierError, createSampler,
} from './match.js';
import { MIN_KEYPOINTS } from './fingerprint.js';

/** Scales of the frame pyramid levels. */
export const FRAME_LEVEL_SCALES = Object.freeze([1, 0.7, 0.5]);
/** Tracking path: search radius around each prediction, and the one retry, in Detection_Picture pixels. */
export const TRACK_RADIUS = 12;
export const RETRY_RADIUS = 32;
export const TRACK_CANDIDATES = 400;
export const TRACK_ITERATIONS = 32;
export const TRACK_THRESHOLD = 3;
/** First_Search: corners kept, RANSAC samples, inlier threshold (px) and confidence. */
export const SEARCH_CORNERS = 1000;
export const SEARCH_ITERATIONS = 400;
export const SEARCH_THRESHOLD = 4;
export const SEARCH_CONFIDENCE = 0.99;
/** Fewer inliers than this and Picture_Tracking gives no Homography. */
export const MIN_INLIERS = 20;

const PREDICT_MARGIN = 16; // predictions this close to the picture edge are skipped
// A Keypoint matches a frame level when its level pixel is this many frame-level pixels.
const BAND_LOW = 0.75;
const BAND_HIGH = 1.35;
const CANDIDATE_GRID = 8;
const CELL = 8; // spatial grid of frame corners, level pixels
const CORNER_CAPACITY = 40000;
const MATCH_CAPACITY = 2048;
const LOG_LEVEL = -Math.log(0.7);
const ROTATION_SLACK = 2; // orientation steps (of 12°) around the main turn
const SCALE_SLACK = 1; // pyramid levels around the main scale

const POP = POPCOUNT16;

/** A Picture_Tracking tracker; `track(gray, width, height, fingerprint, previousH)` per frame. */
export function createPictureTracker() {
  const levels = FRAME_LEVEL_SCALES.map(() => createLevel());
  const builtFor = new Int32Array(FRAME_LEVEL_SCALES.length).fill(-1);
  const smoothFrom = new Int32Array(FRAME_LEVEL_SCALES.length);
  const smoothTo = new Int32Array(FRAME_LEVEL_SCALES.length);
  let token = 0;

  const work = createFastWork(0);
  const corners = createCornerList(CORNER_CAPACITY);
  const gx = new Float64Array(CORNER_CAPACITY);
  const gy = new Float64Array(CORNER_CAPACITY);
  const cdesc = new Uint16Array(CORNER_CAPACITY * DESCRIPTOR_WORDS);
  const cstep = new Uint8Array(CORNER_CAPACITY);
  const cdone = new Uint32Array(CORNER_CAPACITY);
  let descToken = 0;
  const cellNext = new Int32Array(CORNER_CAPACITY);
  let cellHead = new Int32Array(0);

  let fpCap = 0;
  let predX = null;
  let predY = null;
  let rel = null;
  let mark = null;
  let cand = null;
  let centres = null;
  const gridCells = new Int32Array(CANDIDATE_GRID * CANDIDATE_GRID);

  const matches = createMatchSet(MATCH_CAPACITY);
  const scratch = new Float64Array(MATCH_CAPACITY);
  const sampler = createSampler();
  const Hn = new Float64Array(9);
  const Hprior = new Float64Array(9);
  const Hpix = new Float64Array(9);

  const order = new Int32Array(CORNER_CAPACITY);
  const taken = new Uint8Array(CORNER_CAPACITY);
  const cells = new Int32Array(12 * 20);
  const chosen = new Int32Array(SEARCH_CORNERS + FRAME_LEVEL_SCALES.length);
  const outTrain = new Int32Array(chosen.length);
  const outDist = new Int32Array(chosen.length);
  const rotHist = new Int32Array(ANGLE_STEPS);
  const scaleHist = new Int32Array(64);

  function ensureFp(n) {
    if (n <= fpCap) return;
    fpCap = n;
    predX = new Float64Array(n);
    predY = new Float64Array(n);
    rel = new Float64Array(n);
    mark = new Uint8Array(n);
    cand = new Int32Array(n);
    centres = new Float64Array(2 * n);
  }

  // Builds frame level f for this frame (once) and smooths rows [from, to) of it.
  function prepare(f, gray, w, h, from, to) {
    const L = levels[f];
    if (builtFor[f] !== token) {
      if (f === 0) {
        resizeLevel(L, w, h);
        L.gray = gray;
      } else {
        const s = FRAME_LEVEL_SCALES[f];
        downsampleInto(gray, w, h, L, Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)));
      }
      builtFor[f] = token;
      smoothFrom[f] = 0;
      smoothTo[f] = 0;
    }
    from = Math.max(0, from);
    to = Math.min(L.height, to);
    if (from < smoothFrom[f] || to > smoothTo[f] || smoothTo[f] === 0) {
      const a = smoothTo[f] === 0 ? from : Math.min(from, smoothFrom[f]);
      const b = smoothTo[f] === 0 ? to : Math.max(to, smoothTo[f]);
      boxBlur5(L.gray, L.width, L.height, L.smooth, L.tmp, a, b);
      smoothFrom[f] = a;
      smoothTo[f] = b;
    }
    return L;
  }

  function newDetection() {
    corners.count = 0;
    descToken = (descToken + 1) >>> 0;
    if (descToken === 0) {
      cdone.fill(0);
      descToken = 1;
    }
  }

  function ensureDescriptor(j) {
    if (cdone[j] === descToken) return;
    const L = levels[corners.level[j]];
    const c = corners.offset[j];
    const step = orientationStep(L.smooth, L.width, c);
    describe(L.smooth, L.width, c, step, cdesc, j);
    cstep[j] = step;
    cdone[j] = descToken;
  }

  function placeCorners(from, to, w, h) {
    for (let j = from; j < to; j++) {
      const L = levels[corners.level[j]];
      gx[j] = ((corners.x[j] + 0.5) * w) / L.width;
      gy[j] = ((corners.y[j] + 0.5) * h) / L.height;
    }
  }

  // Least squares, Gauss–Newton and the final inliers of the current matches.
  function refine(threshold) {
    if (fitInliers(matches, Hn)) markInliers(matches, Hn, threshold);
    gaussNewton(matches, Hn, 2);
    const n = markInliers(matches, Hn, threshold);
    if (n < MIN_INLIERS) return null;
    if (!denormalize(matches, Hn, Hpix) || !Hpix.every(Number.isFinite)) return null;
    return { H: Array.from(Hpix), inliers: n, medianError: medianInlierError(matches, scratch), matches: matches.count };
  }

  // The tracking path from Homography H with the given search radius.
  function trackWith(gray, w, h, fp, H, radius) {
    ensureFp(fp.count);
    const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
    const units = fp.levelUnits;
    let c0 = 0;
    let c1 = 0;
    let c2 = 0;
    const s1 = FRAME_LEVEL_SCALES[1];
    const s2 = FRAME_LEVEL_SCALES[2];
    for (let i = 0; i < fp.count; i++) {
      const X = fp.x[i];
      const Y = fp.y[i];
      const wz = h6 * X + h7 * Y + h8;
      if (!(wz > 1e-9)) {
        rel[i] = -1;
        continue;
      }
      const iw = 1 / wz;
      const px = (h0 * X + h1 * Y + h2) * iw;
      const py = (h3 * X + h4 * Y + h5) * iw;
      if (!(px >= PREDICT_MARGIN && px <= w - PREDICT_MARGIN && py >= PREDICT_MARGIN && py <= h - PREDICT_MARGIN)) {
        rel[i] = -1;
        continue;
      }
      const det = ((h0 - px * h6) * (h4 - py * h7) - (h1 - px * h7) * (h3 - py * h6)) * iw * iw;
      const r = Math.sqrt(Math.abs(det)) * units[fp.level[i]];
      predX[i] = px;
      predY[i] = py;
      rel[i] = r;
      if (r >= BAND_LOW && r <= BAND_HIGH) c0++;
      const r1 = r * s1;
      if (r1 >= BAND_LOW && r1 <= BAND_HIGH) c1++;
      const r2 = r * s2;
      if (r2 >= BAND_LOW && r2 <= BAND_HIGH) c2++;
    }
    // The finest level wins unless a coarser one holds clearly more Keypoints.
    let f = 0;
    let best = c0;
    if (c1 > best * 1.25) {
      f = 1;
      best = c1;
    }
    if (c2 > best * 1.25) {
      f = 2;
      best = c2;
    }
    if (best < MIN_INLIERS) return null;
    const s = FRAME_LEVEL_SCALES[f];

    // Candidates in score order, spread over the picture.
    mark.fill(0, 0, fp.count);
    gridCells.fill(0);
    const share = Math.ceil((TRACK_CANDIDATES * 1.5) / (CANDIDATE_GRID * CANDIDATE_GRID));
    let nc = 0;
    for (let pass = 0; pass < 2 && nc < TRACK_CANDIDATES; pass++) {
      for (let i = 0; i < fp.count && nc < TRACK_CANDIDATES; i++) {
        if (mark[i]) continue;
        const q = rel[i] * s;
        if (!(q >= BAND_LOW && q <= BAND_HIGH)) continue;
        if (pass === 0) {
          const gxi = Math.min(CANDIDATE_GRID - 1, Math.floor((predX[i] * CANDIDATE_GRID) / w));
          const gyi = Math.min(CANDIDATE_GRID - 1, Math.floor((predY[i] * CANDIDATE_GRID) / h));
          const cell = gyi * CANDIDATE_GRID + gxi;
          if (gridCells[cell] >= share) continue;
          gridCells[cell]++;
        }
        mark[i] = 1;
        cand[nc++] = i;
      }
    }

    // The frame level, smoothed only where the windows reach.
    const lw = Math.max(1, Math.round(w * s));
    const lh = Math.max(1, Math.round(h * s));
    const sx = lw / w;
    const sy = lh / h;
    const R = radius * s;
    const half = Math.ceil(R);
    let minY = Infinity;
    let maxY = -Infinity;
    for (let k = 0; k < nc; k++) {
      const i = cand[k];
      const cx = predX[i] * sx - 0.5;
      const cy = predY[i] * sy - 0.5;
      centres[2 * k] = cx;
      centres[2 * k + 1] = cy;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
    }
    const L = prepare(f, gray, w, h, Math.floor(minY) - half - 20, Math.ceil(maxY) + half + 21);

    newDetection();
    detectCornersInWindows(L.gray, lw, lh, { centres, count: nc, half, work, list: corners, level: f });
    const found = corners.count;
    placeCorners(0, found, w, h);

    // Corners by grid cell.
    const gw = Math.ceil(lw / CELL);
    const gh = Math.ceil(lh / CELL);
    if (cellHead.length < gw * gh) cellHead = new Int32Array(gw * gh);
    cellHead.fill(-1, 0, gw * gh);
    for (let j = 0; j < found; j++) {
      const cell = Math.floor(corners.y[j] / CELL) * gw + Math.floor(corners.x[j] / CELL);
      cellNext[j] = cellHead[cell];
      cellHead[cell] = j;
    }

    // Each prediction to the best corner near it.
    matches.count = 0;
    const R2 = R * R;
    const fd = fp.desc;
    for (let k = 0; k < nc; k++) {
      const i = cand[k];
      const cx = centres[2 * k];
      const cy = centres[2 * k + 1];
      const ax = Math.max(0, Math.floor((cx - R) / CELL));
      const bx = Math.min(gw - 1, Math.floor((cx + R) / CELL));
      const ay = Math.max(0, Math.floor((cy - R) / CELL));
      const by = Math.min(gh - 1, Math.floor((cy + R) / CELL));
      let bestD = 999;
      let second = 999;
      let bj = -1;
      const fo = i * DESCRIPTOR_WORDS;
      for (let yy = ay; yy <= by; yy++) {
        for (let xx = ax; xx <= bx; xx++) {
          for (let j = cellHead[yy * gw + xx]; j >= 0; j = cellNext[j]) {
            const ddx = corners.x[j] - cx;
            const ddy = corners.y[j] - cy;
            if (ddx * ddx + ddy * ddy > R2) continue;
            ensureDescriptor(j);
            const co = j * DESCRIPTOR_WORDS;
            let d = 0;
            for (let q = 0; q < DESCRIPTOR_WORDS; q++) d += POP[fd[fo + q] ^ cdesc[co + q]];
            if (d < bestD) {
              second = bestD;
              bestD = d;
              bj = j;
            } else if (d < second) {
              second = d;
            }
          }
        }
      }
      if (bj >= 0 && bestD <= MAX_HAMMING && bestD < RATIO * second) {
        addMatch(matches, fp.x[i], fp.y[i], gx[bj], gy[bj], bj, i, bestD);
      }
    }
    if (matches.count < MIN_INLIERS) return null;

    normalizeMatches(matches);
    if (!normalizeHomography(matches, H, Hprior)) return null;
    sampler.reset();
    const n = ransac(matches, { prior: Hprior, maxIterations: TRACK_ITERATIONS, threshold: TRACK_THRESHOLD, sampler }, Hn);
    if (n < MIN_INLIERS) return null;
    return refine(TRACK_THRESHOLD);
  }

  function firstSearch(gray, w, h, fp) {
    newDetection();
    const from = [0, 0, 0];
    const to = [0, 0, 0];
    let area = 0;
    for (let f = 0; f < FRAME_LEVEL_SCALES.length; f++) {
      const L = prepare(f, gray, w, h, 0, Infinity);
      from[f] = corners.count;
      detectCorners(L.gray, L.width, L.height, { work, list: corners, level: f });
      to[f] = corners.count;
      area += L.width * L.height;
    }
    let nSel = 0;
    for (let f = 0; f < FRAME_LEVEL_SCALES.length; f++) {
      const L = levels[f];
      const budget = Math.round((SEARCH_CORNERS * L.width * L.height) / area);
      const [cols, rows] = L.width >= L.height ? [20, 12] : [12, 20];
      nSel += spreadCorners(corners, from[f], to[f], L.width, L.height, { cols, rows, budget, order, cells, taken, out: chosen, outStart: nSel });
    }
    placeCorners(0, corners.count, w, h);
    for (let k = 0; k < nSel; k++) ensureDescriptor(chosen[k]);
    const kept = matchDescriptors(cdesc, chosen, nSel, fp.desc, fp.count, outTrain, outDist);
    if (kept < MIN_INLIERS) return null;

    // The main turn and scale between the picture and the scene.
    rotHist.fill(0);
    scaleHist.fill(0);
    const units = fp.levelUnits;
    const scaleBin = (k) => {
      const j = chosen[k];
      const t = outTrain[k];
      const s = levels[corners.level[j]].width / w;
      const b = Math.round(Math.log(1 / (s * units[fp.level[t]])) / LOG_LEVEL) + 32;
      return b < 0 ? 0 : b > 63 ? 63 : b;
    };
    const turn = (k) => (cstep[chosen[k]] - fp.step[outTrain[k]] + ANGLE_STEPS) % ANGLE_STEPS;
    for (let k = 0; k < nSel; k++) {
      if (outTrain[k] < 0) continue;
      rotHist[turn(k)]++;
      scaleHist[scaleBin(k)]++;
    }
    let rotPeak = 0;
    let rotBest = -1;
    for (let d = 0; d < ANGLE_STEPS; d++) {
      const v = rotHist[(d + ANGLE_STEPS - 1) % ANGLE_STEPS] + rotHist[d] + rotHist[(d + 1) % ANGLE_STEPS];
      if (v > rotBest) {
        rotBest = v;
        rotPeak = d;
      }
    }
    let scalePeak = 0;
    let scaleBest = -1;
    for (let b = 1; b < 63; b++) {
      const v = scaleHist[b - 1] + scaleHist[b] + scaleHist[b + 1];
      if (v > scaleBest) {
        scaleBest = v;
        scalePeak = b;
      }
    }
    const consistent = (k, useScale) => {
      const d = Math.abs(turn(k) - rotPeak);
      if (Math.min(d, ANGLE_STEPS - d) > ROTATION_SLACK) return false;
      return !useScale || Math.abs(scaleBin(k) - scalePeak) <= SCALE_SLACK;
    };
    const collect = (mode) => {
      matches.count = 0;
      for (let k = 0; k < nSel; k++) {
        if (outTrain[k] < 0) continue;
        if (mode > 0 && !consistent(k, mode > 1)) continue;
        const j = chosen[k];
        const t = outTrain[k];
        addMatch(matches, fp.x[t], fp.y[t], gx[j], gy[j], j, t, outDist[k]);
      }
      return matches.count;
    };
    if (collect(2) < MIN_INLIERS && collect(1) < MIN_INLIERS) collect(0);
    if (matches.count < MIN_INLIERS) return null;

    normalizeMatches(matches);
    sampler.reset();
    const n = ransac(matches, { prior: null, maxIterations: SEARCH_ITERATIONS, threshold: SEARCH_THRESHOLD, confidence: SEARCH_CONFIDENCE, sampler }, Hn);
    if (n < MIN_INLIERS) return null;
    const found = refine(SEARCH_THRESHOLD);
    if (!found) return null;
    // The tracking path from the found Homography, for its precision.
    const tracked = trackWith(gray, w, h, fp, found.H, TRACK_RADIUS);
    return tracked ?? found;
  }

  /**
   * track(gray, width, height, fingerprint, previousH | null) ->
   *   { available, reason, mode, H, inliers, medianError, matches }
   * `mode` is 'track' with a previous Homography and 'search' without one.
   * `available` is false with reason 'too-little-texture' when the
   * fingerprint has fewer than MIN_KEYPOINTS Keypoints, or 'not-found' when
   * fewer than MIN_INLIERS matches agree; H is then null.
   */
  function track(gray, width, height, fingerprint, previousH = null) {
    if (!(Number.isInteger(width) && width > 0 && Number.isInteger(height) && height > 0) || !gray || gray.length < width * height) {
      throw new TypeError('trackPicture: expected a gray picture of width × height');
    }
    const hasPrior = Array.isArray(previousH) || ArrayBuffer.isView(previousH);
    const mode = hasPrior ? 'track' : 'search';
    if (!fingerprint || !(fingerprint.count >= MIN_KEYPOINTS)) {
      return { available: false, reason: 'too-little-texture', mode, H: null, inliers: 0, medianError: null, matches: 0 };
    }
    token = (token + 1) | 0;
    let result = null;
    if (hasPrior && previousH.length === 9 && Array.prototype.every.call(previousH, Number.isFinite)) {
      result = trackWith(gray, width, height, fingerprint, previousH, TRACK_RADIUS)
        ?? trackWith(gray, width, height, fingerprint, previousH, RETRY_RADIUS);
    } else if (!hasPrior) {
      result = firstSearch(gray, width, height, fingerprint);
    }
    if (!result) return { available: false, reason: 'not-found', mode, H: null, inliers: 0, medianError: null, matches: 0 };
    return { available: true, reason: null, mode, ...result };
  }

  return { track };
}

let shared = null;

/**
 * trackPicture(gray, width, height, fingerprint, previousH | null): one
 * Picture_Tracking run on a shared tracker (see createPictureTracker).
 */
export function trackPicture(gray, width, height, fingerprint, previousH = null) {
  shared ??= createPictureTracker();
  return shared.track(gray, width, height, fingerprint, previousH);
}
