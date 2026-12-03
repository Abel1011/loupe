// The `picture-tracking` Feature through the real Server, without `sharp`: a
// real Screen_Page and Lens_Pages in fake windows, a camera that sees what
// the screen shows, and raw phones that watch the room. The real Feature
// module is loaded by the pages; nothing in it is replaced.
//
// The fake canvas draws nothing, so the screen could not read its own scene
// back. Each test therefore gives the screen's canvases a read-back that
// returns the Test_App's scene painted at the canvas size, the picture a
// browser canvas would hold (see `readableCanvases`). The camera renders the
// same scene, with the Marker_Frame while the screen shows it and without it
// once the screen hides it.
//
// Time is real (the Feature checks and reports once a second, hides after 3 s
// and shows after 2.5 s), so the tests take a few seconds each. Time bounds
// are checked on the arrival times of the room messages, not on wall time
// around them, so a busy machine does not break them.
//
// To test a Feature of your own the same way: start the screen and the lenses
// with startScreen and startLens on one room, give each lens a frame source
// of your own, and move the animation frames of each fake window by hand.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  startScreen, startLens, loadFeatureLogic, DEFAULT_SCENE, solveHomography, mapPoint, buildWindowFrame, frameGeometry, drawMarker, renderFrame, DICTIONARY,
} from '../../lib/index.js';
import { createPictureTrackingApp } from '../apps/picture-tracking-app.js';
import { startTestServer, join, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

const { joinParts, unpackFingerprint } = await loadFeatureLogic('picture-tracking');

const { width: W, height: H } = DEFAULT_SCENE;
const VIEW_W = 960;
const VIEW_H = 540;
const FRAME_MS = 33;
const CHANNEL = 'loupe:picture-tracking';
const CORNERS = [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }];
// The screen page is a 1600 x 700 window: the strip and the Markers along its edges, the scene inside.
// The camera is fixed: it sees the window's corners at WINDOW_QUAD, in picture pixels (one picture pixel is one CSS pixel).
const WIN_W = 1600;
const WIN_H = 700;
const GEO = frameGeometry({ sceneW: W, sceneH: H, winW: WIN_W, winH: WIN_H });
const WINDOW_QUAD = [{ x: 40, y: 70 }, { x: 920, y: 60 }, { x: 930, y: 480 }, { x: 30, y: 470 }];
const WINDOW_CORNERS = [{ x: 0, y: 0 }, { x: WIN_W, y: 0 }, { x: WIN_W, y: WIN_H }, { x: 0, y: WIN_H }];
const WINDOW_H = solveHomography(WINDOW_CORNERS.map((from, i) => ({ from, to: WINDOW_QUAD[i] }))).H;
// Where the camera sees the scene's corners.
const QUAD = CORNERS.map((c) => mapPoint(WINDOW_H, { x: GEO.fit.offsetX + GEO.fit.scale * c.x, y: GEO.fit.offsetY + GEO.fit.scale * c.y }));
const BLANK = new Uint8Array(VIEW_W * VIEW_H).fill(90);

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

// ---- what the screen holds and what the camera sees -------------------------------

/** Canvases of `doc` read back the scene of `sceneApp` painted at their size, like a browser canvas. */
function readableCanvases(doc, sceneApp) {
  const create = doc.createElement.bind(doc);
  doc.createElement = (tag) => {
    const el = create(tag);
    if (String(tag).toLowerCase() === 'canvas') {
      el.getContext('2d').getImageData = (x, y, w, h) => {
        const gray = sceneApp.paint(el.width, el.height);
        const data = new Uint8ClampedArray(w * h * 4);
        for (let i = 0, j = 0; i < w * h; i++, j += 4) {
          data[j] = data[j + 1] = data[j + 2] = gray[i];
          data[j + 3] = 255;
        }
        return { data, width: w, height: h };
      };
    }
    return el;
  };
}

