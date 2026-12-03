// Tilt: a small Test_App that lists the `tilt` Feature. The lens layer draws
// a bar that turns with the roll, and the app records the Tilt_Readings it
// gets, so tests (and authors) can see how an App uses the Feature_Api.
// Like every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** What the lens code saw: `readings` is [{ roll, pitch }] from onTilt. */
export const seen = { readings: [], api: null };

export default {
  id: 'tilt-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Tilt test app' },
  features: ['tilt'],
  screen: {
    background: '#1d2b3a', // the letterbox matches the scene
    setup() {},
    draw(g, api) {
      g.fillStyle = '#1d2b3a';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
    },
  },
  lens: {
    setup(api) {
      const tilt = api.features.tilt;
      seen.api = tilt;
      seen.readings.length = 0;
      tilt.onTilt(({ roll, pitch }) => seen.readings.push({ roll, pitch }));
    },
    draw(g, api) {
      const { roll, pitch } = api.features.tilt;
      const { width, height } = api.scene;
      g.save();
      g.translate(width / 2, height / 2 + pitch * 2);
      g.rotate((roll * Math.PI) / 180);
      g.fillStyle = '#7fd';
      g.fillRect(-200, -10, 400, 20);
      g.restore();
    },
  },
};
