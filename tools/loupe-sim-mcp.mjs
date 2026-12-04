// loupe-sim: an MCP server that lets an agent try a Loupe App in the Simulator
// by itself and read real numbers back (lens status, Tracking_Error in px,
// the messages each page received).
//
// It runs the App in Node the way the tests do: the real relay on a free
// port, the real screen page and the real Simulator (with one to three
// simulated phones running the real lens) on the fake DOM of
// tests/fake-dom.js. The fake canvas cannot paint, so each camera frame is
// replaced by the screen's marker frame (strip, Markers in black and white, a
// gray scene) seen through the frame's True_Pose, as
// tests/features/faint-markers-sim.test.js does. The App's own scene is not
// in the picture: tracking and touch work, what the App draws is not seen.
//
// Transport: stdio, one JSON-RPC 2.0 message per line. Methods: initialize,
// notifications/initialized, ping, server/discover, tools/list, tools/call.
// Everything the server or the pages log goes to stderr; stdout carries only
// protocol messages. The server stops when stdin ends.
//
// Run: node tools/loupe-sim-mcp.mjs (Kiro starts it from .kiro/settings/mcp.json)

import path from 'node:path';
import { format } from 'node:util';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { validateApp, startScreen, startSimulator, renderFrame, multiply3, buildWindowFrame, drawMarker, DICTIONARY } from '../lib/index.js';
import { createFakeWindow } from '../tests/fake-dom.js';
import { startTestServer, until } from '../tests/helpers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_INFO = Object.freeze({ name: 'loupe-sim', version: '0.1.0' });

