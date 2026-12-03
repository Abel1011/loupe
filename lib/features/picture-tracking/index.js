// `picture-tracking`: phones find the screen by its own picture, and the
// Markers come back only as a backup (Req 15). It needs no other Feature and
// does not use the Sharp_Copy (Req 15.21).
//
// Screen: at start and then a second after each check, it renders a small
// gray copy of the scene and hashes it. When the hash changed, it renders the scene without the Marker_Frame at
// 1280 px, computes the Scene_Fingerprint, and sends its parts as retained
// messages "fp:0", "fp:1", … (then removes the keys an earlier, longer
// fingerprint left). It hides the Marker_Frame once every phone has tracked
// by picture for 3 s, and shows it again as soon as one has not for 2.5 s.
//
// Lens: it joins the parts of one fingerprint version and keeps matching
// against the last complete one until a newer one is complete. When the
// Markers give no Homography it tracks by picture (source "picture"); while
// the Markers are in use it checks every 5th frame that tracking by picture
// would work. Once a second it reports to the screen.
//
// Channel "loupe:picture-tracking":
//   screen to phones (retained "fp:<i>"): { v, i, n, data }   the fingerprint parts
//   phone to screen, once a second:      { ok, sinceOkMs }    a success in the last second, time since the last one
//
// Options (screen): maxPartChars, the base64 characters per part (1000–60000,
// default 60000).
//
// Feature_Api:
//   screen: { shown, reason, keypoints, version, parts }   Marker_Frame shown and why (text), the last fingerprint sent
//   lens:   { state, message, keypoints, tracking, source, inliers, medianError, timeMs }
//           source: what gives the Homography now: 'markers' | 'picture' | 'held' | 'none'
//           state: 'waiting' (no fingerprint yet) | 'on' | 'unavailable' (too little texture)

import {
  computeFingerprint, packFingerprint, unpackFingerprint, fingerprintRenderSize, splitParts, staleKeys, sceneHash, sceneChanged,
  createPartCollector, createFrameState, decideFrameShown, explainFrameShown, createPictureTracker, FINGERPRINT_KEY_PREFIX, FINGERPRINT_PART_CHARS,
  MIN_KEYPOINTS, MIN_INLIERS,
} from '../../core/features/picture-tracking/index.js';

const CHECK_MS = 1000; // scene check, frame tick and phone report: once a second
const HASH_WIDTH = 64;
const CHECK_EVERY = 5; // while the Markers track, a picture check every 5th frame
const CHECK_ERROR_PX = 2; // a check succeeds within this Tracking_Error of the Markers' Homography
const clock = () => (globalThis.performance ?? Date).now();

export const METRICS = Object.freeze({
  timeMs: 'pictureTrackingMs',
  inliers: 'pictureInliers',
  error: 'pictureErrorPx',
  keypoints: 'fingerprintKeypoints',
});

export function start(ctx, options = {}) {
  return ctx.page === 'screen' ? startScreen(ctx, options) : startLens(ctx);
}

/** Gray values (Rec. 601) of a canvas. */
function grayOf(canvas) {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height);
  const out = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < out.length; i++, j += 4) out[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29 + 128) >> 8;
  return out;
}

// ---- the screen ------------------------------------------------------------------

