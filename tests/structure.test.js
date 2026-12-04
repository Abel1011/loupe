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
  'DEFAULT_SCENE', 'DEFAULT_LOOK', 'validateApp', 'fitScene', 'isValidHttpsUrl', 'buildJoinUrl',
  'solveHomography', 'mapPoint', 'unmapPoint', 'isDegenerate', 'invert3', 'multiply3', 'homogeneousW',
  'OUTLIER_DEFAULTS', 'reprojectionError', 'refineHomography', 'solveRobustHomography', 'DETECTOR_DEFAULTS', 'createDetector',
  'layerSourceRect',
  'HOLD_MS', 'FILTER_RESET_MS', 'solveMarkerHomography', 'createTrackingHold', 'adaptiveLayerMesh', 'meshTriangleError', 'layerRegion',
  'filterPoints', 'createPointFilter', 'OUTBOX_LIMIT',
  'DICTIONARY', 'MARKER_BITS', 'MIN_DISTANCE', 'rotate4x4', 'hamming', 'bitsToGrid', 'gridToBits',
  'MARKERS_PER_FRAME', 'BLOCK_COUNT', 'blockIndexForScreen', 'blockRange', 'blockIds', 'markerSize', 'buildMarkerFrame', 'buildWindowFrame', 'frameGeometry', 'stripDepth', 'markerLayout', 'MARKER_BASE', 'MARKER_BASE_PROJECTOR', 'MARKER_MIN_SIDE', 'MARKER_MAX_SHARE', 'FAINT_EXTRA',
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
  'FEATURE_REGISTRY', 'featureChannel', 'loadFeatureLogic', 'loadThree',
];

const FEATURES_DIR = path.join(ROOT, 'lib', 'features');
const THREE_DIR = path.join(ROOT, 'lib', 'vendor', 'three');
const inside = (file, dir) => file === dir || file.startsWith(dir + path.sep);
const withoutComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

// Relative specifiers of the static imports and re-exports of a module (not dynamic import()).
function staticImports(file) {
  const code = withoutComments(readFileSync(file, 'utf8'));
  const specs = [];
  for (const [, spec] of code.matchAll(/(?:^|[;\s])(?:import|export)\s[^'"();]*?from\s*['"]([^'"]+)['"]/g)) specs.push(spec);
  for (const [, spec] of code.matchAll(/(?:^|[;\s])import\s*['"]([^'"]+)['"]/g)) specs.push(spec);
  return specs.filter((s) => s.startsWith('.')).map((s) => path.resolve(path.dirname(file), s));
}

// Every file reached from `entries` through static imports only.
function staticGraph(entries) {
  const seen = new Set();
  const todo = [...entries];
  while (todo.length) {
    const file = todo.pop();
    if (seen.has(file) || !existsSync(file) || !/\.m?js$/.test(file)) continue;
    seen.add(file);
    todo.push(...staticImports(file));
  }
  return seen;
}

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
  const roles = new Set(['core', 'vendor', 'screen', 'lens', 'network', 'ui', 'sim', 'features']);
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
  const vendorDir = path.join(ROOT, 'lib', 'vendor');
  const vendor = readdirSync(vendorDir);
  for (const name of vendor.filter((n) => /\.(m?js)$/.test(n))) {
    const base = name.replace(/\.(m?js)$/, '');
    assert.ok(vendor.includes(`${base}.LICENSE`), `${name} has its licence next to it`);
  }
  // A vendor sub-folder (for example lib/vendor/three/) keeps the published file
  // names, so one *.LICENSE file in the folder covers its code files.
  for (const sub of vendor.filter((n) => statSync(path.join(vendorDir, n)).isDirectory())) {
    const names = readdirSync(path.join(vendorDir, sub));
    if (!names.some((n) => /\.(m?js)$/.test(n))) continue;
    assert.ok(names.some((n) => n.endsWith('.LICENSE')), `lib/vendor/${sub}/ has a licence file`);
  }
  const copyrightHeaders = [/Copyright \(c\) 2009 Kazuhiko Arase/, /Copyright (?:©\s*)?\d{4}-\d{4},? three\.js authors/i];
  for (const file of filesUnder(path.join(ROOT, 'lib')).filter((f) => !inside(f, vendorDir))) {
    const text = readFileSync(file, 'utf8');
    for (const header of copyrightHeaders) {
      assert.ok(!header.test(text), `${path.relative(ROOT, file)} contains vendored code`);
    }
  }
});

test('Features load only on demand: no static edge from lib/index.js or the pages to lib/features or three.js', () => {
  const pages = ['screen/screen-page.js', 'lens/lens-page.js', 'sim/simulator-page.js'].map((p) => path.join(ROOT, 'lib', p));
  for (const page of pages) assert.ok(existsSync(page), `${path.relative(ROOT, page)} exists`);
  for (const file of staticGraph([path.join(ROOT, 'lib', 'index.js'), ...pages])) {
    assert.ok(!inside(file, FEATURES_DIR), `${path.relative(ROOT, file)} is statically imported`);
    assert.ok(!inside(file, THREE_DIR), `${path.relative(ROOT, file)} is statically imported`);
  }
});

test('loadThree() resolves to the vendored three.js module, on demand', async () => {
  const THREE = await loupe.loadThree();
  assert.equal(typeof THREE.Scene, 'function');
});

test('only the 3D Features import lib/vendor/three', () => {
  // lib/index.js is allowed as one file: loadThree() names three.js in a dynamic import().
  const allowed = [...['layer3d', 'showcase'].map((name) => path.join(FEATURES_DIR, name)), path.join(ROOT, 'lib', 'index.js')];
  const sources = [...filesUnder(path.join(ROOT, 'lib')), ...filesUnder(path.join(ROOT, 'tests', 'apps'))]
    .filter((f) => /\.m?js$/.test(f) && !inside(f, path.join(ROOT, 'lib', 'vendor')));
  for (const file of sources) {
    const code = withoutComments(readFileSync(file, 'utf8'));
    // Static and dynamic specifiers written as string literals.
    for (const [, spec] of code.matchAll(/(?:from\s*|import\s*\(?\s*)['"`]([^'"`]+)['"`]/g)) {
      if (!spec.startsWith('.')) continue;
      if (!inside(path.resolve(path.dirname(file), spec), THREE_DIR)) continue;
      assert.ok(allowed.some((p) => inside(file, p)), `${path.relative(ROOT, file)} imports ${spec}`);
    }
  }
});

test('every folder of lib/features and lib/core/features is a Feature_Name', () => {
  const names = new Set(Object.keys(loupe.FEATURE_REGISTRY));
  for (const dir of [FEATURES_DIR, path.join(ROOT, 'lib', 'core', 'features')]) {
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir)) {
      if (!statSync(path.join(dir, entry)).isDirectory()) continue;
      assert.ok(names.has(entry), `${path.relative(ROOT, path.join(dir, entry))} is not a Feature_Name`);
    }
  }
});
