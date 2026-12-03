// Measure: a small Test_App that lists the `measure` Feature. The screen
// shows a plain scene for the phones to track; the guided Measurement_Run,
// the summary panel and the JSON download all come from the Feature. Like
// every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

export default {
  id: 'measure-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Measure test app' },
  features: ['measure'],
  screen: {
    background: '#1c2833', // the letterbox matches the scene
    setup() {},
    draw(g, api) {
      g.fillStyle = '#1c2833';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
    },
  },
  lens: {
    setup() {},
    draw() {},
  },
};
