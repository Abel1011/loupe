// Marker size: a small Test_App that lists the `marker-size` Feature. It draws
// a plain scene and a frame around the lens layer, so a person (or a test) can
// see the layer stay glued to the screen while the Markers change size.
// Like every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

export default {
  id: 'marker-size-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Marker size test app' },
  features: ['marker-size'],
  screen: {
    setup() {},
    draw(g, api) {
      g.fillStyle = '#1d2b3a';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
    },
  },
  lens: {
    setup() {},
    draw(g, api) {
      const { width, height } = api.scene;
      g.strokeStyle = '#7fd';
      g.lineWidth = 6;
      g.strokeRect(3, 3, width - 6, height - 6);
    },
  },
};
