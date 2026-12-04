// Ghost Duel: a ghost hunt for two or more phones. The ghosts show up only on the phones, glued to
// the screen; everyone hunts the same ghosts, and the first good shot by the shared clock wins each
// one. The screen is the referee: it keeps the ghosts as data, resolves the shots, and shows the
// hall, the scores, where each shot landed, the countdown and the results. It never draws a ghost.
//
// The screen chooses how everybody aims: 🎯 Aim with the phone (the crosshair is the middle of the
// phone) or ✛ Arrows (hold the phone still and steer with the pad). Click its buttons or press C.
// R or Enter starts a new round at once.
//
// This file is the only one that touches the pages. The rules live in the sibling modules, pure
// and tested in Node; the look lives in paint.js.

import { SCENE, OVER_COLOR, SHOT_FLASH_MS, MARK_MS, COUNTDOWN_MS } from './constants.js';
import { ghostPosition, fadeAlpha, facing, isAlive } from './ghost.js';
import { createGame, step, view, snapshot } from './game.js';
import { roundPhase, timeLeftSeconds, countdownSeconds, isUrgent, clockText, roundEnd } from './round.js';
import { resultsSummary } from './results.js';
import { crosshairState } from './crosshair.js';
import { wonGhostMark, markText } from './wonmark.js';
import { bannerOutcome } from './banner.js';
import { parseShot, parseName, parseState, parseAward } from './protocol.js';
import { text } from './i18n.js';
import {
  paintHall, paintFlames, paintEffects, paintTopBar, paintCountdown, paintResults, paintTint, paintGhost, paintMark,
  paintArrowsCrosshair, paintViewCrosshair,
} from './paint.js';

export { SCENE };
const BACKGROUND = '#0d0a16';
const NOTICE_MS = { short: 1000, go: 1200, point: 1200, mode: 2200 };

// ================================================================ the screen

const screens = new WeakMap();

const clockOf = (api) => api.features?.clock?.now?.() ?? Date.now();
const colorOfScreen = (api) => (phoneId) => api.phoneColor?.(phoneId) ?? '#ffffff';

/** The screen's own record: the game state, what was last sent, the hall picture and the button zones. */
function screenState(api) {
  let st = screens.get(api);
  if (!st) {
    st = { game: createGame(Date.now() >>> 0), sentKey: null, sentAwardSeq: 0, zones: [], hall: null, hallScale: 0, transform: null, input: false };
    screens.set(api, st);
  }
  return st;
}

/** Applies an event to the game. */
const apply = (st, event) => {
  st.game = step(st.game, event);
};

/** Sends the state to every phone when it changed, and every new award once (Requirements 10.6, 10.7). */
function broadcast(st, api, now) {
  const colorOf = colorOfScreen(api);
  const msg = snapshot(st.game, now, colorOf);
  msg.rows = msg.rows.map((r) => ({ ...r, color: colorOf(r.phoneId) }));
  const key = JSON.stringify([msg.phase, msg.roundStart, msg.aimMode, msg.ghosts.map((g) => g.id), msg.rows, msg.winners]);
  if (key !== st.sentKey) {
    st.sentKey = key;
    api.sendToAll(msg);
  }
  for (const award of st.game.awards) {
    if (award.seq <= st.sentAwardSeq) continue;
    st.sentAwardSeq = award.seq;
    api.sendToAll({ type: 'award', ...award, color: colorOf(award.phoneId) });
  }
}

/** The keys (C, R, Enter) and the clicks on the aim mode buttons, set up on the first draw. */
function listenToInput(st, api, g) {
  if (st.input) return;
  st.input = true;
  const canvas = g.canvas;
  const win = canvas?.ownerDocument?.defaultView;
  if (!win?.addEventListener) return;
  win.addEventListener('keydown', (event) => {
    const el = event.target;
    if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
    const now = clockOf(api);
    if (event.key === 'c' || event.key === 'C') apply(st, { type: 'aimMode', mode: st.game.aimMode === 'aim' ? 'arrows' : 'aim' });
    else if (event.key === 'r' || event.key === 'R' || event.key === 'Enter') apply(st, { type: 'restart', now });
    else return;
    broadcast(st, api, now);
  });
  canvas.addEventListener?.('pointerdown', (event) => {
    if (typeof st.transform?.inverse !== 'function' || typeof canvas.getBoundingClientRect !== 'function') return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const px = ((event.clientX - rect.left) * canvas.width) / rect.width;
    const py = ((event.clientY - rect.top) * canvas.height) / rect.height;
    const p = st.transform.inverse().transformPoint({ x: px, y: py });
    const zone = st.zones.find((z) => p.x >= z.x && p.x <= z.x + z.w && p.y >= z.y && p.y <= z.y + z.h);
    if (!zone) return;
    apply(st, { type: 'aimMode', mode: zone.mode });
    broadcast(st, api, clockOf(api));
  });
}

