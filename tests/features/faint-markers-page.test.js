// The `faint-markers` Feature through the real Server: a real Screen_Page and
// a real Lens_Page in fake windows, each loading the real Feature module.
//
// What is checked is what a person and an App author see: the colours of the
// Marker squares the screen draws, the error shown for colours that are too
// close, the Feature_Api, and the Detector options the Feature gives the lens
// through its Feature_Context (seen by wrapping the real module's context,
// nothing replaced).
//
// To test a Feature of your own the same way: start the pages with
// startScreen and startLens on one room, run animation frames of the fake
// window by hand, and read the fake canvas's drawing operations.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startScreen, startLens, frameGeometry, DEFAULT_SCENE } from '../../lib/index.js';
import * as faintMarkers from '../../lib/features/faint-markers/index.js';
import faintApp, { faintMarkersApp } from '../apps/faint-markers-app.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

// The outer square of a Marker, in scene units, in the 1600 x 900 window of these pages (faint colours: the deeper strip).
const GEO = frameGeometry({ sceneW: DEFAULT_SCENE.width, sceneH: DEFAULT_SCENE.height, winW: 1600, winH: 900, faint: true });
const SIDE = GEO.size;
// The same window with the regular strip (colours that are rejected leave the Markers black and white).
const PLAIN_SIDE = frameGeometry({ sceneW: DEFAULT_SCENE.width, sceneH: DEFAULT_SCENE.height, winW: 1600, winH: 900 }).size;

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

