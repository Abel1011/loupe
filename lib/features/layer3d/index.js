// `layer3d`: a 3D layer glued to the screen (Req 8). The Feature loads the
// vendored three.js with a dynamic import, computes the Phone_Pose from the
// Homography in use and draws the App's 3D objects on its own WebGL canvas
// above the camera picture. Objects in front of the screen (z > 0) show across
// the whole view; objects behind it (z < 0) show only through the screen's
// outline, as through a window. While the camera does not see the screen the
// Gyro_Bridge keeps the pose from the rotation sensors (after the player
// pressed the motion button); after 5 seconds the objects hide and the
// "point at the screen" hint shows, and when tracking returns the pose moves
// back to the tracked one within 200 ms. Nothing leaves the phone.
//
// Scene_Space: x right and y down in scene units (the App's scene
// coordinates), z toward the player. A point at z = 0 lands on the 2D layer.
//
// Feature_Api:
//   THREE          the three.js module namespace (r187)
//   scene          the THREE.Scene the App adds its objects to (in Scene_Space)
//   camera         the THREE camera whose matrices follow the Phone_Pose
//   renderer       the THREE.WebGLRenderer, or null without WebGL
//   add(obj), remove(obj)   add an object to the scene or take it out
//   pose()         the Phone_Pose in use, or null: { R, matrix, t, position,
//                  distance, mode, f } (see lib/core/features/layer3d/pose.js)
//   mode           'none' | 'tracked' | 'blend' | 'bridged' | 'expired' | 'no-sensor'
//   visible        whether the 3D objects are drawn now
//   project(p)     where the Scene_Space point { x, y, z } is drawn, in CSS px of the lens, or null
//   focalLength    the Focal_Length in use (Detection_Picture px), or null before the first Homography
//   focalSource    'camera' | 'focalLength' | 'fovDeg' | 'default', or null
//   webgl          false when the browser has no WebGL 2 (nothing is drawn, the App keeps running)
//   state          'off' | 'asking' | 'on' (motion sensors), or 'unavailable' when the
//                  sensors or WebGL are missing
//   motion         the motion sensors alone: 'off' | 'asking' | 'on' | 'unavailable'
//   render()       draws the layer now (it is drawn on every animation frame anyway)
// Options: fovDeg (field of view across the longer side of the camera picture,
// degrees) or focalLength (Detection_Picture px). Without them the camera's
// own Focal_Length is used when it is known (the Simulator gives it), else a
// 68 degree field of view across the longer side.

import { checkOptions, resolveFocalLength, poseFromHomography, projectionFromPose, poseError, createGyroBridge } from '../../core/features/layer3d/index.js';
import { TRUE_POSE_METRICS } from '../../core/sim/true-pose.js';
import { invert3, multiply3 } from '../../core/geometry/homography.js';

const NO_WEBGL = '3D layer is not available: this browser has no WebGL 2, so the 3D objects are not drawn. The rest of the app keeps working.';
const NO_SENSOR = 'The motion sensor is missing, so the 3D objects hide while the camera does not see the screen.';
const SENSOR_OFF = 'Turn on the motion sensor to keep the 3D objects while the camera does not see the screen.';
const HINT = 'Point at the screen to see the 3D objects again';