const pictures = new Map();
/** The camera picture of the scene, with the Marker_Frame of `block` drawn, or without Markers when block is null. */
function cameraPicture(sceneApp, block) {
  const key = `${sceneApp.texture}:${block}`;
  if (!pictures.has(key)) {
    // The window: white, the scene painted at its place inside it, then the Markers in the strip.
    const { fit } = GEO;
    const pixels = new Uint8Array(WIN_W * WIN_H).fill(255);
    const sw = Math.round(W * fit.scale);
    const sh = Math.round(H * fit.scale);
    const scene = sceneApp.paint(sw, sh);
    const ox = Math.round(fit.offsetX);
    const oy = Math.round(fit.offsetY);
    for (let y = 0; y < sh; y++) pixels.set(scene.subarray(y * sw, (y + 1) * sw), (oy + y) * WIN_W + ox);
    if (block !== null) {
      for (const m of buildWindowFrame(GEO.win, block, GEO.size)) {
        drawMarker(pixels, WIN_W, WIN_H, fit.offsetX + fit.scale * m.x, fit.offsetY + fit.scale * m.y, fit.scale * m.size, DICTIONARY[m.id]);
      }
    }
    pictures.set(key, renderFrame({ scenePixels: pixels, sceneW: WIN_W, sceneH: WIN_H, H: WINDOW_H, width: VIEW_W, height: VIEW_H, samples: 2 }).gray);
  }
  return pictures.get(key);
}

/** A frame source like the real camera: show(gray) sets what it sees from the next frame. */
function createCamera(doc) {
  const picture = doc.createElement('canvas');
  picture.width = VIEW_W;
  picture.height = VIEW_H;
  let gray = null;
  let index = 0;
  let time = 0;
  return {
    show(next) {
      gray = next;
    },
    grab() {
      if (!gray) return null;
      time += FRAME_MS;
      return { index: index++, time, picture, gray, width: VIEW_W, height: VIEW_H };
    },
  };
}

// ---- pages ------------------------------------------------------------------------