/** The current MCP revision first; the handshake revisions after it, newest first. */
export const PROTOCOL_VERSIONS = Object.freeze(['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
const HANDSHAKE_VERSIONS = PROTOCOL_VERSIONS.slice(1);
/** How long a client may keep the tools/list result, in ms (the tools never change while the server runs). */
const TOOLS_TTL_MS = 3600000;

const INSTRUCTIONS = 'Try a Loupe App in the Simulator: open_app, then tap, drag, pinch, gesture or set_pose, and read status. '
  + 'The camera picture holds the screen\'s marker frame only (the fake canvas cannot paint the App\'s scene), so tracking and touch are real, the App\'s drawing is not seen.';

const SCREEN_W = 1920; // the fake screen window, CSS px at a pixel ratio of 1
const SCREEN_H = 1080;
const FRAME_MS = 33;
const OPEN_MAX_FRAMES = 90; // open_app gives up waiting for tracking after this many frames
const POSE_FRAMES = 20;
const MAX_RUN_FRAMES = 600;
const LOG_KEPT = 5; // messages kept per page
const ERRORS_KEPT = 20;
const RECEIVED_SHOWN = 3; // messages per page shown after a touch or gesture
const SCENE_GRAY = 150; // the scene in the camera picture
const PAPER_GRAY = 255; // the strip and the Markers' quiet zones
const OFF_WINDOW_GRAY = 110; // the canvas outside the frame's window (screen buttons)
const OUTSIDE_GRAY = 70; // past the screen, as the Simulated_Camera
const FINGER_GAP = 40; // CSS px from the pinch centre to each finger
const VIEW_LIMITS = Object.freeze({
  distance: [0.2, 3], yaw: [-1.2, 1.2], pitch: [-1, 1], roll: [-3.14, 3.14], x: [-1, 1], y: [-1, 1],
});
const GESTURES = Object.freeze(['flick-up', 'flick-right', 'twist', 'shake']);
// Zero-argument Feature_Api calls that only read; any other function is left alone.
const READ_CALLS = new Set([
  'aimPoint', 'mode', 'shown', 'question', 'lastAnswer', 'controlsShown', 'synced', 'offset', 'pairCount', 'listStrokes',
  'isDrawing', 'width', 'color', 'language', 'languages', 'pose', 'summary', 'summaries', 'latest', 'objects', 'ids',
  'holding', 'holdingSide', 'pointers', 'wandOn', 'padOn', 'pointer', 'frozen', 'zoom', 'isShown', 'copy', 'get',
]);

const point = (description) => ({
  type: 'object',
  description,
  properties: { x: { type: 'number' }, y: { type: 'number' } },
  required: ['x', 'y'],
});
const phoneParam = { type: 'integer', minimum: 1, maximum: 3, description: 'Which simulated phone (1 to 3, default 1).' };

/** The tools, as tools/list gives them. */
export const TOOLS = Object.freeze([
  {
    name: 'open_app',
    description: 'Validates a Loupe App (validateApp), then starts the relay, the real screen page and the Simulator with 1 to 3 simulated phones running the real lens, '
      + 'and runs frames until every phone tracks the screen (or 90 frames). Returns the Features, each Feature\'s result (ok or error) on the screen and on each phone, '
      + 'the lens status, the Tracking_Error in camera px and the Screen_Number. The camera picture is the screen\'s marker frame only, '
      + 'because the fake canvas cannot paint the App\'s scene. Opening closes any App opened before.',
    inputSchema: {
      type: 'object',
      properties: {
        app: { type: 'string', description: 'Path from the project root: "apps/<name>/app.js" or "tests/apps/<name>-app.js".' },
        phones: { type: 'integer', minimum: 1, maximum: 3, description: 'Simulated phones in the room (default 1).' },
      },
      required: ['app'],
    },
  },
  {
    name: 'set_pose',
    description: 'Moves a phone with the Simulator\'s view controls, then runs 20 frames. distance 0.2 to 3 (screen widths, 1.25 is the default), '
      + 'yaw (Turn) -1.2 to 1.2, pitch (Tilt) -1 to 1, roll (Rotate) -3.14 to 3.14 radians, x and y -1 to 1 (screen widths). '
      + 'Returns the view, lens status and Tracking_Error in px.',
    inputSchema: {
      type: 'object',
      properties: {
        phone: phoneParam,
        distance: { type: 'number' },
        yaw: { type: 'number' },
        pitch: { type: 'number' },
        roll: { type: 'number' },
        x: { type: 'number' },
        y: { type: 'number' },
      },
    },
  },
  {
    name: 'run_frames',
    description: 'Runs n animation frames (33 ms each) on the screen and every phone. Returns each phone\'s status and Tracking_Error in px.',
    inputSchema: {
      type: 'object',
      properties: { n: { type: 'integer', minimum: 1, maximum: MAX_RUN_FRAMES } },
      required: ['n'],
    },
  },
  {
    name: 'tap',
    description: 'Taps a phone\'s lens where scene point (x, y) appears (scene units of the App), with real pointer events. '
      + 'Needs the phone to track the screen. Returns the messages the screen and the phones received after it.',
    inputSchema: {
      type: 'object',
      properties: { phone: phoneParam, x: { type: 'number' }, y: { type: 'number' } },
      required: ['x', 'y'],
    },
  },
  {
    name: 'drag',
    description: 'Drags one finger on a phone\'s lens from one scene point to another (scene units), in 8 moves. '
      + 'Returns the messages the screen and the phones received after it.',
    inputSchema: {
      type: 'object',
      properties: { phone: phoneParam, from: point('Start, in scene units.'), to: point('End, in scene units.') },
      required: ['from', 'to'],
    },
  },
  {
    name: 'pinch',
    description: 'Two fingers around scene point (x, y) on a phone\'s lens move apart (scale > 1) or together (scale < 1). '
      + 'Returns the messages the screen and the phones received after it.',
    inputSchema: {
      type: 'object',
      properties: {
        phone: phoneParam, x: { type: 'number' }, y: { type: 'number' }, scale: { type: 'number', exclusiveMinimum: 0, maximum: 5 },
      },
      required: ['x', 'y', 'scale'],
    },
  },
  {
    name: 'gesture',
    description: 'Runs a wand gesture of the Simulator on a phone (it moves the phone fast for about a second, and its motion sensors and aim show it), '
      + 'then frames until it ends. Returns the messages received after it and the phone\'s status.',
    inputSchema: {
      type: 'object',
      properties: { phone: phoneParam, kind: { type: 'string', enum: GESTURES } },
      required: ['kind'],
    },
  },
  {
    name: 'status',
    description: 'Reads the running App without changing it: lens status, Tracking_Error in px, Screen_Number, view, the last messages the screen App and each phone App received, '
      + 'console errors from the pages, Feature results and Feature_Api snapshots (plain data only, such as language(), aimPoint() or mode()).',
    inputSchema: { type: 'object', properties: { phone: phoneParam } },
  },
  {
    name: 'close_app',
    description: 'Stops the Simulator, the screen page and the relay.',
    inputSchema: { type: 'object', properties: {} },
  },
]);

// ---------- plain data ----------

const round = (v, digits = 3) => Math.round(v * 10 ** digits) / 10 ** digits;

/** A copy of value made of JSON data only (short strings and arrays, shallow), or undefined. */
function toPlain(value, depth = 0) {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? round(value, 4) : null;
  if (typeof value === 'string') return value.length > 200 ? `${value.slice(0, 200)}…` : value;
  if (typeof value !== 'object' || depth > 4) return undefined;
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => toPlain(v, depth + 1) ?? null);
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(value).slice(0, 30)) {
    const plain = toPlain(v, depth + 1);
    if (plain !== undefined) out[k] = plain;
  }
  return out;
}

