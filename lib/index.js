// Loupe library: the only public entry point.
//
// Apps import everything they use from this file and never from deeper paths.
// Importing this module has no side effects: nothing runs until a page calls in.
// Server-only modules (lib/core/staticfiles.js, lib/core/ws/*) and developer
// tools (tools/) are not exported here.

// Room protocol
export { MESSAGE_LIMIT, LIBRARY_CHANNEL, MESSAGE_TYPES, build, parse, channelOf, acceptForApp, byteLength } from './core/protocol.js';

// App contract, layout and join URL
export { DEFAULT_SCENE, DEFAULT_LOOK, validateApp } from './core/contract.js';
export { fitScene } from './core/layout.js';
export { isValidHttpsUrl, buildJoinUrl } from './core/url.js';

// Geometry and markers
export { solveHomography, mapPoint, unmapPoint, isDegenerate, invert3, multiply3, homogeneousW } from './core/geometry/homography.js';
export { OUTLIER_DEFAULTS, reprojectionError, refineHomography, solveRobustHomography } from './core/geometry/robust.js';
export { DICTIONARY, MARKER_BITS, MIN_DISTANCE, rotate4x4, hamming, bitsToGrid, gridToBits } from './core/markers/dictionary.js';
export { MARKERS_PER_FRAME, BLOCK_COUNT, blockIndexForScreen, blockRange, blockIds, markerSize, buildMarkerFrame, buildWindowFrame, frameGeometry, stripDepth, markerLayout, MARKER_BASE, MARKER_BASE_PROJECTOR, MARKER_MIN_SIDE, MARKER_MAX_SHARE, FAINT_EXTRA } from './core/markers/frame.js';
export { DETECTOR_DEFAULTS, createDetector, detectMarkers, readMarkerCode } from './core/markers/detector.js';

// Lens logic: tracking and gestures
export {
  markerCornerPairs, markersInBlock, isTrackingLost, createFramePairing, affineFromTriangles, applyAffine, layerMesh, meshTriangleAt,
  scaleHomography, HOLD_MS, FILTER_RESET_MS, solveMarkerHomography, createTrackingHold, adaptiveLayerMesh, meshTriangleError,
  layerRegion, layerSourceRect,
} from './core/tracking.js';
export { ONE_EURO_DEFAULTS, createOneEuroFilter, createPointFilter, createHomographyFilter, filterPoints } from './core/smoothing.js';
export { TAP_MAX_MS, TAP_MAX_PX, toScene, createGestureReducer } from './core/gestures.js';

// Reconnect
export { GRACE_MS, PHONE_GRACE_MS, BACKOFF_MIN_MS, BACKOFF_MAX_MS, createBackoff, createRoomClientState } from './core/reconnect.js';

// Network
export { createRoomClient, roomUrl, OUTBOX_LIMIT } from './network/room-client.js';

// Screen page
export { startScreen } from './screen/screen-page.js';
export { buildJoinQr, renderJoinQr } from './screen/join-qr.js';
export { drawMarkerFrame } from './screen/marker-frame.js';

// Lens page
export { startLens } from './lens/lens-page.js';
export { openCamera, createCameraSource, toGray, DETECTION_LONG_SIDE } from './lens/camera.js';
export { attachGestures } from './lens/gesture-input.js';
export { drawLayer } from './lens/layer.js';

// Simulator
export { drawMarker, renderMarkerScene, renderFrame } from './core/sim/render-frame.js';
export { viewHomography, createSimulatedCamera, DEFAULT_VIEW } from './sim/simulated-camera.js';
export { startSimulator } from './sim/simulator-page.js';

// Features: registry, channels and on-demand pure logic. No Feature code is
// imported statically; loadFeatureLogic computes the path at call time.
import { isFeatureName } from './core/features/registry.js';
export { FEATURE_REGISTRY } from './core/features/registry.js';
export { featureChannel } from './core/features/channels.js';

/**
 * Loads the pure logic module `lib/core/features/<name>/index.js` of a Feature.
 * Rejects with an error for a name that is not in FEATURE_REGISTRY.
 */
export async function loadFeatureLogic(name) {
  if (!isFeatureName(name)) throw new Error(`Unknown feature "${name}"`);
  return import(`./core/features/${name}/index.js`);
}

/**
 * Loads the vendored three.js module. A dynamic import, so the library entry
 * never imports three.js statically. The screen page has no `layer3d`, so an
 * App that draws 3D on the screen gets three.js here.
 */
export async function loadThree() {
  return import('./vendor/three/three.module.js');
}

// UI
export { createAudio } from './ui/audio.js';
export { createMount } from './ui/mount.js';
export { loadApp } from './ui/app-loader.js';
export { showError, createStatus } from './ui/panel.js';