function page({ wide = false } = {}) {
  const { win, doc } = createFakeWindow();
  win.innerWidth = wide ? 1600 : VIEW_W;
  win.innerHeight = wide ? 700 : VIEW_H;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  if (wide) {
    root.clientWidth = 1600;
    root.clientHeight = 700;
  }
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

/** A Screen_Page that hosts a room with the scene of `sceneApp`; reports lists every phone report it gets, as it gets it. */
async function startScreenPage(sceneApp) {
  const sp = page({ wide: true });
  readableCanvases(sp.doc, sceneApp);
  const screen = await startScreen({ root: sp.root, app: sceneApp.app, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  assert.deepEqual(screen.results.map((r) => [r.name, r.ok]), [['picture-tracking', true]], 'only picture-tracking, without sharp');
  await until(() => screen.client.state === 'connected' && screen.block !== null, 3000, 'the screen hosts its room');
  const s = {
    sp, screen,
    feature: screen.features['picture-tracking'],
    reports: [],
    onReport: null,
    /** Runs one animation frame of the screen; returns the Markers it drew. */
    drawnMarkers() {
      screen.canvas.ops.length = 0;
      sp.win.runFrames(1, 0);
      const squares = screen.canvas.ops.filter((o) => o.op === 'fillRect' && o.fillStyle === '#000');
      screen.canvas.ops.length = 0;
      return squares.length;
    },
  };
  // Registered after the Feature's own listener, so it sees each report once the Feature has decided.
  s.off = screen.client.feature('picture-tracking').on(({ body, from }) => {
    const report = { at: Date.now(), from, body, shown: s.feature.shown };
    s.reports.push(report);
    s.onReport?.(report);
  });
  return s;
}

/** A phone: a Lens_Page with a camera, driven by hand. */
async function startPhone(room, sceneApp) {
  const p = page();
  const camera = createCamera(p.doc);
  const lens = await startLens({ root: p.root, app: sceneApp.app, room, location: p.location, search: p.search, frameSource: camera });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block !== null && lens.client.touchesAllowed(), 3000, 'the lens joins the room');
  const phone = {
    p, camera, lens,
    api: lens.features['picture-tracking'],
    clock: 0,
    run() {
      p.win.runFrames(1, (phone.clock += FRAME_MS));
    },
    source: () => lens.metrics.entries().find((e) => e.name === 'trackingSource')?.value ?? null,
  };
  return phone;
}

/** RMS distance in CSS px between where the lens puts the scene corners and where the camera sees them; null without a Homography. */
function trackingError(lens) {
  let sum = 0;
  for (let i = 0; i < CORNERS.length; i++) {
    const at = lens.sceneToCss(CORNERS[i]);
    if (!at) return null;
    sum += (at.x - QUAD[i].x) ** 2 + (at.y - QUAD[i].y) ** 2;
  }
  return Math.sqrt(sum / CORNERS.length);
}

/** Runs `step` every 30 ms until the returned stop() is called. */
function every(step, ms = 30) {
  const timer = setInterval(step, ms);
  return () => clearInterval(timer);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const partsOf = (messages) => messages.filter((m) => m.t === 'all' && m.channel === CHANNEL);
/** The fingerprint versions in the order they arrived: [{ v, n, parts }]. */
function versionsOf(messages) {
  const out = [];
  for (const m of partsOf(messages)) {
    let entry = out.find((e) => e.v === m.body.v);
    if (!entry) out.push((entry = { v: m.body.v, n: m.body.n, parts: [] }));
    entry.parts.push(m);
  }
  return out;
}
const complete = (version) => version && new Set(version.parts.map((m) => m.body.i)).size === version.n;

// ---- the Scene_Fingerprint ---------------------------------------------------------

test('picture-tracking: the screen sends the Scene_Fingerprint on a change, at most once a second, and a joining phone gets only the current parts', async () => {
  const sceneApp = createPictureTrackingApp({ options: { maxPartChars: 20000 } });
  const s = await startScreenPage(sceneApp);
  const watcher = await join(server, s.screen.roomId);
  const stamps = []; // arrival time of each new version's first part
  watcher.client.ws.addEventListener('message', (event) => {
    const m = JSON.parse(event.data);
    if (m.t === 'all' && m.channel === CHANNEL && m.body.i === 0) stamps.push({ at: Date.now(), v: m.body.v });
  });
  try {
    // The first fingerprint: three parts of one version under fp:0, fp:1, fp:2.
    await until(() => complete(versionsOf(watcher.client.messages)[0]), 8000, 'the first fingerprint');
    const [first] = versionsOf(watcher.client.messages);
    assert.equal(first.n, 3);
    assert.deepEqual(first.parts.map((m) => m.retain).sort(), ['fp:0', 'fp:1', 'fp:2']);
    const fp = unpackFingerprint(joinParts(first.parts.map((m) => m.body)));
    assert.ok(fp.count >= 1000 && fp.count <= 1100, `${fp.count} Keypoints`);
    assert.deepEqual([fp.sceneWidth, fp.sceneHeight, fp.renderWidth, fp.renderHeight], [W, H, 1280, 720]);
    assert.equal(s.feature.version, first.v);
    assert.equal(s.feature.keypoints, fp.count);

    // Nothing more while the scene does not change.
    await sleep(2600);
    assert.equal(versionsOf(watcher.client.messages).length, 1, 'no fingerprint while the scene is unchanged');

    // A change sends a new fingerprint within about a second.
    sceneApp.setTexture('other');
    await until(() => complete(versionsOf(watcher.client.messages)[1]), 8000, 'a fingerprint of the changed scene');
    const second = versionsOf(watcher.client.messages)[1];
    assert.equal(unpackFingerprint(joinParts(second.parts.map((m) => m.body))).count, s.feature.keypoints);

    // A scene that changes all the time, to a patchwork never shown before
    // every 120 ms, so every scene check sees a change: the screen keeps
    // sending, but never two fingerprints within a second. Counting a few
    // fingerprints with a generous limit, rather than counting inside a fixed
    // window, keeps this true on a busy machine, where each check is slower.
    let patch = 0;
    const flipping = every(() => sceneApp.setTexture(`patch-${++patch}`), 120);
    const changing = () => stamps.filter((st) => st.v !== first.v && st.v !== second.v);
    try {
      await until(() => changing().length >= 3, 15000, 'three fingerprints while the scene keeps changing');
    } finally {
      flipping();
    }
    for (let i = 1; i < stamps.length; i++) {
      const gap = stamps[i].at - stamps[i - 1].at;
      assert.ok(gap >= 1000, `${gap} ms between two fingerprints`);
    }

    // A flat scene needs one part: the surplus keys of the longer fingerprint are removed.
    sceneApp.setTexture('flat');
    await until(() => s.feature.parts === 1, 8000, 'a fingerprint of the flat scene');
    const flatVersion = s.feature.version;
    const late = await join(server, s.screen.roomId);
    await until(() => partsOf(late.client.messages).length >= 1, 3000, 'the replay');
    await sleep(300);
    const replay = partsOf(late.client.messages);
    assert.deepEqual(replay.map((m) => [m.retain, m.body.v, m.body.i, m.body.n]), [['fp:0', flatVersion, 0, 1]], 'only the current part');
    assert.ok(unpackFingerprint(joinParts(replay.map((m) => m.body))).count < 40);
    await late.client.close();
  } finally {
    s.off();
    s.screen.stop();
    await watcher.client.close();
  }
});

// ---- tracking, hiding and showing ---------------------------------------------------

test('picture-tracking: after 3 s of success the Markers hide and the lens tracks by picture; a report of 2.5 s without success shows them within one frame', async () => {
  const sceneApp = createPictureTrackingApp();
  const s = await startScreenPage(sceneApp);
  const phone = await startPhone(s.screen.roomId, sceneApp);
  let blank = false;
  const trace = { frames: 0, picture: 0, lost: 0, worst: 0 };
  let shownAt = null;
  let hiddenAt = null; // when the page first sees the Markers hidden
  const watchHide = (at = Date.now()) => {
    if (hiddenAt === null && !s.feature.shown) hiddenAt = at;
  };
  s.onReport = (report) => {
    watchHide(report.at);
    // The report that brings the Markers back: they are drawn from the very next animation frame.
    if (shownAt === null && report.body.sinceOkMs >= 2500) shownAt = { report, markers: s.drawnMarkers() };
  };
  const stop = every(() => {
    watchHide();
    phone.camera.show(blank ? BLANK : cameraPicture(sceneApp, s.feature.shown ? phone.lens.block : null));
    phone.run();
    if (!blank && !s.feature.shown) {
      trace.frames++;
      const error = trackingError(phone.lens);
      if (error === null) trace.lost++;
      else trace.worst = Math.max(trace.worst, error);
      if (phone.source() === 'picture') trace.picture++;
    }
  });
  try {
    await until(() => phone.api.state === 'on', 8000, 'the phone has the fingerprint');
    assert.ok(phone.api.keypoints >= 1000);
    assert.equal(s.drawnMarkers(), 24, 'the Markers are shown at first');

    // The phone finds the screen by its Markers and checks tracking by picture
    // on the side; after 3 s of ok reports the screen hides the Markers.
    // The hide is decided on a report or on the screen's one-second tick
    // (Property 24 pins the exact rule), so its time is when the page first
    // sees the Markers hidden, and the reports before it all found them shown.
    await until(() => hiddenAt !== null, 20000, 'the Markers hide');
    const hide = s.reports.findIndex((r) => r.at >= hiddenAt);
    const before = hide === -1 ? s.reports.length : hide;
    let streak = before;
    while (streak > 0 && s.reports[streak - 1].body.ok) streak--;
    assert.ok(streak < before, 'hidden after ok reports');
    const okFor = hiddenAt - s.reports[streak].at;
    assert.ok(okFor >= 2900, `hidden after ${okFor} ms of ok reports`);
    assert.ok(s.reports.slice(0, before).every((r) => r.shown), 'shown until then');
    assert.equal(s.drawnMarkers(), 0, 'no Markers drawn while hidden');

    // Without Markers in view, the lens keeps tracking by picture, glued to the screen.
    await until(() => trace.picture >= 20, 10000, 'frames tracked by picture');
    assert.equal(phone.api.tracking, true);
    assert.equal(trace.lost, 0, 'the lens never lost the screen');
    assert.ok(trace.worst <= 2.0, `Tracking_Error ${trace.worst.toFixed(3)} px RMS`);
    assert.ok(phone.api.inliers >= 20 && phone.api.medianError <= 1.2, `${phone.api.inliers} inliers, median ${phone.api.medianError} px`);
    assert.ok(s.feature.shown === false, 'the Markers stay hidden while tracking by picture');

    // The camera loses the screen: the first report of 2.5 s without success shows the Markers.
    blank = true;
    await until(() => shownAt !== null, 10000, 'a report of 2.5 s without success');
    const at = s.reports.indexOf(shownAt.report);
    assert.equal(shownAt.report.shown, true, 'shown as the report arrives');
    assert.equal(shownAt.markers, 24, 'and drawn from the next animation frame');
    assert.equal(s.reports[at - 1].shown, false, 'hidden until that report');
    assert.ok(s.reports[at - 1].body.sinceOkMs < 2500);
  } finally {
    stop();
    phone.lens.stop();
    s.off();
    s.screen.stop();
  }
});

test('picture-tracking: with too little texture the lens reports Picture_Tracking unavailable and the Markers stay', async () => {
  const sceneApp = createPictureTrackingApp({ texture: 'flat' });
  const s = await startScreenPage(sceneApp);
  const phone = await startPhone(s.screen.roomId, sceneApp);
  const sources = new Set();
  let blank = false;
  const stop = every(() => {
    phone.camera.show(blank ? BLANK : cameraPicture(sceneApp, phone.lens.block));
    phone.run();
    sources.add(phone.source());
  });
  try {
    await until(() => phone.api.state === 'unavailable', 8000, 'the phone has the fingerprint');
    assert.match(phone.api.message, /too little texture/);
    assert.ok(phone.api.keypoints < 40);
    const from = s.reports.length;
    await until(() => s.reports.length >= from + 4, 8000, 'four more reports');
    assert.ok(s.reports.slice(from).every((r) => r.body.ok === false && r.shown), 'never ok, the Markers stay shown');
    assert.equal(s.feature.shown, true);
    assert.equal(s.drawnMarkers(), 24);
    assert.ok(!sources.has('picture'), 'the lens tracks by Markers only');

    // Without the Markers in view, nothing tracks by picture: the lens loses the screen.
    stop();
    blank = true;
    phone.camera.show(BLANK);
    for (let i = 0; i < 30; i++) phone.run();
    assert.equal(phone.lens.status, 'tracking-lost');
    assert.notEqual(phone.source(), 'picture');
  } finally {
    stop();
    phone.lens.stop();
    s.off();
    s.screen.stop();
  }
});

// ---- cleanup ----------------------------------------------------------------------

test('picture-tracking: stopping the pages ends the reports and the checks and leaves nothing behind', async () => {
  const sceneApp = createPictureTrackingApp({ texture: 'flat' });
  const s = await startScreenPage(sceneApp);
  const phone = await startPhone(s.screen.roomId, sceneApp);
  await until(() => s.reports.length >= 1, 4000, 'a report');
  phone.lens.stop();
  assert.equal(phone.p.win.pendingFrames, 0, 'no animation frame is scheduled');
  assert.equal(phone.p.win.listenerCount, 0, 'no window listener is left');
  assert.deepEqual(phone.p.root.children, [], 'every element is removed');
  await sleep(100);
  const count = s.reports.length;
  await sleep(1300);
  assert.equal(s.reports.length, count, 'no report after the lens stopped');

  const watcher = await join(server, s.screen.roomId);
  s.screen.stop();
  sceneApp.setTexture('rich');
  await sleep(1300);
  assert.equal(partsOf(watcher.client.messages).filter((m) => m.body.v !== s.feature.version).length, 0, 'no fingerprint after the screen stopped');
  assert.equal(s.sp.win.pendingFrames, 0);
  assert.equal(s.sp.win.listenerCount, 0);
  assert.deepEqual(s.sp.root.children, []);
  s.off();
  await watcher.client.close();
});