/** Plain-data readings of one Feature_Api: data properties, getters and the read-only calls of READ_CALLS. */
function snapshotApi(api) {
  const out = {};
  if (!api || typeof api !== 'object') return out;
  for (const key of Object.keys(api)) {
    const desc = Object.getOwnPropertyDescriptor(api, key);
    let value;
    try {
      if (desc.get) value = desc.get.call(api);
      else if (typeof desc.value === 'function') {
        if (desc.value.length !== 0 || !READ_CALLS.has(key)) continue;
        value = desc.value.call(api);
      } else value = desc.value;
    } catch {
      continue;
    }
    const plain = toPlain(value);
    if (plain !== undefined) out[key] = plain;
  }
  return out;
}

const snapshotFeatures = (apis) => Object.fromEntries(Object.entries(apis ?? {}).map(([name, api]) => [name, snapshotApi(api)]));
const metricsOf = (store) => Object.fromEntries((store?.entries() ?? []).map((e) => [e.name, toPlain(e.value) ?? null]));
const featureResults = (results) => (results ?? []).map((r) => ({ name: r.name, ok: r.ok, ...(r.error ? { error: String(r.error.message ?? r.error) } : {}) }));

// ---------- the session: relay, screen page and Simulator ----------

let sessionCount = 0;

/** The App path from the tool input, checked against the two allowed forms, without a leading slash. */
function appPathOf(input) {
  const rel = String(input ?? '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!/^apps\/[\w.-]+\/[\w.-]+\.js$/.test(rel) && !/^tests\/apps\/[\w.-]+-app\.js$/.test(rel)) {
    throw new Error(`app must be "apps/<name>/app.js" or "tests/apps/<name>-app.js", got "${input}"`);
  }
  if (rel.split('/').includes('..')) throw new Error(`app must stay inside the project, got "${input}"`);
  if (!existsSync(path.join(ROOT, rel))) throw new Error(`No such file: ${rel}`);
  return rel;
}