/** The hall, painted once per scale into its own canvas when the page allows it (Requirement 17.1). */
function drawHall(st, g) {
  const doc = g.canvas?.ownerDocument;
  const scale = typeof g.getTransform === 'function' ? g.getTransform()?.a ?? 0 : 0;
  if (!doc?.createElement || !(scale > 0)) {
    paintHall(g);
    return;
  }
  const k = Math.min(2, Math.max(0.5, scale));
  if (!st.hall || st.hallScale !== k) {
    const c = doc.createElement('canvas');
    c.width = Math.round(SCENE.width * k);
    c.height = Math.round(SCENE.height * k);
    const hg = c.getContext('2d');
    hg.scale(k, k);
    paintHall(hg);
    st.hall = c;
    st.hallScale = k;
  }
  g.drawImage(st.hall, 0, 0, SCENE.width, SCENE.height);
}

function drawScreen(g, api, time) {
  const st = screenState(api);
  const now = clockOf(api);
  apply(st, { type: 'tick', now });
  if (typeof g.getTransform === 'function') st.transform = g.getTransform() ?? null;
  listenToInput(st, api, g);
  const colorOf = colorOfScreen(api);
  const { phase, rows, winners } = view(st.game, now, colorOf);
  drawHall(st, g);
  paintFlames(g, time);
  paintEffects(g, st.game.effects, now, colorOf);
  // the timer while running; with no player the bar shows the join line in its place
  const timer = phase === 'running' && rows.length ? { text: clockText(timeLeftSeconds(st.game.roundStart, now)), urgent: isUrgent(st.game.roundStart, now) } : null;
  st.zones = paintTopBar(g, { aimMode: st.game.aimMode, rows, timer });
  const go = st.game.roundStart === null ? Infinity : now - (st.game.roundStart + COUNTDOWN_MS);
  if (phase === 'countdown') {
    const left = st.game.roundStart + COUNTDOWN_MS - now;
    paintCountdown(g, countdownSeconds(st.game.roundStart, now), 1 - (left % 1000) / 1000);
  } else if (phase === 'running' && go < 1000) {
    paintCountdown(g, 0, go / 1000); // GO! for the first second of the round
  }
  if (phase === 'results') paintResults(g, resultsSummary(rows, winners));
  broadcast(st, api, now);
}

// ================================================================ the phone

const lenses = new WeakMap();

const languageOf = (api) => api.features?.language?.language?.() ?? 'en';
const t = (api, key) => text(key, languageOf(api));

/** The phone's colour for any phone id, from the last state (each row carries it). */
const colorFromState = (st) => (phoneId) => st.state?.rows.find((r) => r.phoneId === phoneId)?.color ?? '#ffffff';

/** A short notice in the middle of the phone. */
function notice(st, message, ms) {
  st.notice = { text: message, until: performance.now() + ms };
}

/** The SHOOT button, relabelled when the language changes. */
function placeButton(api, st) {
  st.removeButton?.();
  st.removeButton = api.buttonSlot?.({ label: t(api, 'shoot'), size: 'big', color: OVER_COLOR, onPress: () => fire(api, st) }) ?? null;
}

/** The SHOOT press: a shot at the crosshair's scene point, or a notice why not (Requirement 11.4). */
function fire(api, st) {
  const phase = st.state ? roundPhase(st.state.roundStart, clockOf(api)) : 'waiting';
  if (phase !== 'running') {
    notice(st, t(api, phase === 'countdown' ? 'waitGo' : 'notOn'), NOTICE_MS.short);
    return;
  }
  const point = api.features?.aim?.aimPoint?.() ?? null;
  if (!point) {
    notice(st, t(api, 'pointAt'), NOTICE_MS.point);
    return;
  }
  api.sendToHost({ type: 'shot', x: point.x, y: point.y, at: clockOf(api) });
  st.flashes.push(performance.now());
  api.audio?.beep?.(1400, 180, 0.08);
}

