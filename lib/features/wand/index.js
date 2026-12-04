// The `wand` Feature: a Wii-style pointer. With the wand tool on, the phone
// sends where its view centre points on the screen (the Aim_Point), and the
// screen draws every phone's Wand_Pointer in that phone's colour with a short
// Trail and a short line that turns with the wrist (the roll). Fast swings
// (Flick), fast turns (Wand_Twist) and shaking (Shake) are reported to the App
// on both pages.
//
// The camera calibrates the pointer while it sees the screen. When the
// screen leaves the picture, the Gyro_Bridge carries the pointer on with the
// phone's rotation readings for up to 60 s (the phone turns, it does not
// walk), and the pointer slides over about 0.3 s whenever it switches between
// camera and gyroscope. A pointer outside the scene shows on the screen as an
// arrow at the scene's edge, pointing to where the phone aims. After 1.2 s
// with no pointer, or 3 s on the gyroscope alone, the Touchpad turns on and
// moves the pointer like a laptop touchpad until the player turns it off with
// the pad tool.
//
// Channel "loupe:wand". A phone sends { p: [x, y] | null, g: [gesture], m, r }
// to the screen at up to 30 messages per second, in scene units rounded to
// 0.1; p is null while the phone points at nothing. m is where the pointer
// comes from ('camera' | 'gyro' | 'pad') and r the wrist roll in whole
// degrees, clockwise as the player sees the phone; both come with a pointer.
// A gesture is { kind: 'flick', direction: 'left' | 'right' | 'up' | 'down' },
// { kind: 'twist', direction: 'cw' | 'ccw' } or { kind: 'shake' }.
//
// Options: none.
// Feature_Api on the screen: { onFlick(fn), onTwist(fn), onShake(fn), pointers() }
//   fn({ kind, direction, phoneId, color, x, y }); pointers() gives
//   [{ phoneId, color, x, y, mode, roll, outside, trail: [{ x, y, t }] }] with
//   the Trail of the last 500 ms; outside is true while the pointer lies
//   outside the scene.
// Feature_Api on the lens: { onFlick(fn), onTwist(fn), onShake(fn), myColor(),
//   wandOn(), setWand(on), padOn(), setPad(on), pointer(), pointerMode(), shakeState }
//   fn({ kind, direction, x, y }); pointerMode() is 'camera' | 'gyro' | 'pad' | 'none';
//   shakeState is 'off' | 'asking' | 'on' | 'unavailable'.
//   Without motion readings, Wand_Twist comes from the Homography, shakeState
//   is 'unavailable' and the pointer has no gyroscope.

import { PHONE_COLORS } from '../../core/features/palette.js';
import { TAP_MAX_MS, TAP_MAX_PX } from '../../core/gestures.js';
import {
  createFlickDetector, createTwistDetector, createShakeDetector, createTrail, rollFromHomography,
  touchpadMove, clampToScene, parseWandMessage, edgeArrow, createPointerBridge, cssCamera,
  PAD_AFTER_LOST_MS, PAD_AFTER_GYRO_MS, TRAIL_MS,
} from '../../core/features/wand/index.js';

const FALLBACK_COLOR = PHONE_COLORS[0];
/** Most messages a phone sends per second (Req 10.1, the Feature rate cap). */
export const SEND_PER_SECOND = 30;
const SEND_MS = 1000 / SEND_PER_SECOND;
export const SHAKE_NEEDS_MOTION_MESSAGE = 'Shaking needs the motion sensor';
const KINDS = { flick: 'onFlick', twist: 'onTwist', shake: 'onShake' };

export function start(ctx, options = {}) {
  if (options && Object.keys(options).length) throw new TypeError('wand: this Feature has no options');
  return ctx.page === 'screen' ? startScreen(ctx) : startLens(ctx);
}

