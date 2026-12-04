// Inside the Body: an anatomy mannequin on the big screen, and an X-ray lens on every phone.
//
// The screen shows the body's outline for the whole class, a legend of the five layers with
// how many phones look at each, a dot on each part a phone has opened, and the languages
// being read. Each phone sees inside the body, glued to the screen, five layers deep:
// muscles, blood vessels (the blood flows to the heartbeat), organs (the heart beats, the
// lungs breathe), nerves (impulses travel) and bones. In Auto the layer follows how close
// the phone is; the rail of buttons on the edge picks one by hand. Aim the crosshair at a
// part to see its name; tap it for its card beside it. Every phone text comes from texts.js
// in the phone's language. Sound stays off.
//
// Messages, phone to screen: { type: 'view', layer, part } when the phone's shown layer or
// its opened part changes. The screen keeps one record per phone and forgets it on leave.

import { LAYERS, SKIN, MUSCLE_SHAPES, PART_IDS, partById, ARTERY, VEIN, NERVE } from './anatomy.js';
import { LAYER_IDS, MODES, targetDepth, approachDepth, layerIndex, hitPart, partBounds, partText, textFor, viewMessage, parseView, layerCounts } from './logic.js';
import { UI, SCREEN, PARTS, LANGUAGE_NAMES, LANGUAGES } from './texts.js';

export const SCENE = Object.freeze({ width: 1600, height: 900 });
const BACKGROUND = '#07131a';
const ACCENT = '#7cffb2';
const AIM_TOLERANCE = 4; // scene units around a part that still count as aiming at it
const TAP_TOLERANCE = 6;

// ---- drawing helpers (the fake canvas of the tests returns nothing from create*, so every gradient has a fallback) ----

function trace(g, d) {
  for (const c of d) {
    if (c[0] === 'M') g.moveTo(c[1], c[2]);
    else if (c[0] === 'L') g.lineTo(c[1], c[2]);
    else if (c[0] === 'C') g.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]);
    else if (c[0] === 'E') {
      const r = c[5] || 0;
      g.moveTo(c[1] + c[3] * Math.cos(r), c[2] + c[3] * Math.sin(r));
      g.ellipse(c[1], c[2], c[3], c[4], r, 0, Math.PI * 2);
    } else if (c[0] === 'R') {
      if (typeof g.roundRect === 'function') g.roundRect(c[1], c[2], c[3], c[4], c[5]);
      else g.rect(c[1], c[2], c[3], c[4]);
    } else if (c[0] === 'Z') g.closePath();
  }
}
const path = (g, shape) => { g.beginPath(); trace(g, shape.d); };
const decoPath = (g, shape) => { g.beginPath(); for (const d of shape.deco) trace(g, d); };

function gradient(g, make, stops, fallback) {
  const grad = make();
  if (!grad || typeof grad.addColorStop !== 'function') return fallback;
  for (const [at, color] of stops) grad.addColorStop(at, color);
  return grad;
}

/** Scales a shape's drawing about its centre (the heartbeat, the breath). */
function pulse(g, shape, k) {
  g.translate(shape.c.x, shape.c.y);
  g.scale(k, k);
  g.translate(-shape.c.x, -shape.c.y);
}

const heartbeat = (time) => Math.max(0, Math.sin(time / 160));

// ---- the screen ------------------------------------------------------------------------

const screens = new WeakMap(); // api -> { viewers: Map(phoneId -> { layer, part }) }
const screenState = (api) => {
  let s = screens.get(api);
  if (!s) { s = { viewers: new Map() }; screens.set(api, s); }
  return s;
};

/** "English ×2 · Español" for the screen's languages() list, or the line for an empty room. */
export function describeReaders(languages) {
  if (!languages || !languages.length) return SCREEN.nobody;
  return languages.map(({ code, phones }) => `${LANGUAGE_NAMES[code] ?? code}${phones > 1 ? ` ×${phones}` : ''}`).join(' · ');
}