function startScreen(ctx, options) {
  const { width: W, height: H } = ctx.scene;
  const partChars = options.maxPartChars ?? FINGERPRINT_PART_CHARS;
  if (!(Number.isInteger(partChars) && partChars >= 1000 && partChars <= FINGERPRINT_PART_CHARS)) {
    throw new TypeError(`picture-tracking: maxPartChars must be an integer from 1000 to ${FINGERPRINT_PART_CHARS}, got ${partChars}`);
  }
  const hashW = HASH_WIDTH;
  const hashH = Math.max(1, Math.round((HASH_WIDTH * H) / W));
  const render = fingerprintRenderSize(W, H);
  const epoch = Math.random().toString(36).slice(2, 8).padEnd(6, '0');
  let seq = 0;
  let lastHash = null;
  let lastSent = -Infinity;
  let prevMax = 0;
  let sent = { keypoints: null, version: null, parts: 0 };
  let state = createFrameState();

  const check = () => {
    if (clock() - lastSent < CHECK_MS) return;
    const hash = sceneHash(grayOf(ctx.renderScene({ width: hashW, height: hashH, withFrame: false })), hashW, hashH);
    if (!sceneChanged(hash, lastHash)) return;
    const picture = ctx.renderScene({ width: render.width, height: render.height, withFrame: false });
    const fp = computeFingerprint(grayOf(picture), render.width, render.height, { width: W, height: H });
    const version = `${epoch}-${++seq}`;
    const parts = splitParts(packFingerprint(fp), { version, prefix: FINGERPRINT_KEY_PREFIX, maxChars: partChars, channel: ctx.room.channel });
    lastSent = clock();
    for (const { key, body } of parts) ctx.room.sendRetained(key, body, { parts: true });
    for (const key of staleKeys(prevMax, parts.length, FINGERPRINT_KEY_PREFIX)) ctx.room.removeRetained(key, { parts: true });
    prevMax = parts.length;
    lastHash = hash;
    sent = { keypoints: fp.count, version, parts: parts.length };
    ctx.metrics.set(METRICS.keypoints, fp.count, '');
  };

  const feed = (event) => {
    const result = decideFrameShown(state, { ...event, now: clock() });
    state = result.state;
    if (ctx.markerFrame.isShown() !== result.shown) ctx.markerFrame.setShown(result.shown);
  };

  for (const phoneId of ctx.phones?.() ?? []) feed({ type: 'join', phoneId });
  const offs = [
    ctx.onPhoneJoin((phoneId) => feed({ type: 'join', phoneId })),
    ctx.onPhoneLeave((phoneId) => feed({ type: 'leave', phoneId })),
    // A report decides at once, so a show takes effect from the next animation frame.
    ctx.room.on(({ body, from }) => {
      if (typeof from !== 'string' || !body || typeof body !== 'object') return;
      feed({ type: 'report', phoneId: from, ok: body.ok === true, sinceOkMs: body.sinceOkMs });
    }),
  ];
  // The scene check runs once at start and then a second after the end of
  // the previous one, so two fingerprints are always at least a second apart.
  let stopped = false;
  let checkTimer = null;
  const guardedCheck = ctx.guard(check);
  const runCheck = () => {
    guardedCheck();
    if (!stopped) checkTimer = setTimeout(runCheck, CHECK_MS);
  };
  checkTimer = setTimeout(runCheck, 0);
  const timer = setInterval(ctx.guard(() => feed({ type: 'tick' })), CHECK_MS);

  const api = Object.freeze({
    get shown() {
      return ctx.markerFrame.isShown();
    },
    get keypoints() {
      return sent.keypoints;
    },
    get version() {
      return sent.version;
    },
    get parts() {
      return sent.parts;
    },
    get reason() {
      return explainFrameShown(state, clock());
    },
  });
  return {
    api,
    stop() {
      stopped = true;
      clearTimeout(checkTimer);
      clearInterval(timer);
      for (const off of offs) off?.();
      if (!ctx.markerFrame.isShown()) ctx.markerFrame.setShown(true);
    },
  };
}

// ---- the phone ---------------------------------------------------------------------

/** RMS distance in picture pixels between the scene corners mapped by two Homographies. */
function cornerError(Ha, Hb, W, H) {
  let sum = 0;
  for (const [x, y] of [[0, 0], [W, 0], [W, H], [0, H]]) {
    const wa = Ha[6] * x + Ha[7] * y + Ha[8];
    const wb = Hb[6] * x + Hb[7] * y + Hb[8];
    const dx = (Ha[0] * x + Ha[1] * y + Ha[2]) / wa - (Hb[0] * x + Hb[1] * y + Hb[2]) / wb;
    const dy = (Ha[3] * x + Ha[4] * y + Ha[5]) / wa - (Hb[3] * x + Hb[4] * y + Hb[5]) / wb;
    sum += dx * dx + dy * dy;
  }
  return Math.sqrt(sum / 4);
}

