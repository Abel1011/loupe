// Museum Lens: a shelf with a Greek amphora, the Rosetta Stone and an Inca khipu.
//
// The big screen paints the shelf in English, with each object as a real 3D
// render, and lists the languages being read. A phone sees the shelf as a lit
// 3D case behind the glass (layer3d), takes an object out with showcase (tap,
// drag, or aim and press the big button), reads its card in its own language
// (language), and puts it back with the same big button. While it holds one,
// the other two fade on that phone only.
//
// Content only: the camera, the homography, the room and the touches are the
// library's. This module imports only lib/index.js and its own files, and
// importing it starts nothing.

import { loadThree } from '../../lib/index.js';
import {
  OBJECT_IDS, OBJECT_COLOURS, OBJECT_PLACES, KHIPU_TABLE, FADE_OPACITY, HINTS, PUT_BACK_MESSAGES, LANGUAGE_NAMES,
  cardFor, fadeState, languageOrEnglish, createHolderBook, takeOut, returnObject, release, holderOf,
  plateWidth, cardWidth, actionLabel, isActionEnabled,
} from './logic.js';
import { buildAmphora, buildRosetta, buildKhipu, buildCase } from './models.js';

const SCENE = { width: 1600, height: 900 };
const BOARD_TOP = 660;
const PLATE_LINE = BOARD_TOP + 26;
const REST_Z = -330;
const SANS = 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const SERIF = 'Georgia, "Times New Roman", serif';
const SPIN = 0.35; // rad/s of the renders on the screen
const RENDER_SIDE = 2 * 900 * Math.tan((15 * Math.PI) / 180); // about 482 scene units
const BRASS = '#c9a25a';

const BUILDERS = {
  amphora: (THREE, doc) => buildAmphora(THREE, doc),
  rosetta: (THREE, doc) => buildRosetta(THREE, doc),
  khipu: (THREE, doc) => buildKhipu(THREE, KHIPU_TABLE, doc),
};

// ---- drawing helpers shared by both pages -----------------------------------------

function roundRect(g, x, y, w, h, r) {
  const k = Math.min(r, w / 2, h / 2);
  g.beginPath();
  g.moveTo(x + k, y);
  g.arcTo(x + w, y, x + w, y + h, k);
  g.arcTo(x + w, y + h, x, y + h, k);
  g.arcTo(x, y + h, x, y, k);
  g.arcTo(x, y, x + w, y, k);
  g.closePath();
}

/** A brass plate centred on (cx, cy): the line the plate hangs from. */
function drawPlate(g, text, cx, cy) {
  g.font = `bold 15px ${SERIF}`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const w = plateWidth(g.measureText(text).width);
  roundRect(g, cx - w / 2, cy - 15, w, 26, 4);
  g.fillStyle = BRASS;
  g.fill();
  g.fillStyle = '#2a1a08';
  g.fillText(text, cx, cy + 4);
}

const plateText = (id, language) => {
  const card = cardFor(id, language);
  return `${card.name} · ${card.date}`;
};

/** A rounded pill of text, `top` below the top of the view, centred on `cx`; a long text shrinks to fit the view. */
function drawPill(g, text, cx, top, { height = 38, size = 18, weight = 'bold', fill = 'rgba(0,0,0,.6)', color = '#ffe6c2' } = {}) {
  g.font = `${weight} ${size}px ${SANS}`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const room = 2 * cx - 24; // the view's width less a 12 px margin on each side
  const natural = g.measureText(text).width + 32;
  if (natural > room && room > 0) g.font = `${weight} ${Math.max(11, Math.floor((size * (room - 32)) / (natural - 32)))}px ${SANS}`;
  const w = Math.min(natural, Math.max(room, 0)) || natural;
  roundRect(g, cx - w / 2, top, w, height, height / 2);
  g.fillStyle = fill;
  g.fill();
  g.fillStyle = color;
  g.fillText(text, cx, top + 25);
}