/** The overlay over the view: a canvas for the Aim crosshair and the flash, and the chip, banner and notice. */
function buildOverlay(api, st) {
  const doc = api.document;
  if (typeof api.addElement !== 'function' || !doc?.createElement) return;
  const box = doc.createElement('div');
  box.className = 'ghost-duel-hud';
  box.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3;';
  const canvas = doc.createElement('canvas');
  canvas.className = 'ghost-duel-view';
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;';
  const chip = doc.createElement('div');
  chip.className = 'ghost-duel-chip';
  chip.style.cssText = 'position:absolute;top:calc(92px + env(safe-area-inset-top,0px));left:50%;transform:translateX(-50%);display:flex;gap:10px;align-items:center;padding:8px 18px;border-radius:22px;background:rgba(0,0,0,.6);font:700 17px Inter,system-ui,sans-serif;color:#eee;white-space:nowrap;pointer-events:auto;';
  const dot = doc.createElement('i');
  dot.style.cssText = 'width:12px;height:12px;border-radius:6px;display:inline-block;background:#666;';
  const name = doc.createElement('span');
  const points = doc.createElement('b');
  points.style.cssText = 'font:700 22px Georgia,serif;';
  const time = doc.createElement('span');
  chip.append(dot, name, points, time);
  chip.addEventListener?.('click', () => askName(api, st));
  const banner = doc.createElement('div');
  banner.className = 'ghost-duel-banner';
  banner.style.cssText = 'position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);text-align:center;color:#fff;font:700 32px Georgia,serif;text-shadow:0 2px 12px #000;';
  banner.hidden = true;
  const bannerTitle = doc.createElement('div');
  const bannerLine = doc.createElement('small');
  bannerLine.style.cssText = 'display:block;font:600 17px Inter,sans-serif;margin-top:8px;opacity:.9;';
  banner.append(bannerTitle, bannerLine);
  const note = doc.createElement('div');
  note.className = 'ghost-duel-notice';
  note.style.cssText = 'position:absolute;left:50%;top:62%;transform:translateX(-50%);padding:8px 16px;border-radius:18px;background:rgba(0,0,0,.65);color:#fff;font:600 16px Inter,system-ui,sans-serif;white-space:nowrap;';
  note.hidden = true;
  box.append(canvas, chip, banner, note);
  api.addElement(box);
  st.hud = { box, canvas, dot, name, points, time, banner, bannerTitle, bannerLine, note };
  const win = doc.defaultView;
  if (typeof win?.requestAnimationFrame === 'function') {
    const loop = () => {
      if (!box.isConnected && box.parentNode === null) return;
      drawOverlay(api, st);
      win.requestAnimationFrame(loop);
    };
    win.requestAnimationFrame(loop);
  }
}

/** Tapping the chip asks for the player's name and sends it (Requirement 11.6). */
function askName(api, st) {
  const win = api.document?.defaultView;
  if (typeof win?.prompt !== 'function') return;
  const typed = win.prompt(t(api, 'yourName'), st.name ?? '');
  if (typeof typed !== 'string') return;
  st.name = typed.trim().slice(0, 16);
  api.sendToHost({ type: 'name', name: st.name });
}

const setText = (el, value) => {
  if (el && el.textContent !== value) el.textContent = value;
};

