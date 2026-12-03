// Mic: a small Test_App that lists the `mic` Feature. The lens layer shows
// how hard the player is blowing, and the app records the Blow events it
// gets, so tests (and authors) can see how an App uses the Feature_Api.
// Like every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** What the lens code saw: `events` is [{ type: 'start' | 'strength' | 'end', strength }]. */
export const seen = { events: [], api: null };

export default {
  id: 'mic-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Mic test app' },
  features: ['mic'],
  screen: {
    setup() {},
    draw(g, api) {
      g.fillStyle = '#1d2b3a';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
    },
  },
  lens: {
    setup(api) {
      const mic = api.features.mic;
      seen.api = mic;
      seen.events.length = 0;
      if (mic.state === 'unavailable') return;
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
