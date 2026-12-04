// Mic: a small Test_App that lists the `mic` Feature. The lens layer shows
// how hard the player is blowing, and the app records the Blow events it
// gets, so tests (and authors) can see how an App uses the Feature_Api.
// Like every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** What the lens code saw: `events` is [{ type: 'start' | 'strength' | 'end', strength }]. */
export const seen = { events: [], api: null };

// ---- what a person checks by hand ------------------------------------------
// The phone shows a large level bar and a large BLOW label that lights up only
// during a Blow. On the real pages the phone also tells the screen its level
// and Blow state (small messages, at most 5 a second, numbers only, never
// audio), and the screen shows them too.

const FONT = '700 30px/1.35 ui-monospace, Consolas, monospace';
const PHONE_FONT = '700 15px/1.3 ui-monospace, Consolas, monospace'; // phone panels: small, so they never cover the aim or the controls
const SEND_MS = 200;
const levels = new Map(); // phone id -> { level, blowing } as the screen last heard it

/** The text line about the microphone: what to do, or its state. */
export function describeMic(state) {
  if (state === 'on') return 'microphone on: blow into the phone';
  if (state === 'asking') return 'asking for the microphone...';
  if (state === 'unavailable') return 'microphone unavailable';
  return 'press "Microphone", then blow';
}

/** A bar of `width` characters for a level from 0 to 1. */
export function levelBar(level, width = 20) {
  const filled = Math.round(Math.min(Math.max(level, 0), 1) * width);
  return '#'.repeat(filled) + '.'.repeat(width - filled);
}

/** The phone's large level bar and BLOW label. Only on the real /lens page (null elsewhere, for example in tests). */
function makeLensHud(mic) {
  const doc = globalThis.document;
  if (!doc?.body || !/^\/lens(\.html)?\/?$/.test(globalThis.location?.pathname ?? '')) return null;
  const box = doc.createElement('div');
  Object.assign(box.style, {
    position: 'fixed', left: '8px', width: '45%', top: 'calc(64px + env(safe-area-inset-top, 0px))', zIndex: '20', padding: '6px 10px', borderRadius: '8px',
    background: 'rgba(0, 0, 0, 0.75)', color: '#fff', font: PHONE_FONT, boxSizing: 'border-box', pointerEvents: 'none',
  });
  const state = doc.createElement('div');
  const track = doc.createElement('div');
  Object.assign(track.style, { height: '16px', background: '#333', margin: '6px 0' });
  const fill = doc.createElement('div');
  Object.assign(fill.style, { height: '100%', width: '0%', background: '#7fd' });
  track.appendChild(fill);
  const blow = doc.createElement('div');
  blow.textContent = 'BLOW';
  Object.assign(blow.style, { font: '900 36px/1.1 ui-monospace, Consolas, monospace', textAlign: 'center', borderRadius: '10px' });
  box.append(state, track, blow);
  doc.body.appendChild(box);
  return () => {
    const blowing = mic.blowing;
    const text = `${describeMic(mic.state)} (level ${Math.round(mic.level * 100)}%)`;
    if (state.textContent !== text) state.textContent = text;
    fill.style.width = `${Math.round(mic.level * 100)}%`;
    fill.style.background = blowing ? '#f96' : '#7fd';
    blow.style.background = blowing ? '#f96' : '#222';
    blow.style.color = blowing ? '#000' : '#555';
    return { level: Math.round(mic.level * 100) / 100, blowing };
  };
}

export default {
  id: 'mic-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Mic test app' },
  features: ['mic'],
  screen: {
    background: '#1d2b3a', // the letterbox matches the scene
    setup() {
      levels.clear();
    },
    draw(g, api) {
      const { width, height } = api.scene;
      g.fillStyle = '#1d2b3a';
      g.fillRect(0, 0, width, height);
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = '700 60px ui-monospace, Consolas, monospace';
      g.fillText('MIC: blow into a phone', width / 2, height * 0.12);
      const rows = [...levels.entries()].slice(0, 4);
      if (!rows.length) g.fillText('no level from any phone yet', width / 2, height * 0.4);
      rows.forEach(([id, { level, blowing }], i) => {
        const y = height * (0.3 + 0.17 * i);
        g.fillStyle = blowing ? '#f96' : '#fff';
        g.font = '700 56px ui-monospace, Consolas, monospace';
        g.fillText(`${id} ${levelBar(level)} ${blowing ? 'BLOW' : '    '}`, width / 2, y);
      });
    },
    onMessage(body, { from }) {
      if (!body || !Number.isFinite(body.level) || typeof from !== 'string') return;
      levels.set(from, { level: body.level, blowing: body.blowing === true });
    },
    onLeave(phoneId) {
      levels.delete(phoneId);
    },
  },
  lens: {
    setup(api) {
      const mic = api.features.mic;
      seen.api = mic;
      seen.events.length = 0;
      const refresh = makeLensHud(mic); // also on a phone without a microphone, so it says so
      if (mic.state === 'unavailable') {
        refresh?.(); // shows the reason once; there is nothing to measure
        return;
      }
      if (refresh) {
        let sent = '';
        let sentAt = 0;
        setInterval(() => {
          const body = refresh();
          const key = JSON.stringify(body);
          const now = Date.now();
          if (key === sent || now - sentAt < SEND_MS) return;
          sent = key;
          sentAt = now;
          api.sendToHost(body);
        }, 50);
      }
      mic.onBlowStart(({ strength }) => seen.events.push({ type: 'start', strength }));
      mic.onBlowStrength(({ strength }) => seen.events.push({ type: 'strength', strength }));
      mic.onBlowEnd(({ strength }) => seen.events.push({ type: 'end', strength }));
    },
    draw(g, api) {
      const mic = api.features.mic;
      const { width, height } = api.scene;
      g.fillStyle = mic.blowing ? '#f96' : '#7fd';
      const size = 100 + 400 * (mic.strength ?? 0);
      g.fillRect(width / 2 - size / 2, height / 2 - size / 2, size, size);
    },
  },
};