/** The chip, the banner, the notice, the Aim crosshair and the flash, every frame (Requirement 18). */
function drawOverlay(api, st) {
  const hud = st.hud;
  if (!hud) return;
  const now = clockOf(api);
  const me = api.phoneId?.();
  const row = st.state?.rows.find((r) => r.phoneId === me) ?? null;
  hud.dot.style.background = row?.color ?? '#666';
  setText(hud.name, row ? row.name : t(api, 'joining'));
  setText(hud.points, row ? `${row.score} ${t(api, 'pts')}` : '');
  const phase = st.state ? roundPhase(st.state.roundStart, now) : 'waiting';
  setText(hud.time, phase === 'running' ? clockText(timeLeftSeconds(st.state.roundStart, now)) : phase === 'countdown' ? `${t(api, 'startsIn')} ${countdownSeconds(st.state.roundStart, now)}` : '');
  // the banner: the round's outcome, or waiting for the first round
  let title = null;
  let line = '';
  if (phase === 'results' && row) {
    const outcome = bannerOutcome(me, st.state.winners);
    if (outcome) {
      title = t(api, outcome);
      line = `${st.state.rows.map((r) => `${r.name} ${r.score}`).join(' · ')} · ${t(api, 'resultsOnScreen')}`;
    }
  } else if (phase === 'waiting') {
    title = t(api, 'waiting');
  }
  hud.banner.hidden = title === null;
  setText(hud.bannerTitle, title ?? '');
  setText(hud.bannerLine, line);
  const shown = st.notice && performance.now() < st.notice.until;
  hud.note.hidden = !shown;
  if (shown) setText(hud.note, st.notice.text);
  // the canvas: the Aim crosshair at the view's centre and the shot flash
  const c = hud.canvas;
  const w = hud.box.clientWidth || c.clientWidth || 0;
  const h = hud.box.clientHeight || c.clientHeight || 0;
  const dpr = api.document?.defaultView?.devicePixelRatio || 1;
  if (!w || !h) return;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const g = c.getContext?.('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  const mode = api.features?.aim?.mode?.();
  if (mode !== 'arrows' && api.tracking?.()) {
    const over = st.state && crosshairState(api.features?.aim?.aimPoint?.(), st.state.ghosts, st.awarded, now) === 'over';
    paintViewCrosshair(g, w / 2, h / 2, over ? OVER_COLOR : row?.color ?? '#ffffff');
  }
  const ms = performance.now();
  st.flashes = st.flashes.filter((at) => ms - at < SHOT_FLASH_MS);
  for (const at of st.flashes) {
    g.fillStyle = `rgba(255,255,255,${0.28 * (1 - (ms - at) / SHOT_FLASH_MS)})`;
    g.fillRect(0, 0, w, h);
  }
}

function setupLens(api) {
  const st = { state: null, awarded: new Set(), awardSeq: 0, marks: [], flashes: [], notice: null, hud: null, removeButton: null, name: null };
  lenses.set(api, st);
  placeButton(api, st);
  buildOverlay(api, st);
  api.features?.language?.onChange?.(() => placeButton(api, st));
}

/** The screen's state and awards (Requirements 10.5 to 10.7, 15.7 to 15.9). */
function lensMessage(body, info, api) {
  const st = lenses.get(api);
  if (!st) return;
  const state = parseState(body);
  if (state) {
    const before = st.state;
    st.state = state;
    const now = clockOf(api);
    // ghosts that left the state are not awarded any more: forget them
    const ids = new Set(state.ghosts.map((g) => g.id));
    for (const id of st.awarded) if (!ids.has(id)) st.awarded.delete(id);
    const aim = api.features?.aim;
    const wanted = state.aimMode === 'arrows' ? 'arrows' : 'phone';
    if (aim?.mode?.() !== wanted) {
      aim?.setMode?.(wanted);
      if (before) notice(st, t(api, state.aimMode === 'arrows' ? 'arrowsMode' : 'aimMode'), NOTICE_MS.mode);
    }
    if (before && before.phase !== 'running' && roundPhase(state.roundStart, now) === 'running') notice(st, t(api, 'go'), NOTICE_MS.go);
    return;
  }
  const award = parseAward(body);
  if (award && award.seq > st.awardSeq) {
    st.awardSeq = award.seq;
    st.awarded.add(award.ghostId);
    const me = api.phoneId?.();
    const mark = wonGhostMark(award, me, (id) => (id === award.phoneId && typeof award.color === 'string' ? award.color : colorFromState(st)(id)));
    st.marks.push({ x: award.x, y: award.y, text: mark.kind === 'stolen' ? t(api, 'stolen') : markText(mark), color: mark.color, at: performance.now(), kind: mark.kind });
    if (mark.kind === '+N') {
      globalThis.navigator?.vibrate?.([30, 30, 60]);
      api.audio?.beep?.(900, 500, 0.1);
    }
  }
}

/** The ghosts, the marks and the Arrows crosshair, glued to the screen (Requirement 15). */
function drawLens(g, api) {
  const st = lenses.get(api);
  if (!st) return;
  drawOverlay(api, st);
  if (!st.state) return;
  const now = clockOf(api);
  paintTint(g);
  for (const ghost of st.state.ghosts) {
    if (!isAlive(ghost, now, st.awarded)) continue;
    const p = ghostPosition(ghost, now);
    paintGhost(g, { x: p.x, y: p.y, size: ghost.size, alpha: fadeAlpha(ghost, now), facing: facing(ghost, now), golden: ghost.kind === 'golden', t: now, id: ghost.id });
  }
  const ms = performance.now();
  st.marks = st.marks.filter((m) => ms - m.at < MARK_MS);
  for (const mark of st.marks) paintMark(g, mark, ms - mark.at);
  const aim = api.features?.aim;
  if (aim?.mode?.() === 'arrows') {
    const point = aim.aimPoint?.();
    if (point) {
      const me = api.phoneId?.();
      const color = st.state.rows.find((r) => r.phoneId === me)?.color ?? '#ffffff';
      paintArrowsCrosshair(g, point.x, point.y, color, crosshairState(point, st.state.ghosts, st.awarded, now) === 'over');
    }
  }
}

/** What a phone holds, for tests: the last state, the ghosts it draws and its marks. */
export function lensView(api) {
  const st = lenses.get(api);
  if (!st) return null;
  const now = clockOf(api);
  return {
    phase: st.state ? roundPhase(st.state.roundStart, now) : 'waiting',
    aimMode: st.state?.aimMode ?? null,
    ghosts: st.state ? st.state.ghosts.filter((g) => isAlive(g, now, st.awarded)).map((g) => ({ id: g.id, kind: g.kind, ...ghostPosition(g, now), alpha: fadeAlpha(g, now) })) : [],
    marks: st.marks.map(({ text: label, color, kind }) => ({ text: label, color, kind })),
    banner: st.state && st.state.rows.some((r) => r.phoneId === api.phoneId?.()) ? bannerOutcome(api.phoneId?.(), st.state.winners) : null,
    rows: st.state?.rows ?? [],
  };
}

/** The referee's state, for tests and the Simulator check. */
export function screenView(api) {
  const st = screens.get(api);
  if (!st) return null;
  const now = clockOf(api);
  const colorOf = colorOfScreen(api);
  const { phase, rows, winners } = view(st.game, now, colorOf);
  return {
    phase, aimMode: st.game.aimMode, ghosts: st.game.ghosts.length, effects: st.game.effects.map((e) => ({ ...e })), rows, winners,
    summary: phase === 'results' ? resultsSummary(rows, winners) : null,
    timeLeft: timeLeftSeconds(st.game.roundStart, now), urgent: isUrgent(st.game.roundStart, now),
    roundStart: st.game.roundStart, roundEnd: st.game.roundStart === null ? null : roundEnd(st.game.roundStart),
  };
}

export default {
  id: 'ghost-duel',
  scene: { ...SCENE },
  meta: { title: 'Ghost Duel' },
  // thumb before aim: the arrow pad sits opposite the shooting thumb. The screen picks the aim
  // mode, so the phone's own mode tool is hidden, and the app draws its own crosshair (red over a ghost).
  // zoom and numbers give every phone the Freeze and Zoom tools and the numbers panel.
  features: ['clock', 'thumb', { name: 'aim', options: { mode: 'phone', modes: ['phone'], crosshair: false } }, 'language', 'zoom', 'numbers'],
  screen: {
    background: BACKGROUND,
    setup(api) {
      screenState(api);
    },
    onJoin(phoneId, api) {
      const st = screenState(api);
      const now = clockOf(api);
      apply(st, { type: 'join', phoneId, now });
      const msg = snapshot(st.game, now, colorOfScreen(api));
      msg.rows = msg.rows.map((r) => ({ ...r, color: colorOfScreen(api)(r.phoneId) }));
      api.sendToPhone(phoneId, msg);
      st.sentKey = null;
    },
    onLeave(phoneId, api) {
      apply(screenState(api), { type: 'leave', phoneId });
    },
    onMessage(body, { from }, api) {
      if (typeof from !== 'string') return;
      const st = screenState(api);
      const shot = parseShot(body);
      if (shot) {
        apply(st, { type: 'shot', shot: { phoneId: from, ...shot }, now: clockOf(api) });
        return;
      }
      const named = parseName(body);
      if (named) {
        apply(st, { type: 'name', phoneId: from, name: named.name });
        st.sentKey = null;
      }
    },
    draw: drawScreen,
  },
  lens: {
    look: { accent: OVER_COLOR },
    setup: setupLens,
    draw: drawLens,
    onMessage: lensMessage,
  },
};