const lensLanguage = (api) => {
  const feature = api.features?.language;
  return languageOrEnglish(typeof feature?.language === 'function' ? feature.language() : 'en');
};

// ---- the screen -------------------------------------------------------------------

const screenStates = new WeakMap();

function screenSetup(api) {
  const st = { book: createHolderBook(), three: null, loading: false, failed: false, lastTime: null, off: null };
  screenStates.set(api, st);
  const showcase = api.features?.showcase;
  if (showcase && typeof showcase.onChange === 'function') {
    st.off = showcase.onChange((record) => {
      if (!OBJECT_IDS.includes(record.id)) return;
      const holder = holderOf(st.book, record.id);
      if (record.state === 'held') st.book = takeOut(st.book, record.phoneId, record.id);
      else if (holder !== null) st.book = record.state === 'rest' ? returnObject(st.book, holder, record.id) : release(st.book, holder);
    });
  }
}

function isWebGL(gl) {
  return Boolean(gl) && typeof gl.getParameter === 'function' && typeof gl.drawArrays === 'function' && typeof gl.COLOR_BUFFER_BIT === 'number';
}

/** Starts three.js on the screen once, without waiting: later frames find it ready or failed. */
function ensureThree(st, g) {
  if (st.three || st.loading || st.failed) return;
  st.loading = true;
  const doc = g.canvas?.ownerDocument ?? globalThis.document;
  loadThree()
    .then((THREE) => {
      const canvas = doc.createElement('canvas');
      canvas.width = canvas.height = 360;
      const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true });
      if (!isWebGL(gl)) throw new Error('no WebGL 2');
      const renderer = new THREE.WebGLRenderer({ canvas, context: gl, alpha: true, antialias: true });
      renderer.setPixelRatio(1);
      renderer.setSize(360, 360, false);
      renderer.setClearColor(0x000000, 0);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      const scene = new THREE.Scene();
      scene.add(new THREE.HemisphereLight(0xfff0dd, 0x2a1810, 1.5));
      const sun = new THREE.DirectionalLight(0xffffff, 2.2);
      sun.position.set(-400, 500, 800);
      scene.add(sun);
      const camera = new THREE.PerspectiveCamera(30, 1, 10, 4000);
      camera.position.set(0, 0, 900);
      camera.lookAt(0, 0, 0);
      const objects = {};
      for (const id of OBJECT_IDS) {
        const group = BUILDERS[id](THREE, doc);
        group.visible = false;
        group.rotation.y = Math.random() * Math.PI * 2;
        scene.add(group);
        objects[id] = group;
      }
      st.three = { renderer, scene, camera, objects };
    })
    .catch(() => { st.failed = true; })
    .finally(() => { st.loading = false; });
}

function paintBackground(g) {
  const { width: W } = SCENE;
  const sky = g.createLinearGradient(0, 0, 0, SCENE.height);
  sky.addColorStop(0, '#1f4650');
  sky.addColorStop(1, '#0b1c21');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, SCENE.height);
  g.strokeStyle = 'rgba(190,230,235,.06)';
  g.lineWidth = 2;
  g.beginPath();
  for (let y = 0; y < SCENE.height; y += 48) {
    for (let x = 0; x < W; x += 48) {
      g.moveTo(x + 36, y + 24);
      g.arc(x + 24, y + 24, 12, 0, Math.PI * 2);
    }
  }
  g.stroke();
  const glow = g.createLinearGradient(0, BOARD_TOP - 330, 0, BOARD_TOP);
  glow.addColorStop(0, 'rgba(255,200,140,0)');
  glow.addColorStop(1, 'rgba(255,200,140,.12)');
  g.fillStyle = glow;
  g.fillRect(0, BOARD_TOP - 330, W, 330);
  g.fillStyle = '#7a4c2c';
  g.fillRect(0, BOARD_TOP, W, 10);
  g.fillStyle = '#5a3520';
  g.fillRect(0, BOARD_TOP + 10, W, 26);
  g.fillStyle = 'rgba(0,0,0,.35)';
  g.fillRect(0, BOARD_TOP + 36, W, 8);
}