export async function start(ctx, options = {}) {
  const opts = checkOptions(options ?? {});
  const THREE = await import('../../vendor/three/three.module.js');
  const doc = ctx.document;
  const win = ctx.window;
  const { width: W, height: H } = ctx.scene;

  let stopped = false;
  let generation = 0; // changes on every request and on stop, so a late answer is dropped
  const offs = [];
  let sensorOffs = [];

  const readAngle = () => {
    const a = ctx.sensors.screenAngle?.();
    return a === 90 || a === 180 || a === 270 ? a : 0;
  };
  const bridge = createGyroBridge({ screenAngle: readAngle(), scene: ctx.scene });

  // ---- three.js objects --------------------------------------------------------

  // The App's objects live in Scene_Space (z toward the player); the scene's
  // z scale of -1 turns that into the pose frame (z into the screen).
  const scene = new THREE.Scene();
  scene.scale.set(1, 1, -1);
  const camera = new THREE.PerspectiveCamera();
  camera.matrixAutoUpdate = false;
  camera.matrixWorldAutoUpdate = false;

  // The window: an invisible frame around the screen's outline, drawn first
  // into the depth buffer only, hides whatever lies behind the screen plane
  // outside the outline. Objects in front of the plane pass the depth test.
  const mask = new THREE.Scene();
  const maskMaterial = new THREE.MeshBasicMaterial({ colorWrite: false, side: THREE.DoubleSide });
  const maskGeometries = [];
  const E = 50 * Math.max(W, H);
  for (const [x0, y0, x1, y1] of [[-E, -E, W + E, 0], [-E, H, W + E, H + E], [-E, 0, 0, H], [W, 0, W + E, H]]) {
    const geometry = new THREE.PlaneGeometry(x1 - x0, y1 - y0);
    maskGeometries.push(geometry);
    const plane = new THREE.Mesh(geometry, maskMaterial);
    plane.position.set((x0 + x1) / 2, (y0 + y1) / 2, 0);
    plane.frustumCulled = false;
    mask.add(plane);
  }

  // ---- page parts --------------------------------------------------------------

  const element = doc.createElement('div');
  element.className = 'loupe-layer3d';
  Object.assign(element.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', pointerEvents: 'none' });
  const canvas = doc.createElement('canvas');
  canvas.className = 'loupe-layer3d-canvas';
  Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', pointerEvents: 'none' });
  element.appendChild(canvas);
  const hint = doc.createElement('div');
  hint.className = 'loupe-layer3d-hint';
  hint.setAttribute('role', 'status');
  hint.textContent = HINT;
  hint.hidden = true;
  Object.assign(hint.style, { position: 'absolute', left: '50%', top: '40%', transform: 'translateX(-50%)', padding: '8px 12px', background: 'rgba(0,0,0,0.6)', color: '#fff', borderRadius: '6px' });
  element.appendChild(hint);
  const message = doc.createElement('div');
  message.className = 'loupe-layer3d-message';
  message.setAttribute('role', 'alert');
  message.hidden = true;
  Object.assign(message.style, { position: 'absolute', left: '8px', right: '8px', top: '64px', padding: '6px 10px', background: 'rgba(0,0,0,0.6)', color: '#fff', borderRadius: '6px' });
  element.appendChild(message);
  const webglMessage = doc.createElement('div');
  webglMessage.className = 'loupe-layer3d-webgl';
  webglMessage.setAttribute('role', 'alert');
  webglMessage.hidden = true;
  Object.assign(webglMessage.style, { position: 'absolute', left: '8px', right: '8px', bottom: '8px', padding: '6px 10px', background: 'rgba(0,0,0,0.6)', color: '#fff', borderRadius: '6px' });
  element.appendChild(webglMessage);
  const controls = doc.createElement('div');
  controls.className = 'loupe-layer3d-controls';
  Object.assign(controls.style, { position: 'absolute', left: '8px', top: '8px', pointerEvents: 'auto' });
  element.appendChild(controls);
  const removeElement = ctx.addElement(element);

  // ---- WebGL -------------------------------------------------------------------

  let renderer = null;
  try {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true, depth: true, stencil: false });
    if (!isWebGL(gl)) throw new Error('no WebGL 2');
    renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
  } catch {
    renderer = null;
    webglMessage.textContent = NO_WEBGL;
    webglMessage.hidden = false;
  }

  // ---- the motion sensors --------------------------------------------------------

  function stopSensors() {
    for (const off of sensorOffs) off?.();
    sensorOffs = [];
    bridge.reset();
  }

  // The request runs inside the button press (Req 7.2).
  function request() {
    const mine = ++generation;
    return Promise.resolve(ctx.sensors.requestMotion()).then((answer) => {
      if (stopped || mine !== generation) return false;
      if (answer !== 'granted') {
        throw new Error(answer === 'denied' ? 'permission to use the motion sensors was refused' : 'this phone has no motion sensors');
      }
      stopSensors();
      bridge.setScreenAngle(readAngle());
      sensorOffs = [
        ctx.sensors.onOrientation(ctx.guard((r) => bridge.orientation(r))),
        ctx.sensors.onMotion(ctx.guard((r) => bridge.motion(r))),
        ctx.sensors.onScreenAngle?.(ctx.guard(() => bridge.setScreenAngle(readAngle()))) ?? null,
      ];
      return true;
    });
  }
  const button = ctx.permissionButton({ label: 'Motion for 3D', name: 'Motion sensors', request });
  controls.appendChild(button.element);
  offs.push(button.onChange(() => refresh()));

  // ---- pose ----------------------------------------------------------------------

  let now = 0; // animation-frame time of the current frame (ms)
  let picture = null; // { width, height } of the Detection_Picture of the Homography in use
  let toCss = null; // Detection_Picture px -> lens CSS px of the Homography in use
  let focal = null; // { f, source }
  let display = bridge.pose(0);

  const cameraFocal = (width, height) => {
    // The camera's own Focal_Length when it is known: the Simulated_Camera gives it.
    const tp = ctx.truePose?.();
    return tp && tp.f > 0 && tp.width > 0 ? tp.f * (width / tp.width) : null;
  };
  const focalFor = (width, height) => resolveFocalLength({ width, height, camera: cameraFocal(width, height), ...opts });

  offs.push(ctx.onHomography(({ Hdetection, Hcss, width, height }) => {
    let pose = null;
    if (Hdetection && width > 0 && height > 0) {
      focal = focalFor(width, height);
      pose = poseFromHomography(Hdetection, focal.f, { width, height }, ctx.scene);
      if (pose) {
        picture = { width, height };
        const inv = invert3(Hdetection);
        toCss = Hcss && inv ? multiply3(Hcss, inv) : null;
      }
    }
    bridge.track(pose, now);
    refresh();
    scheduleRender();
  }));

  // Every animation frame: the time, the bridged pose, the hint, and a render
  // once the lens has finished this frame (its homography hook comes later).
  offs.push(ctx.onDrawOverLayer((g, time) => {
    now = time;
    refresh();
    scheduleRender();
  }));

  // Under the Simulator: the pose errors against the True_Pose of each analysed frame.
  offs.push(ctx.onFrame((info) => {
    if (!info.H) return;
    const truth = ctx.truePose?.(info.index);
    if (!truth?.R || !truth.t) return;
    const pose = poseFromHomography(info.H, focalFor(info.width, info.height).f, info, ctx.scene);
    if (!pose) return;
    const e = poseError(pose, truth);
    ctx.metrics.set(TRUE_POSE_METRICS.rotationError, Math.round(e.rotationDeg * 100) / 100, '°');
    ctx.metrics.set(TRUE_POSE_METRICS.positionError, Math.round(e.position * 10000) / 10000, '');
  }));

  function refresh() {
    if (stopped) return;
    display = bridge.pose(now);
    element.setAttribute('data-mode', display.mode);
    hint.hidden = display.mode !== 'expired';
    if (display.mode === 'no-sensor') {
      message.textContent = button.state === 'off' || button.state === 'asking' ? SENSOR_OFF : NO_SENSOR;
      message.hidden = false;
    } else {
      message.hidden = true;
    }
  }

  function projection() {
    if (!display.visible || !display.pose || !picture || !toCss || !focal) return null;
    const { cssW, cssH } = viewSize();
    return projectionFromPose(display.pose, focal.f, { width: picture.width, height: picture.height, cssWidth: cssW, cssHeight: cssH, toCss });
  }

  function viewSize() {
    const cssW = ctx.root?.clientWidth || win?.innerWidth || 1;
    const cssH = ctx.root?.clientHeight || win?.innerHeight || 1;
    return { cssW, cssH, dpr: win?.devicePixelRatio || 1 };
  }

  let size = { w: 0, h: 0, dpr: 0 };
  function render() {
    if (!renderer || stopped) return;
    const { cssW, cssH, dpr } = viewSize();
    if (size.w !== cssW || size.h !== cssH || size.dpr !== dpr) {
      renderer.setPixelRatio(dpr);
      renderer.setSize(cssW, cssH, false);
      size = { w: cssW, h: cssH, dpr };
    }
    renderer.clear();
    const p = projection();
    if (!p) return;
    camera.projectionMatrix.fromArray(p.projection);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.matrixWorld.fromArray(p.viewInverse);
    camera.matrixWorldInverse.fromArray(p.view);
    camera.matrix.copy(camera.matrixWorld);
    renderer.render(mask, camera);
    renderer.render(scene, camera);
  }

  let scheduled = false;
  function scheduleRender() {
    if (!renderer || scheduled || stopped) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      if (!stopped) ctx.guard(render)();
    });
  }

  refresh();

  const api = Object.freeze({
    THREE,
    scene,
    camera,
    renderer,
    add(obj) {
      scene.add(obj);
      return obj;
    },
    remove(obj) {
      scene.remove(obj);
    },
    pose() {
      if (!display.pose) return null;
      return { ...display.pose, mode: display.mode, f: focal?.f ?? null };
    },
    get mode() {
      return display.mode;
    },
    get visible() {
      return display.visible;
    },
    project(point) {
      const p = projection();
      if (!p || !point) return null;
      const out = p.project(point);
      return out ? { x: out.x, y: out.y } : null;
    },
    get focalLength() {
      return focal?.f ?? null;
    },
    get focalSource() {
      return focal?.source ?? null;
    },
    get webgl() {
      return renderer !== null;
    },
    get state() {
      return renderer ? button.state : 'unavailable';
    },
    get motion() {
      return button.state;
    },
    render: () => render(),
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      generation++;
      for (const off of offs) off?.();
      stopSensors();
      button.destroy();
      removeElement?.();
      renderer?.dispose();
      for (const g of maskGeometries) g.dispose();
      maskMaterial.dispose();
    },
  };
}

// A real WebGL 2 context has numeric constants and drawing functions.
function isWebGL(gl) {
  return Boolean(gl) && typeof gl.getParameter === 'function' && typeof gl.drawArrays === 'function' && typeof gl.COLOR_BUFFER_BIT === 'number';
}
