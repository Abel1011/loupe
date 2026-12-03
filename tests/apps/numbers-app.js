// Numbers: a minimal Test_App that turns on the `numbers` Feature, for the
// tests of the Numbers_Panel. It draws a plain scene and a lens frame.
// Like every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

export default {
  id: 'numbers',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Numbers test app' },
  features: ['numbers'],
  screen: {
    background: '#20303f', // the letterbox matches the scene
    setup() {},
    draw(g, api) {
      g.fillStyle = '#20303f';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
    },
  },
  lens: {
    setup() {},
    draw(g, api) {
      g.strokeStyle = '#7fd';
      g.lineWidth = 12;
      g.strokeRect(200, 200, api.scene.width - 400, api.scene.height - 400);
    },
  },
};