function paintTitle(g) {
  g.font = `bold 15px ${SANS}`;
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#e8c88a';
  g.fillText('LOUPE · MUSEUM', 800, 34);
}

/** "Being read in: English · Español ×2", right edge at x 1580. */
function paintLanguages(g, api) {
  const feature = api.features?.language;
  const list = typeof feature?.languages === 'function' ? feature.languages().filter((l) => l.phones > 0) : [];
  if (!list.length) return;
  const names = list.map((l) => `${LANGUAGE_NAMES[l.code] ?? l.label ?? l.code}${l.phones >= 2 ? ` ×${l.phones}` : ''}`);
  const text = `Being read in: ${names.join(' · ')}`;
  g.font = `600 17px ${SANS}`;
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  const w = g.measureText(text).width + 28;
  roundRect(g, 1580 - w, 16, w, 33, 16.5);
  g.fillStyle = 'rgba(8,20,24,.78)';
  g.fill();
  g.fillStyle = '#ffe6c2';
  g.fillText(text, 1580 - w + 14, 38);
}

function paintSteps(g) {
  roundRect(g, 230, 846, 1140, 50, 17);
  g.fillStyle = 'rgba(0,0,0,.6)';
  g.fill();
  g.textAlign = 'center';
  g.font = `600 16px ${SANS}`;
  g.fillStyle = '#dfefff';
  g.fillText('Tap an object on your phone: it comes out with its card · pinch: size · two fingers: spin · ↩ Back puts it back', 800, 866);
  g.font = `500 14px ${SANS}`;
  g.fillStyle = '#9fc4e0';
  g.fillText('Every phone reads the museum in its own language: EN · ES · PT · FR', 800, 886);
}

function paintTakenOut(g, id, colour) {
  const { x, y } = OBJECT_PLACES[id];
  g.save();
  g.strokeStyle = colour ?? '#ffffff';
  g.lineWidth = 2;
  g.setLineDash([8, 8]);
  g.beginPath();
  g.arc(x, y, 100, 0, Math.PI * 2);
  g.stroke();
  g.restore();
  g.font = `600 17px ${SANS}`;
  g.textAlign = 'center';
  g.fillStyle = '#ffe6c2';
  g.fillText('Taken out', x, y + 6);
}

function paintSpill(g, record) {
  const t = record.transform;
  if (!t?.position || !OBJECT_COLOURS[record.id]) return;
  const k = Math.min(1, Math.max(0, 1 - Math.max(0, t.position.z) / 2600));
  const radius = 120 + 200 * (1 - k);
  const colour = OBJECT_COLOURS[record.id];
  const alpha = (40 + 110 * k) / 255;
  const r = parseInt(colour.slice(1, 3), 16);
  const gr = parseInt(colour.slice(3, 5), 16);
  const b = parseInt(colour.slice(5, 7), 16);
  const spill = g.createRadialGradient(t.position.x, t.position.y, 0, t.position.x, t.position.y, radius);
  spill.addColorStop(0, `rgba(${r},${gr},${b},${alpha})`);
  spill.addColorStop(1, `rgba(${r},${gr},${b},0)`);
  g.fillStyle = spill;
  g.fillRect(t.position.x - radius, t.position.y - radius, radius * 2, radius * 2);
}

