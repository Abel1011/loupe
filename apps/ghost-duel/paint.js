// Ghost Duel: the drawing of both pages, in scene units (Requirements 17 and 18). Each function
// takes a 2D context and plain data, and holds no game rule.

import { SCENE, EFFECT_MS, GOLDEN_FLASH_MS, FLASH_RGB, MARK_MS, NORMAL_COLOR, GOLDEN_COLOR, OVER_COLOR, TINT } from './constants.js';
import { effectProgress } from './effects.js';

const W = SCENE.width;
const H = SCENE.height;
const smooth = (x) => x * x * (3 - 2 * x);

/** '#rrggbb' plus an alpha as rgba(); other colours come back unchanged. */
export function hexA(hex, a) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex));
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`;
}

function rounded(g, x, y, w, h, r) {
  g.beginPath();
  if (typeof g.roundRect === 'function') g.roundRect(x, y, w, h, r);
  else g.rect(x, y, w, h);
}

/** A gradient with its stops, or the plain `fallback` colour when the context makes none (a canvas without gradients). */
function gradient(made, stops, fallback) {
  if (typeof made?.addColorStop !== 'function') return fallback;
  for (const [at, color] of stops) made.addColorStop(at, color);
  return made;
}

const fill = (g, color) => {
  g.fillStyle = color;
  g.fill();
};

// ---------------------------------------------------------------- the hall (Requirement 17.1 to 17.5)

/** Paints the hall: wall, windows with the moon, portraits, floor, rug, candelabras, chandelier. */
export function paintHall(g) {
  g.fillStyle = gradient(g.createLinearGradient(0, 0, 0, H), [[0, '#1a1228'], [0.7, '#2a1c36'], [1, '#1a1020']], '#2a1c36');
  g.fillRect(0, 0, W, H);
  g.fillStyle = 'rgba(255,255,255,.025)';
  for (let x = 0; x < W; x += 40) g.fillRect(x, 0, 18, 640);
  for (const [x, moon] of [[300, false], [800, true], [1300, false]]) paintWindow(g, x, moon);
  for (const x of [550, 1050]) {
    g.fillStyle = '#7a5a26';
    g.fillRect(x - 54, 250, 108, 140);
    g.fillStyle = '#1e1824';
    g.fillRect(x - 42, 262, 84, 116);
    g.fillStyle = '#3c3046';
    g.beginPath();
    g.ellipse(x, 310, 18, 22, 0, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.ellipse(x, 372, 32, 26, 0, Math.PI, 0);
    g.fill();
  }
  g.fillStyle = '#2a1a14';
  g.fillRect(0, 640, W, 20);
  g.fillStyle = '#3a2418';
  g.fillRect(0, 660, W, 240);
  g.strokeStyle = 'rgba(0,0,0,.35)';
  g.lineWidth = 2;
  for (let y = 690; y < H; y += 34) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  for (let y = 660, row = 0; y < H; y += 34, row++) {
    for (let x = (row % 2) * 90; x < W; x += 180) {
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x, y + 34);
      g.stroke();
    }
  }
  for (const x of [300, 800, 1300]) paintMoonlight(g, x);
  g.fillStyle = '#5a1e2a';
  g.beginPath();
  g.ellipse(800, 800, 420, 70, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#a07a3a';
  g.lineWidth = 4;
  g.beginPath();
  g.ellipse(800, 800, 390, 58, 0, 0, Math.PI * 2);
  g.stroke();
  for (const x of [300, 800, 1300]) {
    g.fillStyle = '#6a5428';
    g.fillRect(x - 6, 540, 12, 70);
    g.fillRect(x - 30, 600, 60, 10);
    g.fillRect(x - 32, 540, 64, 6);
    g.fillStyle = '#efe4c8';
    for (let i = -1; i <= 1; i++) g.fillRect(x + i * 26 - 4, 512, 8, 30);
  }
  g.strokeStyle = '#0c0812';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(800, 96);
  g.lineTo(800, 130);
  g.stroke();
  g.fillStyle = '#4a3a1e';
  g.beginPath();
  g.ellipse(800, 136, 70, 10, 0, 0, Math.PI * 2);
  g.fill();
}

function archPath(g, x, w, top, bottom) {
  g.beginPath();
  g.moveTo(x - w / 2, bottom);
  g.lineTo(x - w / 2, top + w / 2);
  g.arc(x, top + w / 2, w / 2, Math.PI, 0);
  g.lineTo(x + w / 2, bottom);
}

function paintWindow(g, x, moon) {
  const w = 220;
  const top = 150;
  const bottom = 540;
  g.save();
  archPath(g, x, w, top, bottom);
  g.closePath();
  g.fillStyle = gradient(g.createLinearGradient(0, top, 0, bottom), [[0, '#22305a'], [1, '#4a3e6a']], '#22305a');
  g.fill();
  g.clip();
  g.fillStyle = 'rgba(255,255,255,.7)';
  for (let i = 0; i < 14; i++) g.fillRect(x - w / 2 + ((i * 73) % w), top + ((i * 41) % 260), 2, 2);
  if (moon) {
    g.fillStyle = 'rgba(255,246,220,.15)';
    g.beginPath();
    g.arc(x + 30, top + 120, 80, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#fff4d6';
    g.beginPath();
    g.arc(x + 30, top + 120, 46, 0, Math.PI * 2);
    g.fill();
  }
  g.fillStyle = '#120c1a';
  g.beginPath();
  g.moveTo(x - w / 2, bottom);
  g.quadraticCurveTo(x - 40, bottom - 90, x - 10, bottom - 60);
  g.quadraticCurveTo(x + 40, bottom - 120, x + w / 2, bottom - 40);
  g.lineTo(x + w / 2, bottom);
  g.fill();
  g.restore();
  g.strokeStyle = '#0c0812';
  g.lineWidth = 14;
  archPath(g, x, w, top, bottom);
  g.stroke();
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(x, top);
  g.lineTo(x, bottom);
  g.moveTo(x - w / 2, top + 210);
  g.lineTo(x + w / 2, top + 210);
  g.stroke();
}

/** The moonlight under a window, on the floor (painted after the floor, so it shows). */
function paintMoonlight(g, x) {
  const w = 220;
  g.fillStyle = gradient(g.createLinearGradient(0, 660, 0, H), [[0, 'rgba(160,180,255,.10)'], [1, 'rgba(160,180,255,0)']], 'rgba(160,180,255,.05)');
  g.beginPath();
  g.moveTo(x - w / 2, 660);
  g.lineTo(x + w / 2, 660);
  g.lineTo(x + w / 2 + 60, H);
  g.lineTo(x - w / 2 - 60, H);
  g.fill();
}

/** The live candle flames (Requirement 17.6); t in ms. */
export function paintFlames(g, t) {
  for (const x of [300, 800, 1300]) {
    for (let i = -1; i <= 1; i++) {
      const cx = x + i * 26;
      const f = 12 + 6 * Math.abs(Math.sin(t / 140 + i * 1.7 + x));
      g.fillStyle = gradient(g.createRadialGradient(cx, 502, 1, cx, 502, 60), [[0, 'rgba(255,200,120,.32)'], [1, 'rgba(255,200,120,0)']], 'rgba(255,200,120,.1)');
      g.fillRect(cx - 60, 442, 120, 120);
      g.fillStyle = '#ffcf6a';
      g.beginPath();
      g.ellipse(cx, 508 - f / 2, 4.5, f / 2, 0, 0, Math.PI * 2);
      g.fill();
    }
  }
}

// ---------------------------------------------------------------- effects (Requirement 17.7, 17.8)

/** Each Shot_Effect, and the flash of a golden hit. colorOf(phoneId) gives the shooter's colour. */
export function paintEffects(g, effects, now, colorOf) {
  for (const e of effects) {
    const u = (effectProgress(e, now) * EFFECT_MS) / 1000;
    const color = colorOf(e.phoneId);
    g.save();
    g.globalCompositeOperation = 'lighter';
    if (e.kind === 'hit') {
      const r = 18 + 150 * smooth(Math.min(1, u));
      g.fillStyle = hexA(color, 0.7 * (1 - u / 1.5));
      for (let k = 0; k < 22; k++) {
        const a = k * 0.2856 + u * 2;
        g.beginPath();
        g.arc(e.x + Math.cos(a) * r, e.y + Math.sin(a) * r * 0.75, Math.max(0, 10 * (1 - u / 1.8)), 0, Math.PI * 2);
        g.fill();
      }
      g.strokeStyle = hexA(color, 0.9 - u);
      g.lineWidth = 6;
      g.beginPath();
      g.arc(e.x, e.y, 30 + 120 * u, 0, Math.PI * 2);
      g.stroke();
      g.restore();
      g.fillStyle = hexA(color, 1 - u / 1.8);
      g.font = '700 40px Georgia, serif';
      g.textAlign = 'center';
      g.fillText(`+${e.points} ${e.name}`, e.x, e.y - 70 - 50 * u);
      continue;
    }
    g.strokeStyle = hexA(color, 0.9 - u * 1.2);
    g.lineWidth = 5;
    g.beginPath();
    g.arc(e.x, e.y, 12 + 46 * u, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = hexA(color, 0.8 - u * 1.5);
    g.beginPath();
    g.arc(e.x, e.y, 7, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  const golden = effects.filter((e) => e.kind === 'hit' && e.golden && now - e.at < GOLDEN_FLASH_MS);
  if (golden.length) {
    const u = (now - Math.max(...golden.map((e) => e.at))) / GOLDEN_FLASH_MS;
    g.fillStyle = `rgba(${FLASH_RGB},${0.35 * (1 - u)})`;
    g.fillRect(0, 0, W, H);
  }
}

// ---------------------------------------------------------------- top bar, countdown, results (17.9 to 17.14)

export const MODE_BUTTONS = Object.freeze([['aim', '🎯 Aim with the phone'], ['arrows', '✛ Arrows']]);

/**
 * The top bar: title, the two aim mode buttons (returns their rectangles for clicks), the
 * players from the right edge, the timer while running, or the join line with no players.
 * bar: { aimMode, rows (highest first), timer: null | { text, urgent } }.
 */
export function paintTopBar(g, bar) {
  g.save();
  g.fillStyle = 'rgba(6,4,14,.78)';
  rounded(g, 24, 20, 1552, 74, 14);
  g.fill();
  g.textAlign = 'left';
  g.fillStyle = '#efe6d2';
  g.font = '700 34px Georgia, serif';
  g.fillText('Ghost Duel', 50, 69);
  const zones = [];
  let bx = 256;
  g.font = '700 18px Inter, system-ui, sans-serif';
  for (const [mode, label] of MODE_BUTTONS) {
    const w = g.measureText(label).width + 32;
    const on = bar.aimMode === mode;
    rounded(g, bx, 34, w, 46, 23);
    fill(g, on ? '#efe6d2' : 'rgba(239,230,210,.08)');
    g.strokeStyle = 'rgba(239,230,210,.5)';
    g.lineWidth = 2;
    g.stroke();
    g.fillStyle = on ? '#14101e' : '#cfc6b4';
    g.fillText(label, bx + 16, 64);
    zones.push({ mode, x: bx, y: 34, w, h: 46 });
    bx += w + 10;
  }
  g.font = '600 14px Inter, system-ui, sans-serif';
  g.fillStyle = '#8f86a6';
  g.fillText('C', bx + 4, 63);
  let x = 1550;
  g.textAlign = 'right';
  for (const row of [...bar.rows].reverse()) {
    const points = String(row.score);
    g.font = '700 34px Georgia, serif';
    g.fillStyle = row.color;
    g.fillText(points, x, 70);
    const w = g.measureText(points).width;
    g.font = '600 18px Inter, system-ui, sans-serif';
    g.fillText(row.name, x - w - 10, 66);
    x -= w + g.measureText(row.name).width + 46;
  }
  if (bar.timer) {
    g.textAlign = 'center';
    g.font = '700 34px Georgia, serif';
    g.fillStyle = bar.timer.urgent ? '#ff6a6a' : '#efe6d2';
    g.fillText(bar.timer.text, 800, 70);
  }
  if (!bar.rows.length) {
    g.textAlign = 'center';
    g.fillStyle = '#efe6d2';
    g.font = '600 22px Inter, system-ui, sans-serif';
    g.fillText('Scan the code to join the duel', 800, 66);
  }
  g.restore();
  return zones;
}

/** 3, 2, 1 or GO! (seconds 0), u the part of the current second that has passed. */
export function paintCountdown(g, seconds, u) {
  g.save();
  g.textAlign = 'center';
  g.fillStyle = `rgba(239,230,210,${1 - u * 0.6})`;
  g.font = `700 ${Math.round(180 + 80 * u)}px Georgia, serif`;
  g.fillText(seconds > 0 ? String(seconds) : 'GO!', 800, 520);
  g.font = '600 26px Inter, system-ui, sans-serif';
  g.fillStyle = '#c9bfe0';
  g.fillText('The ghosts only show up on your phone', 800, 610);
  g.restore();
}

/** The results card from a results summary { title, winnerColor, rows }. */
export function paintResults(g, summary) {
  const rows = summary.rows;
  const h = 170 + rows.length * 62;
  const top = 450 - h / 2;
  g.save();
  g.fillStyle = 'rgba(6,4,14,.88)';
  rounded(g, 430, top, 740, h, 22);
  g.fill();
  g.strokeStyle = 'rgba(239,230,210,.2)';
  g.lineWidth = 2;
  g.stroke();
  g.textAlign = 'center';
  g.font = '700 46px Georgia, serif';
  g.fillStyle = summary.winnerColor ?? '#efe6d2';
  g.fillText(summary.title, 800, top + 66);
  g.font = '600 16px Inter, system-ui, sans-serif';
  g.fillStyle = '#8f86a6';
  g.textAlign = 'left';
  g.fillText('PLAYER', 480, top + 112);
  g.textAlign = 'right';
  g.fillText('GHOSTS', 850, top + 112);
  g.fillText('ACCURACY', 990, top + 112);
  g.fillText('POINTS', 1120, top + 112);
  rows.forEach((row, i) => {
    const y = top + 158 + i * 62;
    g.fillStyle = row.color;
    g.beginPath();
    g.arc(492, y - 9, 11, 0, Math.PI * 2);
    g.fill();
    g.textAlign = 'left';
    g.font = '700 28px Georgia, serif';
    g.fillText(row.name, 514, y);
    g.textAlign = 'right';
    g.font = '600 24px Inter, system-ui, sans-serif';
    g.fillStyle = '#efe6d2';
    g.fillText(String(row.ghosts), 850, y);
    g.fillText(row.accuracy, 990, y);
    g.font = '700 30px Georgia, serif';
    g.fillStyle = row.color;
    g.fillText(String(row.score), 1120, y);
  });
  g.textAlign = 'center';
  g.font = '600 16px Inter, system-ui, sans-serif';
  g.fillStyle = '#8f86a6';
  g.fillText('Next round in a few seconds · R to start now', 800, top + h - 22);
  g.restore();
}

// ---------------------------------------------------------------- the phone (Requirement 18)

/** The ghost vision tint over the screen area. */
export function paintTint(g) {
  g.fillStyle = TINT;
  g.fillRect(0, 0, W, H);
}

/**
 * One ghost at (x, y): alpha its Fade_Alpha, facing 'left' or 'right', t the clock in ms
 * (the wave of its hem), id the ghost id.
 */
export function paintGhost(g, { x, y, size, alpha, facing, golden, t, id }) {
  const color = golden ? GOLDEN_COLOR : NORMAL_COLOR;
  g.save();
  g.translate(x, y);
  g.scale(size, size);
  g.globalAlpha *= alpha;
  const wave = t / 200 + id;
  g.beginPath();
  g.moveTo(-34, -18);
  g.bezierCurveTo(-34, -62, 34, -62, 34, -18);
  g.lineTo(36 + Math.sin(wave) * 3, 34);
  for (let i = 0; i < 4; i++) {
    const x0 = 36 - (i + 1) * 18;
    const yy = 34 + Math.sin(wave + i * 1.7) * 7;
    g.quadraticCurveTo(x0 + 9, yy + 18, x0, yy);
  }
  g.lineTo(-34, -18);
  g.closePath();
  const body = gradient(g.createRadialGradient(-8, -30, 4, 0, -5, 70), [[0, 'rgba(255,255,255,.97)'], [0.55, golden ? 'rgba(255,240,190,.9)' : 'rgba(235,245,255,.88)'], [1, color]], color);
  g.shadowColor = color;
  g.shadowBlur = 28;
  g.fillStyle = body;
  g.fill();
  g.shadowBlur = 0;
  g.lineWidth = 2.5;
  g.strokeStyle = color;
  g.stroke();
  const o = (facing === 'left' ? -1 : 1) * 6;
  g.fillStyle = '#111';
  for (const [ex, ey] of [[-12 + o, -26], [12 + o, -26], [o, -6]]) {
    g.beginPath();
    g.ellipse(ex, ey, 6, 8, 0, 0, Math.PI * 2);
    g.fill();
  }
  if (golden) {
    g.fillStyle = GOLDEN_COLOR;
    g.beginPath();
    g.moveTo(-16, -58);
    g.lineTo(-10, -72);
    g.lineTo(0, -62);
    g.lineTo(10, -72);
    g.lineTo(16, -58);
    g.closePath();
    g.fill();
  }
  g.restore();
}

/** "+N" or "stolen!" rising from (x, y) in the winner's colour; age in ms. */
export function paintMark(g, { x, y, text, color }, age) {
  const u = age / MARK_MS;
  if (u > 1) return;
  g.save();
  g.globalAlpha *= 1 - u;
  g.textAlign = 'center';
  g.font = '700 46px Georgia, serif';
  g.fillStyle = color;
  g.shadowColor = '#000';
  g.shadowBlur = 8;
  g.fillText(text, x, y - 60 * u - 50);
  g.restore();
}

function crosshairStroke(g, x, y, r, inner, outer) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.moveTo(x - outer, y);
  g.lineTo(x - inner, y);
  g.moveTo(x + inner, y);
  g.lineTo(x + outer, y);
  g.moveTo(x, y - outer);
  g.lineTo(x, y - inner);
  g.moveTo(x, y + inner);
  g.lineTo(x, y + outer);
  g.stroke();
}

/** The Arrows crosshair, glued to the screen: radius 34, ticks from 22 to 50 (Requirement 18.4). */
export function paintArrowsCrosshair(g, x, y, color, over) {
  g.save();
  g.strokeStyle = 'rgba(0,0,0,.6)';
  g.lineWidth = 9;
  crosshairStroke(g, x, y, 34, 22, 50);
  g.strokeStyle = over ? OVER_COLOR : color;
  g.lineWidth = 4;
  crosshairStroke(g, x, y, 34, 22, 50);
  g.restore();
}

/** The Aim crosshair at the view's centre (CSS px): radius 16, ticks 22 to 34, a dot. */
export function paintViewCrosshair(g, x, y, color) {
  g.save();
  g.strokeStyle = 'rgba(0,0,0,.55)';
  g.lineWidth = 4;
  crosshairStroke(g, x, y, 16, 22, 34);
  g.strokeStyle = color;
  g.lineWidth = 2;
  crosshairStroke(g, x, y, 16, 22, 34);
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, 2.5, 0, Math.PI * 2);
  g.fill();
  g.restore();
}