function drawMannequin(g) {
  g.save();
  g.shadowColor = 'rgba(0,0,0,.5)';
  g.shadowBlur = 36;
  g.shadowOffsetY = 12;
  g.fillStyle = gradient(g, () => g.createLinearGradient(600, 0, 1000, 0), [[0, '#7f95a2'], [0.4, '#e8f0f3'], [0.62, '#d3dfe5'], [1, '#7a8d99']], '#c9d6dc');
  for (const s of SKIN) { path(g, s); g.fill(); }
  g.restore();
  g.save();
  for (const s of SKIN) { path(g, s); g.clip(); }
  g.fillStyle = gradient(g, () => g.createLinearGradient(0, 40, 0, 890), [[0, 'rgba(255,255,255,.12)'], [0.5, 'rgba(0,0,0,0)'], [1, 'rgba(20,40,60,.25)']], 'rgba(0,0,0,0)');
  g.fillRect(560, 30, 480, 870);
  g.strokeStyle = 'rgba(70,95,112,.16)';
  for (const s of MUSCLE_SHAPES) { g.lineWidth = s.w ? 1 : 1.2; path(g, s); g.stroke(); }
  g.restore();
  g.save();
  g.strokeStyle = 'rgba(160,230,255,.35)';
  g.lineWidth = 2;
  for (const s of SKIN) { path(g, s); g.stroke(); }
  g.restore();
}