/** A shallow copy of the App whose screen or lens onMessage also writes to `log`. */
function withMessageLog(app, part, log) {
  const original = app[part];
  return {
    ...app,
    [part]: {
      ...original,
      onMessage(body, info, api) {
        const entry = {};
        if (info?.from) entry.from = info.from;
        if (info?.retained) entry.retained = true;
        if (info?.screen !== undefined) entry.screen = info.screen;
        log({ ...entry, body: toPlain(body) ?? null });
        if (typeof original.onMessage === 'function') return original.onMessage.call(this, body, info, api);
        return undefined;
      },
    },
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Opens an App: relay, screen page, Simulator and phones. Resolves to the
 * session, with frames running and the camera pictures in place.
 */
async function openSession(appInput, phoneCount, errors) {
  const rel = appPathOf(appInput);
  const appUrlPath = `/${rel}`;
  const fileHref = pathToFileURL(path.join(ROOT, rel)).href;
  const id = ++sessionCount;
  const checked = validateApp(await import(`${fileHref}?loupe-sim=${id}&page=check`));

  const s = {
    id,
    app: rel,
    appId: checked.id,
    features: checked.features.map((f) => f.name),
    clock: 0, // ms, the time given to the animation frames
    logSeq: 0, // messages logged so far, on every page
    pointerTime: 1000, // timeStamp of the next touch
    server: null,
    screen: null,
    sim: null,
    screenWin: null,
    simWin: null,
    logs: { screen: [], phones: [[], [], []] },
    errors,
    picture: { key: null, pixels: null }, // the marker frame picture, rebuilt when the frame changes
    removeFilters: [],
  };
  const push = (list) => (entry) => {
    list.total = (list.total ?? 0) + 1;
    list.push({ seq: ++s.logSeq, frame: Math.round(s.clock / FRAME_MS), ...entry });
    if (list.length > LOG_KEPT) list.shift();
  };
  try {
    s.server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
    const origin = `http://127.0.0.1:${s.server.port}`;
    const location = { origin, protocol: 'http:', host: `127.0.0.1:${s.server.port}`, href: `${origin}/`, search: '' };

    // The screen page, in its own fake window of SCREEN_W x SCREEN_H CSS px.
    const screenPage = createFakeWindow();
    screenPage.win.innerWidth = SCREEN_W;
    screenPage.win.innerHeight = SCREEN_H;
    s.screenWin = screenPage.win;
    const screenRoot = screenPage.doc.createElement('div');
    screenPage.doc.body.appendChild(screenRoot);
    const screenApp = withMessageLog((await import(`${fileHref}?loupe-sim=${id}&page=screen`)).default, 'screen', push(s.logs.screen));
    s.screen = await startScreen({ root: screenRoot, app: screenApp, appPath: appUrlPath, location, search: new URLSearchParams() });
    if (!s.screen.ok) throw new Error(`The screen page did not start: ${s.screen.error}`);
    await until(() => s.screen.client.state === 'connected' && s.screen.block !== null, 5000, 'the screen page to host its room');
    // The Simulator finds the screen page in its iframe by the room on the body.
    screenPage.doc.body.dataset.room = s.screen.roomId;

    // The Simulator, whose iframe document is the screen page above.
    const simPage = createFakeWindow();
    s.simWin = simPage.win;
    simPage.win.iframeDocument = screenPage.doc;
    const simRoot = simPage.doc.createElement('div');
    simPage.doc.body.appendChild(simRoot);
    // Each phone gets its own copy of the App module (the Simulator marks phones 2 and 3 with `loupe-phone`).
    const importModule = async (url) => {
      const u = new URL(url);
      if (u.pathname !== appUrlPath) return import(pathToFileURL(path.join(ROOT, decodeURIComponent(u.pathname))).href);
      const phone = Number(u.searchParams.get('loupe-phone') ?? 1);
      const mod = await import(`${fileHref}?loupe-sim=${id}&page=lens-${phone}`);
      return { default: withMessageLog(mod.default, 'lens', push(s.logs.phones[phone - 1])) };
    };
    s.sim = await startSimulator({ root: simRoot, app: appUrlPath, location, search: new URLSearchParams(), importModule });
    if (!s.sim.ok) throw new Error(`The Simulator did not start: ${s.sim.error}`);
    for (let i = 1; i < phoneCount; i++) await s.sim.addPhone();
    s.sim.select(0);
    for (const phone of s.sim.phones) s.removeFilters.push(phone.camera.addFilter((frame) => markerFramePicture(s, frame)));
    await until(() => s.sim.phones.every((p) => p.lens.block !== null), 5000, 'the phones to hear which screen they look at');
  } catch (error) {
    await closeSession(s);
    throw error;
  }
  return s;
}

/** Stops the Simulator, the screen page and the relay. */
async function closeSession(s) {
  if (!s) return;
  for (const remove of s.removeFilters) remove();
  s.sim?.stop?.();
  s.screen?.stop?.();
  await s.server?.close();
}

/**
 * A camera frame filter: the screen canvas as the page lays it out (the strip
 * with the Markers in black and white, a gray scene) through the frame's True_Pose.
 */
function markerFramePicture(s, { width, height, truePose }) {
  if (!truePose?.H || !s.screen) return undefined;
  const canvas = s.screen.canvas;
  const parts = String(canvas.dataset.scene ?? '').split(/\s+/).map(Number);
  if (parts.length !== 5 || !parts.every(Number.isFinite)) return undefined;
  const [sceneW, sceneH, scale, offsetX, offsetY] = parts;
  const { size, win, faint } = s.screen.frame;
  const block = s.screen.block;
  const cw = canvas.width;
  const ch = canvas.height;
  const key = JSON.stringify([cw, ch, parts, size, win, faint, block]);
  if (s.picture.key !== key) {
    const pixels = new Uint8Array(cw * ch).fill(OFF_WINDOW_GRAY);
    const toPx = (u, o) => o + scale * u;
    const fill = (x0, y0, x1, y1, value) => {
      for (let y = Math.max(0, Math.round(y0)); y < Math.min(ch, Math.round(y1)); y++) {
        pixels.fill(value, y * cw + Math.max(0, Math.round(x0)), y * cw + Math.min(cw, Math.round(x1)));
      }
    };
    fill(toPx(win[0], offsetX), toPx(win[1], offsetY), toPx(win[0] + win[2], offsetX), toPx(win[1] + win[3], offsetY), PAPER_GRAY);
    fill(offsetX, offsetY, toPx(sceneW, offsetX), toPx(sceneH, offsetY), SCENE_GRAY);
    if (block !== null) {
      for (const m of buildWindowFrame(win, block, size, { faint })) {
        drawMarker(pixels, cw, ch, toPx(m.x, offsetX), toPx(m.y, offsetY), m.size * scale, DICTIONARY[m.id]);
      }
    }
    s.picture = { key, pixels };
  }
  // Canvas pixels -> scene units, then the True_Pose's scene -> picture homography.
  const toScene = [1 / scale, 0, -offsetX / scale, 0, 1 / scale, -offsetY / scale, 0, 0, 1];
  return renderFrame({
    scenePixels: s.picture.pixels, sceneW: cw, sceneH: ch, H: multiply3(truePose.H, toScene), width, height, outside: OUTSIDE_GRAY, samples: 2,
  }).gray;
}

/** One animation frame on the screen page and the Simulator, then the network gets a turn. */
async function step(s) {
  s.screenWin.runFrames(1, s.clock);
  s.simWin.runFrames(1, s.clock);
  s.clock += FRAME_MS;
  await new Promise((resolve) => setImmediate(resolve));
}

async function runFrames(s, n) {
  for (let i = 0; i < n; i++) await step(s);
}

/** Runs frames until no page has received a message for quietMs of real time (at most maxMs). */
async function settle(s, { quietMs = 200, maxMs = 3000 } = {}) {
  const start = Date.now();
  let seen = s.logSeq;
  let changed = Date.now();
  while (Date.now() - start < maxMs) {
    await step(s);
    await sleep(5);
    const now = s.logSeq;
    if (now !== seen) {
      seen = now;
      changed = Date.now();
    } else if (Date.now() - changed >= quietMs) break;
  }
}

/** Where the message logs stand now, for messagesSince. */
const logMark = (s) => ({ seq: s.logSeq, screen: s.logs.screen.total ?? 0, phones: s.logs.phones.map((l) => l.total ?? 0) });

/** What each page received after `mark` (from logMark): how many messages, and the last RECEIVED_SHOWN of them. */
function messagesSince(s, mark) {
  const after = (list, before) => ({ count: (list.total ?? 0) - before, last: list.filter((e) => e.seq > mark.seq).slice(-RECEIVED_SHOWN) });
  const out = { screen: after(s.logs.screen, mark.screen) };
  s.sim.phones.forEach((p, i) => {
    out[`phone${i + 1}`] = after(s.logs.phones[i], mark.phones[i]);
  });
  return out;
}

function phoneSummary(phone) {
  const err = phone.trackingError();
  const view = phone.getView();
  return {
    phone: phone.index + 1,
    status: phone.lens.status,
    trackingErrorPx: err === null ? null : round(err, 3),
    screenNumber: phone.lens.screenNumber,
    view: Object.fromEntries(Object.entries(view).map(([k, v]) => [k, round(v, 3)])),
  };
}

const allTracking = (s) => s.sim.phones.every((p) => p.lens.status === 'tracking' && p.trackingError() !== null);

// ---------- tools ----------

function needSession(state) {
  if (!state.session) throw new Error('No App is open: call open_app first.');
  return state.session;
}

function pickPhone(s, n = 1) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`phone must be 1, 2 or 3, got ${n}`);
  const phone = s.sim.phones[n - 1];
  if (!phone) throw new Error(`Phone ${n} is not open: open_app was called with ${s.sim.phones.length} phone(s).`);
  return phone;
}