function screenDraw(g, api, time) {
  const st = screenStates.get(api);
  if (!st) return;
  paintBackground(g);
  paintTitle(g);
  ensureThree(st, g);
  const dt = st.lastTime === null ? 0 : Math.min(0.1, Math.max(0, (time - st.lastTime) / 1000));
  st.lastTime = time;

  for (const id of OBJECT_IDS) {
    const { x, y, radius } = OBJECT_PLACES[id];
    const holder = holderOf(st.book, id);
    if (holder !== null) {
      paintTakenOut(g, id, api.phoneColor?.(holder));
      continue;
    }
    if (st.three) {
      const { renderer, scene, camera, objects } = st.three;
      const group = objects[id];
      group.rotation.y += SPIN * dt;
      for (const other of OBJECT_IDS) objects[other].visible = other === id;
      renderer.render(scene, camera);
      g.drawImage(renderer.domElement, x - RENDER_SIDE / 2, y - RENDER_SIDE / 2, RENDER_SIDE, RENDER_SIDE);
    } else {
      // Until three.js is ready (or when it cannot start): a silhouette in the object's colour.
      g.fillStyle = OBJECT_COLOURS[id];
      g.globalAlpha = 0.45;
      g.beginPath();
      g.arc(x, y, radius * 0.8, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 1;
    }
  }
  for (const id of OBJECT_IDS) drawPlate(g, plateText(id, 'en'), OBJECT_PLACES[id].x, PLATE_LINE);
  const showcase = api.features?.showcase;
  if (showcase && typeof showcase.objects === 'function') {
    for (const record of showcase.objects()) if (record.state === 'held') paintSpill(g, record);
  }
  paintLanguages(g, api);
  paintSteps(g);
}

// ---- the lens ---------------------------------------------------------------------

const lensStates = new WeakMap();
const MISSING_3D = '3D is not available on this phone';
const POINT_AT_SCREEN = 'Point at the screen to see your object again';
const FADE_EASE = 0.2;
const GLOW_OPACITY = 0.55;

function radialTexture(THREE, doc) {
  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Every material of the object, with its own opacity, so a fade can scale it and undo it. */
function collectMaterials(root) {
  const found = new Map();
  root.traverse((node) => {
    for (const material of [node.material].flat()) {
      if (material && !found.has(material)) found.set(material, { material, opacity: material.opacity, transparent: material.transparent });
    }
  });
  return [...found.values()];
}

function lensSetup(api) {
  const doc = api.document;
  const win = doc.defaultView;
  const overlay = doc.createElement('canvas');
  Object.assign(overlay.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', pointerEvents: 'none' });
  api.addElement(overlay);
  const st = {
    api, doc, win, overlay, ctx: overlay.getContext('2d'), viewW: 0, viewH: 0, dpr: 1,
    layer: api.features?.layer3d ?? null, showcase: api.features?.showcase ?? null,
    ready: false, problem: null, objects: {}, held: null, aimed: null, aimedTaken: false,
    label: null, removeButton: null, lastTime: null, message: null, flash: null, stopped: false, offs: [],
  };
  lensStates.set(api, st);

  const THREE = st.layer?.THREE;
  if (!THREE || !st.showcase || typeof st.showcase.add !== 'function') {
    st.problem = MISSING_3D;
  } else {
    if (st.layer.webgl === false || st.layer.state === 'unavailable') st.problem = MISSING_3D;
    st.layer.add(buildCase(THREE, doc));
    const glowTexture = radialTexture(THREE, doc);
    for (const id of OBJECT_IDS) {
      const place = OBJECT_PLACES[id];
      // The models are y up; Scene_Space is y down, so a mirror in y stands them upright and faces them to the player.
      const flip = new THREE.Group();
      flip.scale.set(1, -1, 1);
      flip.add(BUILDERS[id](THREE, doc));
      const group = new THREE.Group();
      group.add(flip);
      const materials = collectMaterials(group);
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture, color: OBJECT_COLOURS[id], blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0,
      }));
      sprite.visible = false;
      sprite.renderOrder = 10;
      // An empty box: showcase sizes its touch area from the group's box, and the glow must not widen it.
      sprite.geometry = sprite.geometry.clone();
      sprite.geometry.boundingBox = new THREE.Box3();
      group.add(sprite);
      st.showcase.add(id, group, { x: place.x, y: place.y, z: REST_Z });
      // The soft shadow on the board line under the object while it is out (Requirement 6.7).
      const shadow = new THREE.Mesh(
        new THREE.CircleGeometry(place.radius * 0.8, 40),
        new THREE.MeshBasicMaterial({ map: glowTexture, color: 0x000000, transparent: true, opacity: 0, depthWrite: false }),
      );
      shadow.rotation.x = Math.PI / 2;
      shadow.visible = false;
      st.layer.add(shadow);
      st.objects[id] = { id, group, sprite, shadow, materials, fade: 1, glow: 0, place };
    }
    st.ready = true;
    const language = api.features?.language;
    if (language && typeof language.onChange === 'function') {
      st.offs.push(language.onChange((code) => {
        st.flash = { text: LANGUAGE_NAMES[languageOrEnglish(code)], until: (st.lastTime ?? 0) + 1000 };
      }));
    }
  }

  const tick = (time) => {
    if (st.stopped) return;
    if (!overlay.parentNode) {
      stopLens(st);
      return;
    }
    frame(st, time);
    paintOverlay(st, time);
    st.raf = win.requestAnimationFrame(tick);
  };
  if (typeof win?.requestAnimationFrame === 'function') st.raf = win.requestAnimationFrame(tick);
}

