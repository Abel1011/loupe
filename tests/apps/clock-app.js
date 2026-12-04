// Clock: a small Test_App for the `clock` Feature. A page flashes at a
// Room_Clock time the test picks with `flashAt(page, roomTime)`, and
// `flashes[page]` lists the Room_Clock times at which the flashes happened, so
// "the flash happens together" can be checked on every page. Features come
// from the `features` list, so the app contains only content. Like every app,
// it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** Room_Clock times (ms) at which each page flashed. */
export const flashes = { screen: [], lens: [] };

const apis = { screen: null, lens: null };
const FLASH_MS = 150; // how long a flash stays lit

/** Schedules a flash on the 'screen' or 'lens' page at a Room_Clock time. Returns the cancel function. */
export function flashAt(page, roomTime) {
  const clock = apis[page].features.clock;
  return clock.scheduleAt(roomTime, () => flashes[page].push(clock.now()));
}

const lit = (page) => {
  const clock = apis[page].features.clock;
  if (typeof clock.now !== 'function') return false;
  return flashes[page].some((t) => clock.now() - t < FLASH_MS);
};

// ---- what a person checks by hand ------------------------------------------
// "Flash in 2 s" on the screen or on a phone flashes the screen and every
// phone at the same Room_Clock time. The page that is pressed picks
// roomTime = now() + 2000 and sends it on the app's own channel; the screen
// relays a phone's request to every phone. Large text shows the sync state
// and the countdown on both pages.

const FLASH_DELAY_MS = 2000;
const scheduled = { screen: new Set(), lens: new Set() }; // roomTimes already scheduled, so a repeat flashes once
const pending = { screen: null, lens: null }; // the next flash, in Room_Clock ms

/** "synced, offset 12.3 ms, 4 pairs" or the reason there is no sync yet. */
export function describeSync({ synced, offset, pairs }) {
  if (!synced) return 'not synced yet (waiting for the screen)';
  return `synced, offset ${(Math.round(offset * 10) / 10).toFixed(1)} ms, ${pairs} pair${pairs === 1 ? '' : 's'}`;
}

/** "flash in 1.4 s", "FLASH!" or "no flash planned". */
export function describeFlash({ pendingAt, now, litNow }) {
  if (litNow) return 'FLASH!';
  if (pendingAt === null || pendingAt - now <= 0) return 'no flash planned';
  return `flash in ${((pendingAt - now) / 1000).toFixed(1)} s`;
}

function schedule(page, roomTime) {
  if (!apis[page] || scheduled[page].has(roomTime)) return;
  scheduled[page].add(roomTime);
  pending[page] = roomTime;
  flashAt(page, roomTime);
}

/**
 * Flashes the screen and every phone `delayMs` from now (the button's action).
 * `page` is the page that is pressed: 'screen' or 'lens'. Returns the Room_Clock
 * time of the flash, or null when the clock is not available.
 */
export function requestFlash(page, delayMs = FLASH_DELAY_MS) {
  const api = apis[page];
  const clock = api?.features.clock;
  if (typeof clock?.now !== 'function') return null;
  const roomTime = clock.now() + delayMs;
  if (page === 'screen') {
    schedule('screen', roomTime);
    api.sendToAll({ flashAt: roomTime });
  } else {
    api.sendToHost({ flashAt: roomTime }); // the screen sends it back to every phone, this one included
  }
  return roomTime;
}

const isTime = (body) => Boolean(body) && Number.isFinite(body.flashAt);

function status(page) {
  const api = apis[page];
  const clock = api?.features.clock;
  if (typeof clock?.now !== 'function') return ['CLOCK', 'clock Feature not available'];
  const now = clock.now();
  const flash = describeFlash({ pendingAt: pending[page], now, litNow: lit(page) });
  const sync = page === 'screen'
    ? 'this screen IS the Room_Clock (offset 0)'
    : describeSync({ synced: clock.synced(), offset: clock.offset(), pairs: clock.pairCount() });
  return [page === 'screen' ? 'CLOCK: SCREEN' : 'CLOCK: PHONE', sync, flash];
}

const FONT = '700 30px/1.35 ui-monospace, Consolas, monospace';
const PHONE_FONT = '700 15px/1.3 ui-monospace, Consolas, monospace'; // phone panels: small, so they never cover the aim or the controls