function startLens(ctx) {
  const { width: W, height: H } = ctx.scene;
  const collector = createPartCollector();
  const tracker = createPictureTracker();
  let fingerprint = null;
  let state = 'waiting';
  let message = 'Waiting for the screen picture';
  let previous = null; // the Homography of the last frame (by picture or by Markers)
  let lastOk = clock(); // the start counts as no success
  let frames = 0;
  let tracking = false;
  let shownSource = 'none'; // markers | picture | held | none: what gives the Homography now
  let last = { inliers: null, medianError: null, timeMs: null };

  const run = (frame, prior) => {
    const t0 = clock();
    const result = tracker.track(frame.gray, frame.width, frame.height, fingerprint, prior);
    const timeMs = clock() - t0;
    last = { inliers: result.available ? result.inliers : 0, medianError: result.medianError, timeMs };
    ctx.metrics.set(METRICS.timeMs, Math.round(timeMs * 10) / 10, 'ms');
    ctx.metrics.set(METRICS.inliers, last.inliers, '');
    if (result.medianError !== null) ctx.metrics.set(METRICS.error, Math.round(result.medianError * 100) / 100, 'px');
    return result;
  };
  const usable = () => fingerprint !== null && fingerprint.count >= MIN_KEYPOINTS;

  const offs = [
    ctx.room.on(({ body }) => {
      const done = collector.add(body);
      if (!done) return;
      let next;
      try {
        next = unpackFingerprint(done.data);
      } catch {
        return; // a damaged fingerprint is dropped; the last complete one stays
      }
      fingerprint = next;
      ctx.metrics.set(METRICS.keypoints, next.count, '');
      if (next.count < MIN_KEYPOINTS) {
        state = 'unavailable';
        message = `The screen picture has too little texture to track by picture (${next.count} Keypoints, ${MIN_KEYPOINTS} needed); the Markers stay`;
      } else {
        state = 'on';
        message = '';
      }
    }),
    // Asked only when the Markers give no Homography.
    ctx.addTrackingSource((frame) => {
      if (!usable()) return null;
      const result = run(frame, previous);
      if (!result.available) {
        previous = null; // the next frame runs the First_Search
        return null;
      }
      previous = result.H;
      lastOk = clock();
      return { Hdetection: result.H, source: 'picture' };
    }),
    ctx.onFrame((frame) => {
      frames++;
      if (frame.source !== 'markers' || !frame.H) return;
      previous = Array.from(frame.H);
      if (!usable() || frames % CHECK_EVERY !== 0) return;
      const result = run(frame, previous);
      if (result.available && result.inliers >= MIN_INLIERS && cornerError(result.H, frame.H, W, H) <= CHECK_ERROR_PX) lastOk = clock();
    }),
    ctx.onHomography(({ source }) => {
      tracking = source === 'picture';
      shownSource = source ?? 'none';
    }),
  ];
  const timer = setInterval(ctx.guard(() => {
    const since = Math.round(clock() - lastOk);
    ctx.room.sendToHost({ ok: since < CHECK_MS, sinceOkMs: since });
  }), CHECK_MS);

  const api = Object.freeze({
    get state() {
      return state;
    },
    get message() {
      return message;
    },
    get keypoints() {
      return fingerprint?.count ?? null;
    },
    get tracking() {
      return tracking;
    },
    get source() {
      return shownSource;
    },
    get inliers() {
      return last.inliers;
    },
    get medianError() {
      return last.medianError;
    },
    get timeMs() {
      return last.timeMs;
    },
  });
  return {
    api,
    stop() {
      clearInterval(timer);
      for (const off of offs) off?.();
      fingerprint = null;
      collector.reset();
    },
  };
}