function stopLens(st) {
  st.stopped = true;
  for (const off of st.offs) off?.();
  st.removeButton?.();
  st.removeButton = null;
}

function sizeOverlay(st) {
  const parent = st.overlay.parentNode;
  st.viewW = parent?.clientWidth || st.win?.innerWidth || 0;
  st.viewH = parent?.clientHeight || st.win?.innerHeight || 0;
  st.dpr = st.win?.devicePixelRatio || 1;
  const w = Math.round(st.viewW * st.dpr);
  const h = Math.round(st.viewH * st.dpr);
  if (st.overlay.width !== w) st.overlay.width = w;
  if (st.overlay.height !== h) st.overlay.height = h;
}

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function applyFade(entry, k) {
  for (const m of entry.materials) {
    m.material.opacity = m.opacity * k;
    const transparent = k < 1 || m.transparent;
    if (m.material.transparent !== transparent) {
      m.material.transparent = transparent;
      m.material.needsUpdate = true;
    }
  }
}

/** The state of the objects for this frame: fade, glow, the aimed object and the big button. */
function frame(st, time) {
  if (st.stopped || time === st.lastTime) return;
  st.lastTime = time;
  sizeOverlay(st);
  const { api, layer, showcase } = st;
  if (!st.ready) return;
  st.held = showcase.holding();
  const faded = fadeState(st.held);

  for (const id of OBJECT_IDS) {
    const entry = st.objects[id];
    // A holder who left leaves a dropped object: it goes back to its place on the shelf for everyone.
    if (showcase.stateOf(id) === 'dropped') {
      entry.group.position.set(entry.place.x, entry.place.y, REST_Z);
      entry.group.quaternion.set(0, 0, 0, 1);
      entry.group.scale.set(1, 1, 1);
      entry.group.visible = true;
    }
    // The shadow follows the held object on the board line, fainter the higher it rises.
    const out = showcase.stateOf(id) === 'held';
    const rise = BOARD_TOP - entry.group.position.y;
    const shade = out ? 0.55 * Math.max(0, Math.min(1, 1 - (rise - 150) / 600)) : 0;
    entry.shadow.visible = shade > 0.01;
    entry.shadow.material.opacity = shade;
    if (out) entry.shadow.position.set(entry.group.position.x, BOARD_TOP - 1, entry.group.position.z);
    const target = faded[id] ? FADE_OPACITY : 1;
    if (entry.fade !== target) {
      entry.fade += (target - entry.fade) * FADE_EASE;
      if (Math.abs(target - entry.fade) < 0.01) entry.fade = target;
      applyFade(entry, entry.fade);
    }
  }

  // Which object is under the reticle: the nearest one the player could take, within its drawn size.
  st.aimed = null;
  st.aimedTaken = false;
  if (st.held === null && api.tracking()) {
    const centre = { x: st.viewW / 2, y: st.viewH / 2 };
    let best = Infinity;
    for (const id of OBJECT_IDS) {
      const entry = st.objects[id];
      const state = showcase.stateOf(id);
      // An object in another phone's hand is hidden here: aim at its empty place on the shelf,
      // where the screen shows "Taken out".
      const p = state === 'taken' ? { x: entry.place.x, y: entry.place.y, z: REST_Z } : entry.group.position;
      const scale = state === 'taken' ? 1 : entry.group.scale.x;
      const at = layer.project({ x: p.x, y: p.y, z: p.z });
      if (!at) continue;
      const edge = layer.project({ x: p.x + entry.place.radius * scale, y: p.y, z: p.z });
      const reach = Math.max(36, edge ? dist(at, edge) : 0);
      const d = dist(at, centre);
      if (d > reach || d >= best) continue;
      // The nearest object under the reticle; one in another phone's hand makes the button read "In use".
      best = d;
      st.aimed = id;
      st.aimedTaken = state === 'taken';
    }
  }

  for (const id of OBJECT_IDS) {
    const entry = st.objects[id];
    const target = id === st.aimed || id === st.held ? GLOW_OPACITY : 0;
    if (entry.glow !== target) {
      entry.glow += (target - entry.glow) * FADE_EASE;
      if (Math.abs(target - entry.glow) < 0.01) entry.glow = target;
    }
    entry.sprite.material.opacity = entry.glow;
    entry.sprite.visible = entry.glow > 0.01;
    // The glow keeps its size when the held object is enlarged.
    entry.sprite.scale.setScalar((3.2 * entry.place.radius) / (entry.group.scale.x || 1));
  }

  setButton(st, actionLabel({ tracking: api.tracking(), aimed: st.aimed, aimedTaken: st.aimedTaken, heldId: st.held }));
}