function listenerSet(ctx, name) {
  const sets = { flick: new Set(), twist: new Set(), shake: new Set() };
  const add = (kind) => (fn) => {
    if (typeof fn !== 'function') throw new TypeError(`${name}.${KINDS[kind]}: expected a function`);
    const guarded = ctx.guard(fn);
    sets[kind].add(guarded);
    return () => sets[kind].delete(guarded);
  };
  return {
    onFlick: add('flick'),
    onTwist: add('twist'),
    onShake: add('shake'),
    emit(kind, event) {
      for (const fn of [...sets[kind]]) fn(event);
    },
    clear() {
      for (const s of Object.values(sets)) s.clear();
    },
  };
}

const gestureEvent = (g, extra) => ({ kind: g.kind, ...(g.direction ? { direction: g.direction } : {}), ...extra });

// ---- screen -----------------------------------------------------------------

function startScreen(ctx) {
  const pointers = new Map(); // phoneId -> { phoneId, color, x, y, trail }
  const listeners = listenerSet(ctx, 'wand');
  let clock = 0; // the time of the last drawn frame, for the Trails
  const size = Math.max(6, ctx.scene.width / 90);

  const offRoom = ctx.room.on(({ body, from }) => {
    if (!from) return;
    const message = parseWandMessage(body);
    if (!message) return;
    const color = ctx.phoneColor(from) ?? FALLBACK_COLOR;
    if (message.pointer === null) pointers.delete(from);
    else if (message.pointer) {
      let p = pointers.get(from);
      if (!p) {
        p = { phoneId: from, color, x: 0, y: 0, mode: 'camera', roll: 0, trail: createTrail() };
        pointers.set(from, p);
      }
      p.color = color;
      p.x = message.pointer.x;
      p.y = message.pointer.y;
      p.mode = message.mode ?? 'camera';
      p.roll = message.roll ?? 0;
      p.trail.push(clock, p.x, p.y);
    }
    const at = pointers.get(from);
    for (const g of message.gestures) {
      listeners.emit(g.kind, gestureEvent(g, { phoneId: from, color, x: at ? at.x : null, y: at ? at.y : null }));
    }
  });

  const offLeave = ctx.onPhoneLeave((phoneId) => pointers.delete(phoneId));

  const offDraw = ctx.onDrawOverScene((g, time) => {
    if (Number.isFinite(time)) clock = time;
    for (const p of pointers.values()) {
      const arrow = edgeArrow(p, ctx.scene, size);
      g.save?.();
      g.strokeStyle = p.color;
      g.fillStyle = p.color;
      g.lineCap = 'round';
      g.lineJoin = 'round';
      if (arrow) {
        // The phone aims beyond the scene: an arrow at the edge points there.
        g.globalAlpha = 0.85;
        g.beginPath();
        g.moveTo(arrow.points[0].x, arrow.points[0].y);
        g.lineTo(arrow.points[1].x, arrow.points[1].y);
        g.lineTo(arrow.points[2].x, arrow.points[2].y);
        g.closePath?.();
        g.fill();
        g.globalAlpha = 1;
        g.restore?.();
        continue;
      }
      const trail = p.trail.points(clock);
      // The Trail fades out: older segments are thinner and lighter.
      for (let i = 1; i < trail.length; i++) {
        const age = Math.min(1, (clock - trail[i].t) / TRAIL_MS);
        g.globalAlpha = 0.15 + 0.6 * (1 - age);
        g.lineWidth = size * (0.3 + 0.5 * (1 - age));
        g.beginPath();
        g.moveTo(trail[i - 1].x, trail[i - 1].y);
        g.lineTo(trail[i].x, trail[i].y);
        g.stroke();
      }
      g.globalAlpha = 1;
      g.beginPath();
      g.arc(p.x, p.y, size, 0, Math.PI * 2);
      g.fill();
      // The white outline and the short line that turns with the wrist (upright at roll 0).
      const turn = ((p.roll - 90) * Math.PI) / 180;
      g.lineWidth = Math.max(2, size / 4);
      g.strokeStyle = '#fff';
      g.beginPath();
      g.arc(p.x, p.y, size, 0, Math.PI * 2);
      g.moveTo(p.x + Math.cos(turn) * size, p.y + Math.sin(turn) * size);
      g.lineTo(p.x + Math.cos(turn) * size * 1.9, p.y + Math.sin(turn) * size * 1.9);
      g.stroke();
      if (p.mode === 'gyro') {
        // A dashed ring while the gyroscope carries the pointer.
        g.strokeStyle = p.color;
        g.setLineDash?.([size / 2, size / 2]);
        g.beginPath();
        g.arc(p.x, p.y, size * 1.5, 0, Math.PI * 2);
        g.stroke();
        g.setLineDash?.([]);
      }
      g.restore?.();
    }
  });

  const api = Object.freeze({
    onFlick: listeners.onFlick,
    onTwist: listeners.onTwist,
    onShake: listeners.onShake,
    pointers: () => [...pointers.values()].map((p) => ({
      phoneId: p.phoneId, color: p.color, x: p.x, y: p.y, mode: p.mode, roll: p.roll,
      outside: edgeArrow(p, ctx.scene, size) !== null, trail: p.trail.points(clock),
    })),
  });

  return {
    api,
    stop() {
      offRoom();
      offLeave();
      offDraw();
      listeners.clear();
      pointers.clear();
    },
  };
}

