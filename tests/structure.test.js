// Structure: one public entry point, pure core, and third-party code only in lib/vendor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as loupe from '../lib/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function filesUnder(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...filesUnder(full));
    else out.push(full);
  }
  return out;
}

// What apps and pages may use, as documented in lib/index.js.
const API = [
  'MESSAGE_LIMIT', 'LIBRARY_CHANNEL', 'MESSAGE_TYPES', 'build', 'parse', 'channelOf', 'acceptForApp', 'byteLength',
  'DEFAULT_SCENE', 'validateApp', 'fitScene', 'isValidHttpsUrl', 'buildJoinUrl',
  'solveHomography', 'mapPoint', 'unmapPoint', 'isDegenerate', 'invert3', 'multiply3', 'homogeneousW',
  'OUTLIER_DEFAULTS', 'reprojectionError', 'refineHomography', 'solveRobustHomography', 'DETECTOR_DEFAULTS',
  'HOLD_MS', 'solveMarkerHomography', 'createTrackingHold', 'adaptiveLayerMesh', 'meshTriangleError', 'layerRegion',
  'filterPoints', 'createPointFilter', 'OUTBOX_LIMIT',
  'DICTIONARY', 'MARKER_BITS', 'MIN_DISTANCE', 'rotate4x4', 'hamming', 'bitsToGrid', 'gridToBits',
  'MARKERS_PER_FRAME', 'BLOCK_COUNT', 'blockIndexForScreen', 'blockRange', 'blockIds', 'markerSize', 'buildMarkerFrame',
  'detectMarkers', 'readMarkerCode',
  'markerCornerPairs', 'markersInBlock', 'isTrackingLost', 'createFramePairing', 'affineFromTriangles', 'applyAffine', 'layerMesh', 'meshTriangleAt', 'scaleHomography',
  'ONE_EURO_DEFAULTS', 'createOneEuroFilter', 'createHomographyFilter',
  'TAP_MAX_MS', 'TAP_MAX_PX', 'toScene', 'createGestureReducer',
  'GRACE_MS', 'PHONE_GRACE_MS', 'BACKOFF_MIN_MS', 'BACKOFF_MAX_MS', 'createBackoff', 'createRoomClientState',
  'createRoomClient', 'roomUrl',
  'startScreen', 'buildJoinQr', 'renderJoinQr', 'drawMarkerFrame',
  'startLens', 'openCamera', 'createCameraSource', 'toGray', 'DETECTION_LONG_SIDE', 'attachGestures', 'drawLayer',
  'drawMarker', 'renderMarkerScene', 'renderFrame', 'viewHomography', 'createSimulatedCamera', 'DEFAULT_VIEW', 'startSimulator',
  'createAudio', 'loadApp', 'showError', 'createStatus', 'createMount',
];

test('lib/index.js exports exactly the documented API, and nothing server-only', () => {
  assert.deepEqual(Object.keys(loupe).sort(), [...API].sort());
  for (const name of ['resolveStaticPath', 'computeAcceptValue', 'decodeFrames', 'generateDictionary']) {
    assert.equal(name in loupe, false, `${name} is not public`);
  }
  // Importing the library in Node worked above, so it touched no browser globals at import.
  assert.equal(typeof globalThis.document, 'undefined');
});

test('lib/core is pure: no browser globals and no imports from outside lib/core', () => {
  const browserGlobals = /\b(window|document|navigator|requestAnimationFrame|localStorage|WebSocket)\b/;
  for (const file of filesUnder(path.join(ROOT, 'lib', 'core'))) {
    const text = readFileSync(file, 'utf8');
    const code = text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert.ok(!browserGlobals.test(code), `${path.relative(ROOT, file)} uses a browser global`);
    for (const [, spec] of code.matchAll(/(?:import|export)[^'"]*from\s*['"]([^'"]+)['"]/g)) {
      if (spec.startsWith('node:')) continue;
      const target = path.resolve(path.dirname(file), spec);
      assert.ok(target.startsWith(path.join(ROOT, 'lib', 'core')), `${path.relative(ROOT, file)} imports ${spec}`);
    }
  }
});

test('browser code sits in role folders and apps import only from lib/index.js', () => {
  const roles = new Set(['core', 'vendor', 'screen', 'lens', 'network', 'ui', 'sim']);
  for (const entry of readdirSync(path.join(ROOT, 'lib'))) {
    if (entry === 'index.js') continue;
    assert.ok(roles.has(entry), `unexpected lib/${entry}`);
  }
  for (const file of filesUnder(path.join(ROOT, 'tests', 'apps'))) {
    const code = readFileSync(file, 'utf8');
    for (const [, spec] of code.matchAll(/from\s*['"]([^'"]+)['"]/g)) {
      assert.ok(/lib\/index\.js$/.test(spec), `${path.basename(file)} imports ${spec}`);
    }
  }
});

test('no package dependencies; third-party code only in lib/vendor, each file next to its licence', () => {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
  assert.equal(existsSync(path.join(ROOT, 'node_modules')), false);
  const vendor = readdirSync(path.join(ROOT, 'lib', 'vendor'));
  for (const name of vendor.filter((n) => /\.(m?js)$/.test(n))) {
    const base = name.replace(/\.(m?js)$/, '');
    assert.ok(vendor.includes(`${base}.LICENSE`), `${name} has its licence next to it`);
  }
  for (const file of filesUnder(path.join(ROOT, 'lib')).filter((f) => !f.includes(`${path.sep}vendor${path.sep}`))) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!/Copyright \(c\) 2009 Kazuhiko Arase/.test(text), `${path.relative(ROOT, file)} contains vendored code`);
  }
});