/** The slot has no update and no disabled state, so a new label means a new slot. */
function setButton(st, label) {
  if (label === st.label) return;
  st.label = label;
  st.removeButton?.();
  const enabled = isActionEnabled(label);
  st.removeButton = st.api.buttonSlot({
    label,
    icon: label === 'Back' ? '↩' : undefined,
    size: 'big',
    color: enabled ? BRASS : '#59646b',
    onPress: () => {
      // Read at press time: the state may have moved since the slot was made.
      if (st.label === 'Pull out' && st.aimed !== null) st.showcase.ask(st.aimed);
      else if (st.label === 'Back') st.showcase.giveBack();
    },
  });
}

function wrap(ctx, text, width) {
  const lines = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function paintReticle(ctx, x, y, colour) {
  const path = () => {
    ctx.beginPath();
    ctx.arc(x, y, 16, 0, Math.PI * 2);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(x + dx * 22, y + dy * 22);
      ctx.lineTo(x + dx * 34, y + dy * 34);
    }
    ctx.moveTo(x + 2.5, y);
    ctx.arc(x, y, 2.5, 0, Math.PI * 2);
  };
  ctx.lineCap = 'round';
  path();
  ctx.strokeStyle = 'rgba(0,0,0,.55)';
  ctx.lineWidth = 4;
  ctx.stroke();
  path();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x, y, 2.5, 0, Math.PI * 2);
  ctx.fillStyle = colour;
  ctx.fill();
}

function paintCard(st, ctx, id, language) {
  const card = cardFor(id, language);
  const colour = OBJECT_COLOURS[id];
  const { viewW, viewH } = st;
  const landscape = viewW > viewH;
  const w = landscape ? cardWidth(viewW) : viewW - 140;
  ctx.font = `400 17px ${SANS}`;
  const lines = wrap(ctx, card.text, w - 28);
  const h = 94 + 23 * lines.length;
  const x = landscape ? viewW - w - 18 : 12;
  const y = landscape ? Math.max(70, viewH / 2 - h / 2) : viewH - 22 - h;
  // The thin line from the view centre to the card.
  ctx.save();
  ctx.globalAlpha = 0.7;
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(viewW / 2, viewH / 2);
  if (landscape) ctx.lineTo(x, y + h / 2);
  else ctx.lineTo(viewW / 2 - 40, y);
  ctx.stroke();
  ctx.restore();
  roundRect(ctx, x, y, w, h, 14);
  ctx.fillStyle = 'rgba(14,8,6,.86)';
  ctx.fill();
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `bold 25px ${SERIF}`;
  ctx.fillStyle = '#ffe6c2';
  ctx.fillText(card.name, x + 14, y + 36);
  ctx.font = `600 16px ${SANS}`;
  ctx.fillStyle = '#d9b98a';
  ctx.fillText(card.date, x + 14, y + 60);
  ctx.font = `400 17px ${SANS}`;
  ctx.fillStyle = '#f2e9dc';
  lines.forEach((line, i) => ctx.fillText(line, x + 14, y + 90 + 23 * i));
}