function drawScreen(g, api) {
  const { width: W, height: H } = SCENE;
  const { viewers } = screenState(api);
  g.fillStyle = gradient(g, () => g.createRadialGradient(800, 470, 60, 800, 470, 950), [[0, '#173843'], [1, '#050d12']], BACKGROUND);
  g.fillRect(0, 0, W, H);
  g.strokeStyle = 'rgba(124,255,178,.045)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x <= W; x += 40) { g.moveTo(x, 0); g.lineTo(x, H); }
  for (let y = 0; y <= H; y += 40) { g.moveTo(0, y); g.lineTo(W, y); }
  g.stroke();
  g.fillStyle = gradient(g, () => g.createRadialGradient(800, 884, 10, 800, 884, 220), [[0, 'rgba(0,0,0,.55)'], [1, 'rgba(0,0,0,0)']], 'rgba(0,0,0,.2)');
  g.fillRect(560, 840, 480, 60);
  drawMannequin(g);

  // The panel: title, how to use it, the five layers with how many phones look at each.
  g.fillStyle = 'rgba(0,0,0,.38)';
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(40, 110, 440, 420, 16); else g.rect(40, 110, 440, 420);
  g.fill();
  g.textAlign = 'left';
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#eafff4';
  g.font = '700 40px Georgia, serif';
  g.fillText(SCREEN.title, 66, 164);
  g.font = '500 20px Inter, system-ui, sans-serif';
  g.fillStyle = '#a9c9c0';
  SCREEN.intro.forEach((line, i) => g.fillText(line, 66, 204 + i * 28));
  const counts = layerCounts(viewers);
  LAYERS.forEach((layer, i) => {
    const y = 274 + i * 40;
    g.fillStyle = layer.color;
    g.beginPath();
    g.arc(84, y - 7, 10, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#eafff4';
    g.font = '600 22px Inter, system-ui, sans-serif';
    g.fillText(SCREEN.layers[layer.id], 106, y);
    g.fillStyle = 'rgba(169,201,192,.7)';
    g.font = '500 16px Inter, system-ui, sans-serif';
    const where = i === 0 ? SCREEN.far : i === LAYERS.length - 1 ? SCREEN.near : '';
    g.fillText(where, 290, y);
    if (counts[layer.id]) {
      g.fillStyle = ACCENT;
      g.font = '700 18px Inter, system-ui, sans-serif';
      g.fillText(`● ${counts[layer.id]}`, 410, y);
    }
  });
  g.font = '500 18px Inter, system-ui, sans-serif';
  g.fillStyle = '#a9c9c0';
  g.fillText(SCREEN.tap, 66, 490);

  // A dot in each phone's colour on the part it opened.
  for (const [phoneId, v] of viewers) {
    const part = v.part ? partById(v.part) : null;
    if (!part) continue;
    const b = partBounds(part);
    g.fillStyle = api.phoneColor?.(phoneId) ?? ACCENT;
    g.beginPath();
    g.arc((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 7, 0, Math.PI * 2);
    g.fill();
  }

  // The languages being read now.
  const language = api.features?.language;
  const read = typeof language?.languages === 'function' ? language.languages() : [];
  g.fillStyle = '#a9c9c0';
  g.font = '500 18px Inter, system-ui, sans-serif';
  g.fillText(SCREEN.readIn, 40, 572);
  g.fillStyle = '#eafff4';
  g.font = '700 22px Inter, system-ui, sans-serif';
  g.fillText(describeReaders(read), 40, 602);
}

// ---- each phone --------------------------------------------------------------------------

const lenses = new WeakMap(); // api -> the phone's state

/** The phone's language code (English when the `language` Feature is unavailable). */
const languageOf = (api) => {
  const code = typeof api.features?.language?.language === 'function' ? api.features.language.language() : 'en';
  return Object.hasOwn(UI, code) ? code : LANGUAGES[0][0];
};

/** The index of the layer the phone shows now: the chosen one, or in Auto the nearest to its depth. */
const shownIndex = (st) => (st.mode === 'auto' ? layerIndex(st.depth) : LAYER_IDS.indexOf(st.mode));

/** Scene units per CSS px around the view's centre, so phone texts keep their size at any distance. */
function unitsPerPx(api) {
  const c = api.viewCenter?.();
  const cc = c && api.toCss(c);
  const p = cc && api.toScene({ x: cc.x + 100, y: cc.y });
  if (!p) return 1;
  const k = Math.hypot(p.x - c.x, p.y - c.y) / 100;
  return Number.isFinite(k) ? Math.min(20, Math.max(0.2, k)) : 1;
}

function sendView(api, st) {
  const layer = LAYER_IDS[shownIndex(st)];
  const key = `${layer}|${st.selected ?? ''}`;
  if (key === st.sent) return;
  st.sent = key;
  api.sendToHost(viewMessage(layer, st.selected));
}

/** The rail's look: a column of pills on the edge away from the holding thumb, each with its layer's colour dot. */
const RAIL_CSS = `
.body-rail { position: absolute; left: calc(6px + env(safe-area-inset-left, 0px)); top: 50%; transform: translateY(-50%); display: flex; flex-direction: column; gap: 6px; z-index: 4; }
.body-rail.right { left: auto; right: calc(6px + env(safe-area-inset-right, 0px)); }
.body-rail-button { position: relative; height: 34px; padding: 0 12px 0 26px; border-radius: 17px; border: 1px solid rgba(255, 255, 255, 0.3); background: rgba(0, 0, 0, 0.5); color: #fff; font: 600 13px var(--loupe-font, Inter, system-ui, sans-serif); text-align: left; cursor: pointer; -webkit-tap-highlight-color: transparent; }
.body-rail-button i { position: absolute; left: 9px; top: 50%; width: 10px; height: 10px; margin-top: -5px; border-radius: 5px; background: var(--c); }
.body-rail-button.on { border-color: var(--c); box-shadow: 0 0 0 2px var(--c) inset; }
.body-rail-button.here { color: #000; background: var(--c); }
`;

/** Picks a rail mode: the layer to show, or Auto to follow the distance. */
function pickMode(api, st, mode) {
  st.mode = mode;
  st.selected = null;
  sendView(api, st);
  Promise.resolve().then(() => refreshRail(api, st)); // after the press handler returns
}

/** Builds the rail's column once, with its own style, and adds it over the view. */
function buildRail(api, st) {
  const doc = api.document;
  st.railBox = doc.createElement('div');
  st.railBox.className = 'body-rail';
  const style = doc.createElement('style');
  style.textContent = RAIL_CSS;
  st.railBox.appendChild(style);
  st.railButtons = MODES.map((mode) => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'body-rail-button';
    button.style.cssText = `--c: ${LAYERS.find((l) => l.id === mode)?.color ?? ACCENT}`;
    const dot = doc.createElement('i');
    const label = doc.createElement('span');
    button.appendChild(dot);
    button.appendChild(label);
    button.addEventListener('click', () => pickMode(api, st, mode));
    st.railBox.appendChild(button);
    return { mode, button, label };
  });
  api.addElement(st.railBox);
}

/**
 * The rail: Auto and the five layers, labelled in the phone's language. With the lens's
 * addElement (the phone and the Simulator) it is a column of pills on the edge away from the
 * holding thumb (the shown layer filled while on Auto, the chosen mode ringed); without it
 * (a bare api in Node) it falls back to Button_Slot buttons.
 */
function refreshRail(api, st) {
  const code = languageOf(api);
  const shown = LAYER_IDS[shownIndex(st)];
  const side = api.features?.thumb?.holdingSide?.() === 'left' ? 'right' : 'left';
  const signature = `${code}|${st.mode}|${st.mode === 'auto' ? shown : ''}|${side}`;
  if (signature === st.railSignature) return;
  st.railSignature = signature;
  if (typeof api.addElement === 'function' && api.document) {
    if (!st.railBox) buildRail(api, st);
    st.railBox.className = side === 'right' ? 'body-rail right' : 'body-rail';
    for (const { mode, button, label } of st.railButtons) {
      label.textContent = UI[code][mode];
      button.setAttribute('aria-label', UI[code][mode]);
      button.className = `body-rail-button${mode === st.mode ? ' on' : ''}${st.mode === 'auto' && mode === shown ? ' here' : ''}`;
    }
    return;
  }
  for (const remove of st.rail.splice(0)) remove();
  for (const mode of MODES) {
    const layer = LAYERS.find((l) => l.id === mode);
    const icon = mode === st.mode ? '◉' : st.mode === 'auto' && mode === shown ? '●' : '○';
    st.rail.push(api.buttonSlot({
      label: UI[code][mode],
      icon,
      size: mode === 'auto' ? 'big' : 'small',
      color: layer ? layer.color : ACCENT,
      onPress: () => pickMode(api, st, mode),
    }));
  }
}

function setupLens(api) {
  const st = { mode: 'auto', depth: 0, last: null, selected: null, sent: null, rail: [], railSignature: null, railBox: null, railButtons: [], aimed: null };
  lenses.set(api, st);
  refreshRail(api, st);
  const language = api.features?.language;
  if (typeof language?.onChange === 'function') language.onChange(() => refreshRail(api, st));
}

// One part shape per layer kind.
function drawMuscle(g, s) {
  if (s.w) {
    g.lineWidth = s.w; g.strokeStyle = '#b8403a'; path(g, s); g.stroke();
    g.lineWidth = 1; g.strokeStyle = 'rgba(255,190,170,.45)'; g.stroke();
    return;
  }
  path(g, s);
  g.fillStyle = gradient(g, () => g.createLinearGradient(s.c.x - s.radius, s.c.y, s.c.x + s.radius, s.c.y), [[0, '#8e2a27'], [0.45, '#d65a4f'], [1, '#8e2a27']], '#b8403a');
  g.fill();
  g.save();
  g.clip();
  g.translate(s.c.x, s.c.y);
  g.rotate(s.axis);
  g.strokeStyle = 'rgba(255,205,190,.34)';
  g.lineWidth = 1;
  g.beginPath();
  for (let i = -s.radius; i <= s.radius; i += 3.2) { g.moveTo(-s.radius, i); g.quadraticCurveTo(0, i * 0.8, s.radius, i); }
  g.stroke();
  g.fillStyle = 'rgba(245,235,225,.55)'; // white tendons at both ends
  g.fillRect(-s.radius, -s.radius, s.radius * 0.22, s.radius * 2);
  g.fillRect(s.radius * 0.78, -s.radius, s.radius * 0.22, s.radius * 2);
  g.restore();
  g.strokeStyle = 'rgba(50,0,0,.6)'; g.lineWidth = 1.2; path(g, s); g.stroke();
}

function drawOrgan(g, part, s, time) {
  if (part.beats) pulse(g, s, 1 + 0.07 * heartbeat(time));
  if (part.breathes) pulse(g, s, 1 + 0.025 * Math.sin(time / 900));
  const color = part.color ?? '#d6283c';
  if (s.w) {
    path(g, s);
    g.lineWidth = s.w; g.strokeStyle = color; g.stroke();
    g.lineWidth = Math.max(1, s.w * 0.35); g.strokeStyle = 'rgba(255,255,255,.3)'; g.stroke();
    if (part.ringed) {
      g.setLineDash([2, part.id === 'largeIntestine' ? 7 : 4]);
      g.lineWidth = s.w; g.strokeStyle = 'rgba(60,20,10,.35)'; g.stroke();
      g.setLineDash([]);
    }
    return;
  }
  path(g, s);
  g.fillStyle = gradient(g, () => g.createRadialGradient(s.c.x - s.radius * 0.35, s.c.y - s.radius * 0.4, 1, s.c.x, s.c.y, s.radius * 1.1),
    [[0, 'rgba(255,255,255,.9)'], [0.22, color], [1, color]], color);
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = 'rgba(0,0,0,.24)';
  g.translate(s.radius * 0.25, s.radius * 0.3);
  path(g, s);
  g.fill();
  g.restore();
  if (s.deco) {
    g.save(); path(g, s); g.clip();
    g.strokeStyle = 'rgba(70,10,20,.45)'; g.lineWidth = 1.4; decoPath(g, s); g.stroke();
    g.restore();
  }
  g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 1.2; path(g, s); g.stroke();
}

function drawVessel(g, part, s, time) {
  if (part.kind === 'heart') { drawOrgan(g, part, s, time); return; }
  const artery = part.kind === 'artery';
  path(g, s);
  g.lineWidth = s.w + 2.5; g.strokeStyle = 'rgba(0,0,0,.45)'; g.stroke();
  g.lineWidth = s.w; g.strokeStyle = artery ? ARTERY : VEIN; g.stroke();
  g.lineWidth = Math.max(1, s.w * 0.3); g.strokeStyle = 'rgba(255,255,255,.35)'; g.stroke();
  // The blood flows away from the heart in the arteries, back to it in the veins, pulsing with the heartbeat.
  const beat = 0.6 + 0.4 * heartbeat(time);
  g.setLineDash([3, 16]);
  g.lineDashOffset = artery ? -time * 0.07 : time * 0.04;
  g.lineWidth = s.w * 0.75;
  g.strokeStyle = artery ? `rgba(255,220,220,${(0.85 * beat).toFixed(3)})` : 'rgba(210,225,255,.7)';
  g.stroke();
  g.setLineDash([]);
}

function drawNerve(g, part, s, time) {
  if (part.kind === 'brain') {
    path(g, s);
    g.fillStyle = 'rgba(255,210,74,.16)'; g.fill();
    g.shadowColor = NERVE; g.shadowBlur = 12; g.strokeStyle = 'rgba(255,210,74,.9)'; g.lineWidth = 1.6; g.stroke();
    if (s.deco) { g.strokeStyle = 'rgba(255,230,140,.75)'; g.lineWidth = 1.2; decoPath(g, s); g.stroke(); }
    return;
  }
  path(g, s);
  g.shadowColor = NERVE; g.shadowBlur = 10;
  g.lineWidth = s.w; g.strokeStyle = 'rgba(255,200,60,.85)'; g.stroke();
  g.shadowBlur = 0;
  // Impulses travel out from the spinal cord.
  g.setLineDash([2, 34]);
  g.lineDashOffset = -time * 0.12;
  g.lineWidth = s.w + 3; g.strokeStyle = '#fff6c8'; g.stroke();
  g.setLineDash([]);
}

function drawBone(g, part, s) {
  g.shadowColor = '#bfe8ff'; g.shadowBlur = 12;
  path(g, s);
  if (s.w) { g.lineWidth = s.w; g.strokeStyle = '#eef6fa'; g.stroke(); return; }
  g.fillStyle = gradient(g, () => g.createLinearGradient(s.c.x - s.radius, s.c.y, s.c.x + s.radius, s.c.y), [[0, '#c9dce6'], [0.5, '#f6fbfd'], [1, '#c9dce6']], '#e4eef3');
  g.fill();
  g.shadowBlur = 0;
  if (s.marrow) {
    g.strokeStyle = 'rgba(120,150,170,.55)'; g.lineWidth = 2.5;
    g.beginPath(); g.moveTo(s.marrow[0], s.marrow[1]); g.lineTo(s.marrow[2], s.marrow[3]); g.stroke();
  }
  if (s.deco) { g.fillStyle = '#0a1622'; decoPath(g, s); g.fill(); }
  if (part.face && s === part.shapes[0]) {
    g.fillStyle = '#0a1622';
    g.beginPath(); g.ellipse(782, 98, 12, 10, 0.1, 0, Math.PI * 2); g.ellipse(818, 98, 12, 10, -0.1, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.moveTo(800, 108); g.lineTo(793, 124); g.lineTo(807, 124); g.closePath(); g.fill();
    g.strokeStyle = '#0a1622'; g.lineWidth = 1.2;
    g.beginPath(); g.moveTo(784, 142); g.lineTo(816, 142);
    for (let x = 786; x <= 814; x += 4) { g.moveTo(x, 138); g.lineTo(x, 146); }
    g.stroke();
  }
  g.strokeStyle = 'rgba(160,200,225,.6)'; g.lineWidth = 1; path(g, s); g.stroke();
}

const DRAW = { muscles: (g, p, s) => drawMuscle(g, s), vessels: drawVessel, organs: drawOrgan, nerves: drawNerve, bones: drawBone };

function drawLayer(g, layer, alpha, time) {
  if (alpha < 0.02) return;
  for (const part of layer.parts) for (const s of part.shapes) {
    g.save();
    g.globalAlpha = alpha;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    DRAW[layer.id](g, part, s, time);
    g.restore();
  }
}

function highlight(g, part, color) {
  for (const s of part.shapes) {
    g.save();
    g.lineCap = 'round'; g.lineJoin = 'round'; g.shadowColor = color; g.shadowBlur = 14;
    path(g, s);
    if (s.w) { g.lineWidth = s.w + 6; g.strokeStyle = color; g.globalAlpha = 0.7; g.stroke(); }
    else { g.fillStyle = color; g.globalAlpha = 0.22; g.fill(); g.globalAlpha = 1; g.lineWidth = 2.6; g.strokeStyle = color; g.stroke(); }
    g.restore();
  }
}

function roundBox(g, x, y, w, h, r) {
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h);
}

/** Splits a text into lines no wider than `width` (measured with the current font). */
function wrap(g, text, width) {
  const out = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && g.measureText(next).width > width) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  return out;
}