/** The phone's text panel and buttons, only on the real /lens page (null elsewhere, for example in tests). */
function makeLensHud(buttons) {
  const doc = globalThis.document;
  if (!doc?.body || !/^\/lens(\.html)?\/?$/.test(globalThis.location?.pathname ?? '')) return null;
  const box = doc.createElement('div');
  Object.assign(box.style, {
    position: 'fixed', left: '8px', maxWidth: '55%', top: 'calc(64px + env(safe-area-inset-top, 0px))', zIndex: '20', padding: '6px 10px', borderRadius: '8px',
    background: 'rgba(0, 0, 0, 0.75)', color: '#fff', font: PHONE_FONT, whiteSpace: 'pre-wrap', boxSizing: 'border-box',
  });
  const text = doc.createElement('div');
  box.appendChild(text);
  for (const [label, press] of buttons) {
    const b = doc.createElement('button');
    b.setAttribute('type', 'button');
    b.textContent = label;
    Object.assign(b.style, { display: 'block', width: '100%', minHeight: '44px', marginTop: '6px', font: PHONE_FONT, background: '#0af', color: '#000', border: '0', borderRadius: '10px' });
    b.addEventListener('click', press);
    box.appendChild(b);
  }
  doc.body.appendChild(box);
  return {
    show(lines, flash) {
      const joined = lines.join('\n');
      if (text.textContent !== joined) text.textContent = joined;
      box.style.background = flash ? '#fff' : '#000';
      box.style.color = flash ? '#000' : '#fff';
    },
  };
}

/** The screen's button, placed in the scene's lower middle. Only on the real /screen page. */
function makeScreenButton(label, press) {
  const doc = globalThis.document;
  if (!doc?.body || !/^\/screen(\.html)?\/?$/.test(globalThis.location?.pathname ?? '')) return () => {};
  const b = doc.createElement('button');
  b.setAttribute('type', 'button');
  b.textContent = label;
  Object.assign(b.style, {
    position: 'fixed', zIndex: '20', minWidth: '320px', minHeight: '72px', font: FONT, background: '#0af', color: '#000', border: '0', borderRadius: '10px',
  });
  b.addEventListener('click', press);
  doc.body.appendChild(b);
  // Follow the scene: centred, at 85% of its height.
  return () => {
    const canvas = doc.querySelector('canvas.loupe-screen-canvas');
    const [w, h, k, x, y] = (canvas?.dataset.scene ?? '').split(' ').map(Number);
    const dpr = globalThis.devicePixelRatio || 1;
    if (![w, h, k, x, y].every(Number.isFinite)) return;
    b.style.left = `${x / dpr + (w * k) / dpr / 2 - 160}px`;
    b.style.top = `${y / dpr + 0.82 * ((h * k) / dpr)}px`;
  };
}

function drawLines(g, api, lines, flash) {
  const { width, height } = api.scene;
  g.fillStyle = flash ? '#fff' : '#222';
  g.fillRect(0, 0, width, height);
  g.fillStyle = flash ? '#000' : '#fff';
  g.font = '700 64px ui-monospace, Consolas, monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  lines.forEach((line, i) => g.fillText(line, width / 2, height * (0.18 + 0.14 * i)));
}

let placeScreenButton = () => {};

export default {
  id: 'clock',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Clock test app' },
  features: [{ name: 'clock', options: { pollMs: 200 } }],
  screen: {
    background: '#222', // the letterbox matches the scene
    setup(api) {
      apis.screen = api;
      flashes.screen = [];
      scheduled.screen.clear();
      pending.screen = null;
      placeScreenButton = makeScreenButton('Flash in 2 s', () => requestFlash('screen'));
    },
    draw(g, api) {
      placeScreenButton();
      const lines = status('screen');
      lines.push(`phones connected: ${api.phones().length}`);
      drawLines(g, api, lines, lit('screen'));
    },
    onMessage(body, info, api) {
      if (!isTime(body)) return;
      schedule('screen', body.flashAt); // a phone asked: the screen flashes too
      api.sendToAll({ flashAt: body.flashAt });
    },
  },
  lens: {
    setup(api) {
      apis.lens = api;
      flashes.lens = [];
      scheduled.lens.clear();
      pending.lens = null;
      const hud = makeLensHud([['Flash in 2 s', () => requestFlash('lens')]]);
      if (hud) setInterval(() => hud.show(status('lens'), lit('lens')), 50);
    },
    draw(g, api) {
      g.strokeStyle = lit('lens') ? '#fff' : '#0af';
      g.lineWidth = 8;
      g.strokeRect(80, 80, api.scene.width - 160, api.scene.height - 160);
    },
    onMessage(body) {
      if (isTime(body)) schedule('lens', body.flashAt);
    },
  },
};
