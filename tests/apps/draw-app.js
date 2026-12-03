// Draw: a small Test_App for the `draw` Feature. The screen shows a light
// board and counts the finished Strokes; the phone layer is a frame around the
// scene. Features come from the `features` list, so the app contains only
// content. Like every app, it imports only from lib/index.js and does nothing
// on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

let finished = [];

export default {
  id: 'draw',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Draw test app' },
  features: [{ name: 'draw', options: { width: 10 } }],
  screen: {
    background: '#f7f4ec', // the letterbox matches the scene
    setup(api) {
      finished = [];
      api.features.draw.onStroke((stroke) => finished.push(stroke));
    },
    draw(g, api) {
      g.fillStyle = '#f7f4ec';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      g.fillStyle = '#222';
      g.font = '56px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(`strokes: ${finished.length}`, api.scene.width / 2, 120);
    },
  },
  lens: {
    setup() {},
    draw(g, api) {
      g.strokeStyle = '#0af';
      g.lineWidth = 8;
      g.strokeRect(80, 80, api.scene.width - 160, api.scene.height - 160);
    },
  },
};