/** The aimed part's name above the crosshair, in scene units scaled to stay about 17 px tall. */
function drawLabel(g, aim, text, u) {
  g.save();
  g.font = `700 ${17 * u}px Inter, system-ui, sans-serif`;
  const w = g.measureText(text).width + 22 * u, h = 32 * u, x = aim.x - w / 2, y = aim.y - 82 * u;
  g.strokeStyle = 'rgba(124,255,178,.8)'; g.lineWidth = 1.5 * u;
  g.beginPath(); g.moveTo(aim.x, aim.y - 30 * u); g.lineTo(aim.x, y + h); g.stroke();
  g.fillStyle = 'rgba(4,20,14,.9)'; roundBox(g, x, y, w, h, h / 2); g.fill(); g.stroke();
  g.fillStyle = '#eafff4'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillText(text, x + 11 * u, y + 22 * u);
  g.restore();
}

/** The opened part's card beside the part: to its right, or to its left near the scene's right edge. */
function drawCard(g, part, text, color, u) {
  const b = partBounds(part);
  const w = 300 * u, pad = 16 * u;
  g.save();
  g.font = `400 ${17 * u}px Inter, system-ui, sans-serif`;
  const lines = wrap(g, text.fact, w - 2 * pad);
  const h = (26 + 30 + 18) * u + lines.length * 23 * u;
  const right = b.x1 + 18 * u;
  const x = right + w <= SCENE.width ? right : b.x0 - 18 * u - w;
  const y = Math.min(Math.max(0, (b.y0 + b.y1) / 2 - h / 2), SCENE.height - h);
  g.fillStyle = 'rgba(6,16,20,.9)'; roundBox(g, x, y, w, h, 14 * u); g.fill();
  g.strokeStyle = color; g.lineWidth = 2 * u; g.stroke();
  g.fillStyle = color; g.fillRect(x + 14 * u, y + 16 * u, 4 * u, 26 * u);
  g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillStyle = '#ffffff'; g.font = `700 ${24 * u}px Georgia, serif`; g.fillText(text.name, x + 26 * u, y + 38 * u);
  g.fillStyle = '#e4efec'; g.font = `400 ${17 * u}px Inter, system-ui, sans-serif`;
  lines.forEach((line, i) => g.fillText(line, x + pad, y + 70 * u + i * 23 * u));
  g.restore();
}