function page() {
  const { win, doc } = createFakeWindow();
  win.innerWidth = 1600;
  win.innerHeight = 900;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  root.clientWidth = 1600;
  root.clientHeight = 900;
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

/** The Marker squares (the outer dark square of each Marker) the screen drew in `style`. */
const markerSquares = (canvas, style, side = SIDE) => canvas.ops.filter((o) => o.op === 'fillRect' && o.fillStyle === style && o.w === side && o.h === side);

async function openScreen(app) {
  const p = page();
  const screen = await startScreen({ root: p.root, app, location: p.location, search: p.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  const draw = () => {
    screen.canvas.ops.length = 0;
    p.win.runFrames(1, 0);
    return screen.canvas.ops.slice();
  };
  return { p, screen, draw };
}

/** A Lens_Page whose real faint-markers module is started with a context that records detectorOptions.set. */
async function openLens(room, app) {
  const p = page();
  const sets = [];
  const importFeature = async (name) => {
    assert.equal(name, 'faint-markers');
    return {
      start(ctx, options) {
        const set = ctx.detectorOptions.set;
        ctx.detectorOptions.set = (value) => {
          sets.push(value === null ? null : { ...value });
          return set(value);
        };
        return faintMarkers.start(ctx, options);
      },
    };
  };
  const lens = await startLens({ root: p.root, app, room, location: p.location, search: p.search, importFeature });
  assert.equal(lens.ok, true, lens.error);
  return { p, lens, sets };
}

let rooms = 0;
const nextRoom = () => `faint-markers-${process.pid}-${++rooms}`;

// ---- the screen ----------------------------------------------------------------

test('faint-markers: without options the screen draws every Marker in the App background #10141c on #343840, a Faint_Contrast of 36', async () => {
  const { screen, draw } = await openScreen(faintApp);
  try {
    assert.deepEqual(screen.results, [{ name: 'faint-markers', ok: true, error: null }]);
    assert.deepEqual({ ...screen.features['faint-markers'] }, { dark: '#10141c', light: '#343840', contrast: 36 });
    const ops = draw();
    assert.equal(markerSquares({ ops }, '#10141c').length, 24, 'the 24 Markers are in the dark colour');
    assert.equal(markerSquares({ ops }, '#000').length, 0, 'no black Marker is left');
    assert.ok(ops.some((o) => o.op === 'fillRect' && o.fillStyle === '#343840' && o.w < SIDE), 'the 0 bits are in the light colour');
    // The light colour is also the paper: the whole canvas, with the App's background inside the deeper strip.
    const { inner } = GEO;
    assert.ok(ops.some((o) => o.op === 'fillRect' && o.fillStyle === '#343840' && o.x === 0 && o.y === 0 && o.w >= 1600 && o.h >= 900), 'the paper is the light colour');
    assert.ok(ops.some((o) => o.op === 'fillRect' && o.x === inner.x && o.y === inner.y && o.w === inner.w && o.h === inner.h), 'the inside of the strip is the App background');
  } finally {
    screen.stop();
  }
});

test('faint-markers: the screen draws the Markers in the App colours (a Faint_Contrast of 32)', async () => {
  const { screen, draw } = await openScreen(faintMarkersApp({ dark: '#a8a8a8', light: 'rgb(200, 200, 200)' }));
  try {
    assert.equal(screen.results[0].ok, true, screen.results[0].error);
    assert.equal(screen.features['faint-markers'].contrast, 32);
    const ops = draw();
    assert.equal(markerSquares({ ops }, '#a8a8a8').length, 24);
    assert.ok(ops.some((o) => o.op === 'fillRect' && o.fillStyle === 'rgb(200, 200, 200)' && o.w < SIDE));
  } finally {
    screen.stop();
  }
});

test('faint-markers: colours below 32 gray levels are rejected with both colours and the Faint_Contrast named, and the Markers stay black and white', async () => {
  const { screen, draw } = await openScreen(faintMarkersApp({ dark: '#b0b0b0', light: '#c8c8c8' }));
  try {
    const [result] = screen.results;
    assert.equal(result.ok, false);
    for (const part of ['"#b0b0b0"', '"#c8c8c8"', '24 gray levels', 'faint-markers']) {
      assert.ok(result.error.includes(part), `the error names ${part}: ${result.error}`);
    }
    assert.equal(screen.features['faint-markers'].state, 'unavailable');
    const ops = draw();
    assert.equal(markerSquares({ ops }, '#000', PLAIN_SIDE).length, 24, 'the Markers keep their black and white');
  } finally {
    screen.stop();
  }
});

// ---- the lens --------------------------------------------------------------------

test('faint-markers: the lens checks the colours and sets the Detector options, never below 15 and 8, and clears them when it stops', async () => {
  const room = nextRoom();
  const screen = await host(server, room);
  const { lens, sets, p } = await openLens(room, faintApp);
  try {
    assert.deepEqual(lens.results, [{ name: 'faint-markers', ok: true, error: null }]);
    const api = lens.features['faint-markers'];
    assert.equal(api.contrast, 36);
    assert.deepEqual({ ...api.detectorOptions }, { minContrast: 15, minEdgeContrast: 8, offset: 7 });
    assert.equal(sets.length, 1, 'the options are set once, at start');
    assert.deepEqual(sets[0], { minContrast: 15, minEdgeContrast: 8, offset: 7 });
    assert.ok(sets[0].minContrast >= 15 && sets[0].minEdgeContrast >= 8);
  } finally {
    lens.stop();
    await screen.client.close();
  }
  assert.deepEqual(sets.at(-1), null, 'stopping clears the options');
  assert.equal(p.win.pendingFrames, 0, 'no animation frame is scheduled');
  assert.equal(p.win.listenerCount, 0, 'no window listener is left');
  assert.deepEqual(p.root.children, [], 'every element is removed');
});

test('faint-markers: the lens rejects colours below 32 gray levels and sets no Detector options', async () => {
  const room = nextRoom();
  const screen = await host(server, room);
  const { lens, sets } = await openLens(room, faintMarkersApp({ dark: '#000000', light: '#1e1e1e' }));
  try {
    const [result] = lens.results;
    assert.equal(result.ok, false);
    for (const part of ['"#000000"', '"#1e1e1e"', '30 gray levels']) assert.ok(result.error.includes(part), `${part} in ${result.error}`);
    assert.deepEqual(sets, []);
  } finally {
    lens.stop();
    await screen.client.close();
  }
});

// ---- cleanup -----------------------------------------------------------------------

test('faint-markers: stopping the screen leaves nothing behind', async () => {
  const { p, screen } = await openScreen(faintApp);
  screen.stop();
  assert.equal(p.win.pendingFrames, 0);
  assert.equal(p.win.listenerCount, 0);
  assert.deepEqual(p.root.children, []);
});
