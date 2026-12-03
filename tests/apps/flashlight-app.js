// Flashlight: a small Test_App that lists the `flashlight` Feature. The lens
// layer shows whether the Torch is on, so tests (and authors) can see how an
// App reads the Feature_Api. Like every app, it imports only from
// lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** What the lens code saw: the Feature_Api. */
export const seen = { api: null };

export default {
  id: 'flashlight-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Flashlight test app' },
  features: ['flashlight'],
  screen: {
    background: '#2a2a1d', // the letterbox matches the scene
    setup() {},
    draw(g, api) {
      g.fillStyle = '#2a2a1d';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
    },
  },
  lens: {
    setup(api) {
      seen.api = api.features.flashlight;
    },
    draw(g, api) {
      const { width, height } = api.scene;
      g.fillStyle = api.features.flashlight.state === 'on' ? '#ffd24a' : '#556';
      g.fillRect(width / 2 - 100, height / 2 - 100, 200, 200);
    },
  },
};