/** Two lines of help under the crosshair while no part is open. */
function drawHint(g, at, code, u) {
  const a = textFor(UI, code, 'hintMove'), b = textFor(UI, code, 'hintTap');
  g.save();
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = `700 ${17 * u}px Inter, system-ui, sans-serif`;
  const w = Math.max(g.measureText(a).width, g.measureText(b).width) + 32 * u, y = at.y + 60 * u;
  g.fillStyle = 'rgba(0,0,0,.6)'; roundBox(g, at.x - w / 2, y, w, 58 * u, 18 * u); g.fill();
  g.fillStyle = '#eafff4'; g.fillText(a, at.x, y + 24 * u);
  g.font = `500 ${15 * u}px Inter, system-ui, sans-serif`; g.fillStyle = '#a9c9c0'; g.fillText(b, at.x, y + 46 * u);
  g.restore();
}

function drawLens(g, api, time) {
  const st = lenses.get(api);
  if (!st) return;
  const dt = st.last === null ? 0 : time - st.last;
  st.last = time;
  st.depth = approachDepth(st.depth, targetDepth(st.mode, api.pose()?.distance), dt);
  const shown = shownIndex(st);
  const layer = LAYERS[shown];
  if (st.selected && !layer.parts.some((p) => p.id === st.selected)) st.selected = null;
  refreshRail(api, st);
  sendView(api, st);

  // X-ray film over the scene, the skin as a glowing outline, then the layers crossfading.
  g.fillStyle = 'rgba(2,10,22,.72)';
  g.fillRect(0, 0, SCENE.width, SCENE.height);
  for (const s of SKIN) {
    path(g, s);
    g.fillStyle = 'rgba(120,180,220,.10)'; g.fill();
    g.strokeStyle = 'rgba(150,215,255,.5)'; g.lineWidth = 1.6; g.stroke();
  }
  const k = Math.min(LAYERS.length - 1 - 0.001, Math.max(0, st.depth)), a = Math.floor(k), f = k - a;
  drawLayer(g, LAYERS[a], 1 - f, time);
  if (f > 0.02) drawLayer(g, LAYERS[a + 1], f, time);

  // Aim: the name next to the part. Tap: the card beside it.
  const code = languageOf(api);
  const aimApi = api.features?.aim;
  const aim = (typeof aimApi?.aimPoint === 'function' ? aimApi.aimPoint() : null) ?? api.viewCenter();
  const aimed = aim ? hitPart(layer.parts, aim.x, aim.y, AIM_TOLERANCE) : null;
  st.aimed = aimed?.id ?? null;
  const selected = st.selected ? partById(st.selected) : null;
  if (aimed && aimed !== selected) highlight(g, aimed, ACCENT);
  if (selected) highlight(g, selected, layer.color);
  const u = unitsPerPx(api);
  if (aim && aimed && aimed !== selected) drawLabel(g, aim, partText(PARTS, aimed.id, code).name, u);
  if (selected) drawCard(g, selected, partText(PARTS, selected.id, code), layer.color, u);
  else if (aim) drawHint(g, aim, code, u);
}