// ---- lens -------------------------------------------------------------------

function startLens(ctx) {
  const doc = ctx.document ?? ctx.root?.ownerDocument ?? globalThis.document;
  const scene = ctx.scene;
  const listeners = listenerSet(ctx, 'wand');
  const flick = createFlickDetector({ sceneWidth: scene.width });
  const twist = createTwistDetector();
  const shake = createShakeDetector();
  const realNow = () => globalThis.performance.now();
  const readAngle = () => {
    const a = ctx.sensors?.screenAngle?.();
    return a === 90 || a === 180 || a === 270 ? a : 0;
  };
  const bridge = createPointerBridge({ scene, screenAngle: readAngle() });

  let stopped = false;
  let wand = false;
  let pad = false;
  let shakeState = 'off';
  let offSensors = [];
  let motionTwist = false; // Wand_Twist comes from the motion sensor's rotation rate
  let roll = 0; // integrated rotation about the view axis, degrees
  let lastMotionT = null;
  let gravity = null; // low-pass gravity, when the phone gives no acceleration without it
  let tracking = false;
  let seenAt = null; // frame time the camera last gave the Wand_Pointer (null: not counting)
  let clock = 0; // the time of the last frame, for the rotation readings
  let Hcss = null;
  let pointer = null; // the Wand_Pointer in scene units, or null
  let mode = 'none'; // where the pointer comes from: 'camera' | 'gyro' | 'none' (the Touchpad aside)
  let wrist = 0; // the wrist roll in degrees, clockwise as the player sees the phone
  let pending = []; // gestures not sent yet
  let lastSentFrame = -Infinity;
  let lastSent; // JSON of the last p sent (undefined: nothing sent yet)
  const sentAt = []; // real times of recent sends, so the Feature never meets the rate cap
  let release = null;

  const myColor = () => ctx.phoneColor() ?? FALLBACK_COLOR;
  const viewCentre = () => ({
    x: (ctx.root?.clientWidth || ctx.window?.innerWidth || 0) / 2,
    y: (ctx.root?.clientHeight || ctx.window?.innerHeight || 0) / 2,
  });
  const finitePoint = (p) => (p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null);

  // ---- elements: own colour, Touchpad hint, motion message -----------------
  const badge = doc.createElement('div');
  badge.className = 'loupe-wand-color';
  Object.assign(badge.style, {
    position: 'absolute', left: '12px', top: '12px', padding: '6px 12px', borderRadius: '16px', pointerEvents: 'none',
    color: '#fff', font: '600 14px system-ui, sans-serif', border: '2px solid #fff', display: 'none',
  });
  badge.textContent = 'Your wand';
  const padHint = doc.createElement('div');
  padHint.className = 'loupe-wand-pad';
  Object.assign(padHint.style, {
    position: 'absolute', left: '10%', right: '10%', top: '25%', bottom: '25%', borderRadius: '16px', pointerEvents: 'none',
    border: '2px dashed rgba(255, 255, 255, 0.8)', background: 'rgba(255, 255, 255, 0.08)', color: '#fff',
    font: '600 16px system-ui, sans-serif', display: 'none', alignItems: 'center', justifyContent: 'center',
  });
  padHint.textContent = 'Touchpad: move your finger to move the pointer, tap to tap';
  padHint.hidden = true;
  const message = doc.createElement('div');
  message.className = 'loupe-wand-message';
  message.setAttribute('role', 'status');
  Object.assign(message.style, {
    position: 'absolute', left: '12px', top: '52px', padding: '6px 10px', borderRadius: '8px', pointerEvents: 'none',
    background: 'rgba(0, 0, 0, 0.7)', color: '#fff', font: '600 13px system-ui, sans-serif', display: 'none',
  });
  message.hidden = true;
  const removeElements = [badge, padHint, message].map((el) => ctx.addElement(el));

  const show = (el, on, display = 'block') => {
    el.hidden = !on;
    el.style.display = on ? display : 'none';
  };
  let shownColor = null;
  function showColor() {
    const color = myColor();
    if (color !== shownColor) {
      shownColor = color;
      badge.style.background = color;
      badge.setAttribute('data-color', color);
    }
    show(badge, wand);
  }
  showColor();

  // ---- gestures -------------------------------------------------------------
  function gesture(g) {
    if (!g || !wand) return;
    const at = pointer;
    pending.push(g.direction ? { kind: g.kind, direction: g.direction } : { kind: g.kind });
    if (pending.length > 16) pending = pending.slice(-16);
    listeners.emit(g.kind, gestureEvent(g, { x: at ? at.x : null, y: at ? at.y : null }));
  }

  // ---- motion: Wand_Twist from the rotation rate, Shake from the acceleration,
  // and the rotation for the Gyro_Bridge
  function onMotion(m) {
    if (!m) return;
    bridge.motion(m, clock);
    if (!wand) return;
    const t = m.time;
    if (!Number.isFinite(t)) return;
    const rate = m.rotationRate?.alpha;
    if (Number.isFinite(rate)) {
      if (!motionTwist) {
        motionTwist = true;
        twist.reset();
      }
      const dt = lastMotionT === null ? 0 : t - lastMotionT;
      if (dt > 0 && dt < 200) roll += (rate * dt) / 1000;
      gesture(twist.push({ t, angle: roll }));
    }
    lastMotionT = t;
    let a = m.acceleration;
    if (!a || ![a.x, a.y, a.z].every(Number.isFinite)) {
      const g = m.accelerationIncludingGravity;
      if (!g || ![g.x, g.y, g.z].every(Number.isFinite)) return;
      gravity = gravity ? { x: gravity.x * 0.9 + g.x * 0.1, y: gravity.y * 0.9 + g.y * 0.1, z: gravity.z * 0.9 + g.z * 0.1 } : { ...g };
      a = { x: g.x - gravity.x, y: g.y - gravity.y, z: g.z - gravity.z };
    }
    gesture(shake.push({ t, x: a.x, y: a.y, z: a.z }));
  }

  function motionMissing() {
    shakeState = 'unavailable';
    message.textContent = SHAKE_NEEDS_MOTION_MESSAGE;
    show(message, wand);
  }

  // Called inside the wand tool's press, so the browser sees the player's gesture.
  function askMotion() {
    if (shakeState === 'on' || shakeState === 'asking') return;
    if (typeof ctx.sensors?.requestMotion !== 'function' || typeof ctx.sensors?.onMotion !== 'function') {
      motionMissing();
      return;
    }
    shakeState = 'asking';
    let answer;
    try {
      answer = ctx.sensors.requestMotion();
    } catch {
      motionMissing();
      return;
    }
    Promise.resolve(answer).then(
      ctx.guard((result) => {
        if (stopped) return;
        if (result !== 'granted') {
          motionMissing();
          return;
        }
        shakeState = 'on';
        bridge.setScreenAngle(readAngle());
        offSensors = [
          ctx.sensors.onMotion(ctx.guard(onMotion)),
          ctx.sensors.onOrientation?.(ctx.guard((r) => bridge.orientation(r, clock))) ?? null,
          ctx.sensors.onScreenAngle?.(ctx.guard(() => bridge.setScreenAngle(readAngle()))) ?? null,
        ];
      }),
      ctx.guard(() => {
        if (!stopped) motionMissing();
      }),
    );
  }

  // ---- tools ----------------------------------------------------------------
  const wandTool = ctx.toolSlot({ label: 'Wand', icon: '✦', on: false, onPress: () => setWand(!wand) });
  const padTool = ctx.toolSlot({ label: 'Pad', icon: '▭', on: false, onPress: () => setPad(!pad) });

  function setWand(on) {
    const next = Boolean(on);
    if (stopped || next === wand) return wand;
    wand = next;
    if (wand) askMotion();
    else {
      setPad(false);
      pointer = null;
      flick.reset();
      twist.reset();
      shake.reset();
      pending = [];
    }
    seenAt = null;
    bridge.clearPointer();
    wandTool.update({ on: wand });
    showColor();
    show(message, wand && shakeState === 'unavailable');
    return wand;
  }

  // ---- Touchpad -------------------------------------------------------------
  let touch = null; // { id, start: { x, y, t }, last: { x, y }, moved }
  const claim = {
    predicate: (point) => pad && !touch && point.pointers === 1,
    onDown(point) {
      touch = { id: point.id, start: { x: point.css.x, y: point.css.y, t: point.t }, last: { ...point.css }, moved: 0 };
    },
    onMove(point) {
      if (!touch || point.id !== touch.id) return;
      const dx = point.css.x - touch.last.x;
      const dy = point.css.y - touch.last.y;
      touch.last = { ...point.css };
      touch.moved = Math.max(touch.moved, Math.hypot(point.css.x - touch.start.x, point.css.y - touch.start.y));
      pointer = touchpadMove(pointer ?? { x: scene.width / 2, y: scene.height / 2 }, { dx, dy }, scene);
    },
    onUp(point) {
      if (!touch || point.id !== touch.id) return;
      claim.onMove(point);
      const { start: s, moved } = touch;
      touch = null;
      if (point.phase !== 'up' || !pointer) return;
      if (point.t - s.t <= TAP_MAX_MS && moved < TAP_MAX_PX) {
        ctx.deliverGesture('tap', { x: pointer.x, y: pointer.y, outside: false });
      }
    },
  };

  function setPad(on) {
    const next = Boolean(on);
    if (stopped || next === pad) return pad;
    if (next && !wand) setWand(true);
    pad = next;
    if (pad) {
      pointer = clampToScene(pointer ?? { x: scene.width / 2, y: scene.height / 2 }, scene);
      flick.reset();
      release ??= ctx.inputClaim.grab(claim);
    } else {
      release?.();
      release = null;
      touch = null;
      seenAt = null;
    }
    padTool.update({ on: pad });
    show(padHint, pad, 'flex');
    return pad;
  }

  // ---- each frame: aim, Touchpad timer, sending, drawing ----------------------
  const offTracking = ctx.onTracking((on) => {
    tracking = on;
  });
  // The camera's own Focal_Length when it is known (the Simulator gives it), in Detection_Picture px.
  const cameraFocal = (width) => {
    const tp = ctx.truePose?.();
    return tp && tp.f > 0 && tp.width > 0 ? tp.f * (width / tp.width) : null;
  };
  // Runs after the frame's drawing, with this frame's Homography: each one the
  // camera really saw calibrates the Gyro_Bridge (a held one is an old picture).
  const offHomography = ctx.onHomography((h) => {
    Hcss = h?.Hcss ?? null;
    if (!h?.Hdetection || !Hcss || h.source === 'held') return;
    const camera = cssCamera({ Hdetection: h.Hdetection, Hcss, width: h.width, height: h.height, f: cameraFocal(h.width) });
    if (camera) bridge.calibrate({ H: Hcss, camera }, clock);
  });

  function send(time) {
    const p = pointer ? [Math.round(pointer.x * 10) / 10, Math.round(pointer.y * 10) / 10] : null;
    const key = JSON.stringify(p);
    // While pointing, every send slot carries the Aim_Point; "points at nothing" is sent once.
    if (!p && key === lastSent && !pending.length) return;
    // One send slot every 1/30 s of frame time (half a millisecond of slack for frame jitter).
    if (time < lastSentFrame + SEND_MS - 0.5) return;
    const now = realNow();
    while (sentAt.length && now - sentAt[0] >= 1000) sentAt.shift();
    if (sentAt.length >= SEND_PER_SECOND) return; // wait: the room would drop it
    const body = pending.length ? { p, g: pending } : { p };
    if (p) {
      body.m = pointerMode();
      body.r = Math.round(wrist);
    }
    pending = [];
    lastSent = key;
    lastSentFrame = Math.max(time, lastSentFrame + SEND_MS);
    sentAt.push(now);
    ctx.room.sendToHost(body);
  }

  const pointerMode = () => (pad ? 'pad' : pointer ? mode : 'none');

  const offFrame = ctx.onDrawOverLayer((g, time) => {
    clock = time;
    showColor();
    if (!wand) {
      if (lastSent !== undefined && lastSent !== 'null') send(time); // tells the screen the pointer is gone
      return;
    }
    const centre = viewCentre();
    const aimed = bridge.update(finitePoint(ctx.toScene(centre)), centre, time);
    mode = aimed.mode;
    const turned = aimed.H ? rollFromHomography(aimed.H, scene) : null;
    if (turned !== null) wrist = -turned; // the scene turns one way in the view, the wrist the other

    // The Touchpad turns on after PAD_AFTER_LOST_MS with no pointer, or
    // PAD_AFTER_GYRO_MS on the gyroscope alone, since the camera last gave it.
    if (tracking && mode === 'camera') seenAt = time;
    else seenAt ??= time;
    const away = time - seenAt;
    if (!pad && (away >= PAD_AFTER_GYRO_MS || (mode === 'none' && away >= PAD_AFTER_LOST_MS))) setPad(true);

    if (!pad) {
      pointer = aimed.pointer;
      if (pointer) gesture(flick.push({ t: time, x: pointer.x, y: pointer.y }));
      else flick.reset();
    }
    if (!motionTwist) {
      const angle = tracking && Hcss ? rollFromHomography(Hcss, scene) : null;
      if (angle === null) twist.reset();
      else gesture(twist.push({ t: time, angle }));
    }
    send(time);
    drawLens(g);
  });

  function drawLens(g) {
    const color = myColor();
    g.save?.();
    g.strokeStyle = color;
    g.lineWidth = 3;
    if (!pad) {
      // The crosshair at the view centre: what the wand points at, dashed while the gyroscope carries it.
      const c = viewCentre();
      g.setLineDash?.(pointerMode() === 'gyro' ? [6, 6] : []);
      g.beginPath();
      g.arc(c.x, c.y, 14, 0, Math.PI * 2);
      g.moveTo(c.x - 24, c.y);
      g.lineTo(c.x + 24, c.y);
      g.moveTo(c.x, c.y - 24);
      g.lineTo(c.x, c.y + 24);
      g.stroke();
    } else if (pointer) {
      const c = finitePoint(ctx.toCss(pointer));
      if (c) {
        g.fillStyle = color;
        g.beginPath();
        g.arc(c.x, c.y, 10, 0, Math.PI * 2);
        g.fill();
      }
    }
    g.restore?.();
  }

  const api = Object.freeze({
    onFlick: listeners.onFlick,
    onTwist: listeners.onTwist,
    onShake: listeners.onShake,
    myColor,
    wandOn: () => wand,
    setWand,
    padOn: () => pad,
    setPad,
    pointer: () => (pointer ? { ...pointer } : null),
    pointerMode,
    get shakeState() {
      return shakeState;
    },
  });

  return {
    api,
    stop() {
      if (stopped) return;
      stopped = true;
      for (const off of offSensors) off?.();
      offSensors = [];
      bridge.reset();
      release?.();
      release = null;
      offTracking();
      offHomography();
      offFrame();
      wandTool();
      padTool();
      for (const remove of removeElements) remove();
      listeners.clear();
      pending = [];
    },
  };
}
