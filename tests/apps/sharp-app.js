// Sharp: a small Test_App for the `sharp` Feature. The screen shows a coloured
// board with lines of small text to read from far away; the phone layer is a
// small ring in the middle, so the Sharp_Copy under it stays visible. The
// board colour comes from `look`, which tests change to change the scene.
// Imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** What the screen draws; tests change `background` to change the scene. */
export const look = { background: '#1f9d55' };

export default {
  id: 'sharp',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Sharp copy test app' },
  features: ['sharp'],
  screen: {
    background: look.background, // the letterbox matches the scene as first drawn
    setup() {},
    draw(g, api) {
      const { width, height } = api.scene;
      g.fillStyle = look.background;
      g.fillRect(0, 0, width, height);
      g.fillStyle = '#f4f4f0';
      g.textAlign = 'center';
      g.font = '28px system-ui, sans-serif';
      for (let i = 0; i < 8; i++) {
        g.fillText(`Line ${i + 1}: small text that is hard to read from across the room`, width / 2, 300 + i * 48);
      }
    },
  },
  lens: {
    setup() {},
    draw(g, api) {
      g.strokeStyle = '#ffd23f';
      g.lineWidth = 6;
      g.beginPath();
      g.arc(api.scene.width / 2, api.scene.height / 2, 40, 0, Math.PI * 2);
      g.stroke();
    },
  },
};