function tapLens(e, api) {
  const st = lenses.get(api);
  if (!st || !Number.isFinite(e?.x) || !Number.isFinite(e?.y)) return;
  const part = hitPart(LAYERS[shownIndex(st)].parts, e.x, e.y, TAP_TOLERANCE);
  st.selected = part && part.id !== st.selected ? part.id : null;
  sendView(api, st);
}

/** What one phone shows now, for tests: { mode, layer, depth, selected, aimed }, or null. */
export function lensView(api) {
  const st = lenses.get(api);
  return st ? { mode: st.mode, layer: LAYER_IDS[shownIndex(st)], depth: st.depth, selected: st.selected, aimed: st.aimed } : null;
}

/** The screen's record of the phones: [[phoneId, { layer, part }]], for tests. */
export function screenViewers(api) {
  return [...screenState(api).viewers];
}

export default {
  id: 'inside-the-body',
  scene: { ...SCENE },
  meta: { title: 'Inside the Body' },
  // thumb before aim: aim reads thumb's Holding_Side, and the rail goes on the other edge. aim in phone mode only: the crosshair stays at the view's centre.
  // zoom and numbers give every phone the Freeze and Zoom tools and the numbers panel.
  features: ['thumb', { name: 'aim', options: { mode: 'phone', modes: ['phone'] } }, 'language', 'zoom', 'numbers'],
  screen: {
    background: BACKGROUND,
    setup(api) {
      screenState(api);
    },
    onMessage(body, { from }, api) {
      const view = parseView(body, PART_IDS);
      if (view && from) screenState(api).viewers.set(from, view);
    },
    onLeave(phoneId, api) {
      screenState(api).viewers.delete(phoneId);
    },
    draw(g, api) {
      drawScreen(g, api);
    },
  },
  lens: {
    look: { accent: ACCENT },
    setup: setupLens,
    draw: drawLens,
    onTap: tapLens,
  },
};