function paintOverlay(st, time) {
  const { api, ctx, dpr, viewW, viewH } = st;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, st.overlay.width, st.overlay.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!st.ready) {
    drawPill(ctx, st.problem ?? MISSING_3D, viewW / 2, 108);
    return;
  }
  const language = lensLanguage(api);
  const holding = st.held !== null;
  // The 3D layer cannot draw here (no WebGL 2): say so, and keep everything else running.
  if (st.problem) drawPill(ctx, st.problem, viewW / 2, 60);
  if (!api.tracking()) {
    if (holding) drawPill(ctx, POINT_AT_SCREEN, viewW / 2, 108);
    return;
  }

  // The brass plates, glued to the screen in this phone's language.
  for (const id of OBJECT_IDS) {
    const { x } = OBJECT_PLACES[id];
    const o = api.toCss({ x, y: PLATE_LINE });
    const u = api.toCss({ x: x + 100, y: PLATE_LINE });
    const v = api.toCss({ x, y: PLATE_LINE + 100 });
    if (!o || !u || !v) continue;
    ctx.setTransform(dpr * ((u.x - o.x) / 100), dpr * ((u.y - o.y) / 100), dpr * ((v.x - o.x) / 100), dpr * ((v.y - o.y) / 100), dpr * o.x, dpr * o.y);
    drawPlate(ctx, plateText(id, language), 0, 0);
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (!holding) drawPill(ctx, HINTS[language], viewW / 2, 108);
  paintReticle(ctx, viewW / 2, viewH / 2, st.aimed ? OBJECT_COLOURS[st.aimed] : 'rgba(255,255,255,.85)');
  if (holding) paintCard(st, ctx, st.held, language);

  if (st.message && time < st.message.until) drawPill(ctx, st.message.text, viewW / 2, 156);
  else if (st.flash && time < st.flash.until) drawPill(ctx, st.flash.text, viewW / 2, 156);
}

/** A tap while holding: on another object it shows the put-back message. */
function lensTap(e, api) {
  const st = lensStates.get(api);
  if (!st?.ready || st.held === null || e.outside) return;
  const hit = OBJECT_IDS.find((id) => id !== st.held && Math.hypot(e.x - OBJECT_PLACES[id].x, e.y - OBJECT_PLACES[id].y) <= OBJECT_PLACES[id].radius);
  if (!hit) return;
  const language = lensLanguage(api);
  const text = `${PUT_BACK_MESSAGES[language](cardFor(st.held, language).name)} (↩ Back)`;
  st.message = { text, until: (st.lastTime ?? 0) + 1600 };
}

// ---- the app ----------------------------------------------------------------------

export default {
  id: 'museum-lens',
  scene: SCENE,
  meta: { title: 'Museum Lens' },
  features: ['thumb', 'layer3d', { name: 'showcase', options: { dropButton: false, returnButton: false } }, 'language', 'zoom', 'numbers'],
  screen: {
    paper: '#ece6d8',
    background: '#0c1d22',
    setup: screenSetup,
    draw: screenDraw,
  },
  lens: {
    setup: lensSetup,
    // The phone's state and drawing run in the overlay's own frame loop (the lens calls draw only
    // while it sees the screen); this keeps the fade and glow in step with the layer.
    draw(g, api, time) {
      const st = lensStates.get(api);
      if (st) frame(st, time);
    },
    onTap: lensTap,
  },
};