function finite(name, value) {
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number, got ${JSON.stringify(value)}`);
  return value;
}

/** Where scene point p shows on the phone's lens canvas, in CSS px; throws while the phone does not track. */
function cssPoint(phone, p, label) {
  const at = phone.lens.sceneToCss({ x: finite(`${label}.x`, p?.x), y: finite(`${label}.y`, p?.y) });
  if (!at) throw new Error(`Phone ${phone.index + 1} has no Homography (status ${phone.lens.status}): it must track the screen to touch it.`);
  return at;
}

function fire(phone, type, id, at, t) {
  phone.lens.canvas.fire(type, {
    type, pointerId: id, clientX: at.x, clientY: at.y, timeStamp: t, pointerType: 'touch', isPrimary: id === 1, button: 0,
    preventDefault() {}, stopPropagation() {},
  });
}

const handlers = {
  async open_app(state, { app, phones = 1 }) {
    if (!Number.isInteger(phones) || phones < 1 || phones > 3) throw new Error(`phones must be 1, 2 or 3, got ${phones}`);
    await handlers.close_app(state);
    state.errors.length = 0;
    const s = await openSession(app, phones, state.errors);
    state.session = s;
    let frames = 0;
    let streak = 0;
    while (frames < OPEN_MAX_FRAMES && streak < 3) {
      await step(s);
      frames++;
      streak = allTracking(s) ? streak + 1 : 0;
    }
    await settle(s, { quietMs: 100, maxMs: 1500 });
    return {
      app: s.app,
      id: s.appId,
      features: s.features,
      featureResults: { screen: featureResults(s.screen.results), phones: s.sim.phones.map((p) => featureResults(p.lens.results)) },
      screenNumber: s.screen.screenNumber,
      tracking: allTracking(s),
      framesRun: frames,
      phones: s.sim.phones.map(phoneSummary),
      ...(state.errors.length ? { consoleErrors: state.errors.slice(-5) } : {}),
    };
  },

  async set_pose(state, input) {
    const s = needSession(state);
    const phone = pickPhone(s, input.phone);
    const view = {};
    for (const [key, [min, max]] of Object.entries(VIEW_LIMITS)) {
      if (input[key] === undefined) continue;
      const v = finite(key, input[key]);
      if (v < min || v > max) throw new Error(`${key} must be within ${min} and ${max}, got ${v}`);
      view[key] = v;
    }
    phone.setView(view);
    await runFrames(s, POSE_FRAMES);
    return phoneSummary(phone);
  },

  async run_frames(state, { n }) {
    const s = needSession(state);
    if (!Number.isInteger(n) || n < 1 || n > MAX_RUN_FRAMES) throw new Error(`n must be an integer from 1 to ${MAX_RUN_FRAMES}, got ${n}`);
    await runFrames(s, n);
    return { framesRun: n, phones: s.sim.phones.map(phoneSummary) };
  },

  async tap(state, { phone: n, x, y }) {
    const s = needSession(state);
    const phone = pickPhone(s, n);
    const at = cssPoint(phone, { x, y }, 'point');
    const mark = logMark(s);
    const t = (s.pointerTime += 1000);
    fire(phone, 'pointerdown', 1, at, t);
    fire(phone, 'pointerup', 1, at, t + 50);
    await settle(s);
    return { phone: phone.index + 1, css: { x: round(at.x, 1), y: round(at.y, 1) }, received: messagesSince(s, mark), ...phoneSummary(phone) };
  },

  async drag(state, { phone: n, from, to }) {
    const s = needSession(state);
    const phone = pickPhone(s, n);
    const a = cssPoint(phone, from, 'from');
    const b = cssPoint(phone, to, 'to');
    const mark = logMark(s);
    let t = (s.pointerTime += 1000);
    fire(phone, 'pointerdown', 1, a, t);
    for (let k = 1; k <= 8; k++) fire(phone, 'pointermove', 1, { x: a.x + ((b.x - a.x) * k) / 8, y: a.y + ((b.y - a.y) * k) / 8 }, (t += 16));
    fire(phone, 'pointerup', 1, b, (t += 16));
    s.pointerTime = t;
    await settle(s);
    return { phone: phone.index + 1, received: messagesSince(s, mark), ...phoneSummary(phone) };
  },

  async pinch(state, { phone: n, x, y, scale }) {
    const s = needSession(state);
    const phone = pickPhone(s, n);
    if (!(finite('scale', scale) > 0 && scale <= 5)) throw new Error(`scale must be above 0 and at most 5, got ${scale}`);
    const c = cssPoint(phone, { x, y }, 'point');
    const mark = logMark(s);
    let t = (s.pointerTime += 1000);
    const fingers = (gap) => [{ x: c.x - gap, y: c.y }, { x: c.x + gap, y: c.y }];
    let [p1, p2] = fingers(FINGER_GAP);
    fire(phone, 'pointerdown', 1, p1, t);
    fire(phone, 'pointerdown', 2, p2, t);
    for (let k = 1; k <= 6; k++) {
      [p1, p2] = fingers(FINGER_GAP * (1 + ((scale - 1) * k) / 6));
      t += 16;
      fire(phone, 'pointermove', 1, p1, t);
      fire(phone, 'pointermove', 2, p2, t);
    }
    fire(phone, 'pointerup', 1, p1, (t += 16));
    fire(phone, 'pointerup', 2, p2, t);
    s.pointerTime = t;
    await settle(s);
    return { phone: phone.index + 1, received: messagesSince(s, mark), ...phoneSummary(phone) };
  },

  async gesture(state, { phone: n, kind }) {
    const s = needSession(state);
    const phone = pickPhone(s, n);
    if (!GESTURES.includes(kind)) throw new Error(`kind must be one of ${GESTURES.join(', ')}, got "${kind}"`);
    const mark = logMark(s);
    phone.gesture(kind);
    for (let i = 0; i < 120 && phone.gestureRunning; i++) await step(s);
    await settle(s);
    return { phone: phone.index + 1, kind, received: messagesSince(s, mark), ...phoneSummary(phone) };
  },

  async status(state, { phone: n } = {}) {
    const s = needSession(state);
    const phones = n === undefined ? s.sim.phones : [pickPhone(s, n)];
    return {
      app: s.app,
      frame: Math.round(s.clock / FRAME_MS),
      screen: {
        screenNumber: s.screen.screenNumber,
        metrics: metricsOf(s.screen.metrics),
        markerFrame: toPlain(s.screen.frame),
        lastMessages: s.logs.screen,
        featureResults: featureResults(s.screen.results),
        features: snapshotFeatures(s.screen.features),
      },
      phones: phones.map((p) => ({
        ...phoneSummary(p),
        lastMessages: s.logs.phones[p.index],
        metrics: metricsOf(p.lens.metrics),
        featureResults: featureResults(p.lens.results),
        features: snapshotFeatures(p.lens.features),
      })),
      consoleErrors: state.errors.slice(-ERRORS_KEPT),
    };
  },

  async close_app(state) {
    const s = state.session;
    state.session = null;
    if (!s) return { closed: false, note: 'No App was open.' };
    await closeSession(s);
    return { closed: true, app: s.app };
  },
};

// ---------- JSON-RPC over stdio ----------

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

/**
 * Starts the server on a line stream. `write(text)` sends one message line;
 * `log(text)` writes a diagnostic line (stderr). `errors` collects the pages'
 * console errors. Resolves when the input ends and the App is closed.
 */
export function startMcpServer({ input, write, log = () => {}, errors = [] }) {
  const state = { session: null, errors };
  let queue = Promise.resolve();
  const send = (msg) => write(`${JSON.stringify(msg)}\n`);

  async function handle(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      if (msg && typeof msg === 'object' && 'id' in msg && !('method' in msg)) return; // a response: this server sends no requests
      send(rpcError(msg?.id ?? null, -32600, 'Invalid Request'));
      return;
    }
    const { id, method, params = {} } = msg;
    const isRequest = id !== undefined && id !== null;
    if (!isRequest) return; // notifications/initialized, notifications/cancelled and others need no answer
    const reply = (result) => send({ jsonrpc: '2.0', id, result: { resultType: 'complete', ...result } });
    switch (method) {
      case 'initialize': {
        const asked = params.protocolVersion;
        const protocolVersion = HANDSHAKE_VERSIONS.includes(asked) ? asked : HANDSHAKE_VERSIONS[0];
        reply({ protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS });
        return;
      }
      case 'server/discover':
        reply({
          supportedVersions: PROTOCOL_VERSIONS, capabilities: { tools: { listChanged: false } },
          _meta: { 'io.modelcontextprotocol/serverInfo': SERVER_INFO }, instructions: INSTRUCTIONS,
        });
        return;
      case 'ping':
        reply({});
        return;
      case 'tools/list':
        // The 2026-07-28 revision asks list results for a cache lifetime and scope. The tools never
        // change while the server runs and are the same for every client, so an hour, public.
        reply({ tools: TOOLS, ttlMs: TOOLS_TTL_MS, cacheScope: 'public' });
        return;
      case 'tools/call': {
        const name = params.name;
        if (!Object.hasOwn(handlers, name)) {
          send(rpcError(id, -32602, `Unknown tool: ${name}`));
          return;
        }
        const started = Date.now();
        try {
          const result = await handlers[name](state, params.arguments ?? {});
          log(`${name} done in ${Date.now() - started} ms`);
          reply({ content: [{ type: 'text', text: JSON.stringify(result) }], isError: false });
        } catch (error) {
          log(`${name} failed: ${error.stack ?? error}`);
          reply({ content: [{ type: 'text', text: `Error: ${error.message ?? error}` }], isError: true });
        }
        return;
      }
      default:
        send(rpcError(id, -32601, `Method not found: ${method}`));
    }
  }

  const lines = createInterface({ input, crlfDelay: Infinity });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send(rpcError(null, -32700, 'Parse error'));
      return;
    }
    // One message at a time: the tools share the open App.
    queue = queue.then(() => handle(msg)).catch((error) => log(`internal error: ${error.stack ?? error}`));
  });
  return new Promise((resolve) => {
    lines.on('close', () => {
      queue.then(() => handlers.close_app(state)).catch((error) => log(`close failed: ${error.stack ?? error}`)).then(resolve);
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const errors = [];
  const log = (text) => process.stderr.write(`[loupe-sim] ${text}\n`);
  // stdout belongs to the protocol: every console call of the pages goes to
  // stderr, and errors and warnings are kept for the status tool.
  for (const level of ['log', 'info', 'debug', 'warn', 'error']) {
    console[level] = (...args) => {
      const text = format(...args);
      process.stderr.write(`[page ${level}] ${text}\n`);
      if (level === 'warn' || level === 'error') {
        errors.push({ level, text: text.length > 500 ? `${text.slice(0, 500)}…` : text });
        if (errors.length > ERRORS_KEPT) errors.shift();
      }
    };
  }
  process.on('uncaughtException', (error) => console.error('Uncaught exception', error));
  process.on('unhandledRejection', (error) => console.error('Unhandled rejection', error));
  // Note where this checkout is, so the loupe power's launcher (power/bin/loupe-sim.mjs), which
  // Kiro starts from the installed power's own folder, can find it.
  try {
    mkdirSync(path.join(homedir(), '.loupe'), { recursive: true });
    writeFileSync(path.join(homedir(), '.loupe', 'checkout'), `${ROOT}
`);
  } catch (error) {
    log(`could not note the checkout: ${error.message}`);
  }
  log(`ready (${PROTOCOL_VERSIONS[0]}, root ${ROOT})`);
  await startMcpServer({ input: process.stdin, write: (text) => process.stdout.write(text), log, errors });
  log('stdin ended, bye');
  // Everything is closed; should a stray handle remain, it must not keep the process alive.
  setTimeout(() => process.exit(0), 2000).unref();
}
