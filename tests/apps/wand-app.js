// Wand: a small Test_App that lists the `wand` Feature. The screen shows a
// dark scene and the gestures it heard; the lens records the gestures and the
// taps it gets, so tests (and authors) can see how an App uses the
// Feature_Api. Like every app, it imports only from lib/index.js and does
// nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** What the App saw. screen: gestures with the phone id; lens: gestures and taps (with their source). */
export const seen = { screen: [], lens: [], taps: [] };

export default {
  id: 'wand-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Wand test app' },
  features: ['wand'],
  screen: {
    background: '#14202c', // the letterbox matches the scene
    setup(api) {
      seen.screen.length = 0;
      const wand = api.features.wand;
      for (const on of ['onFlick', 'onTwist', 'onShake']) wand[on]((event) => seen.screen.push(event));
    },
    draw(g, api) {
      g.fillStyle = '#14202c';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      g.fillStyle = '#fff';
      g.font = '48px system-ui, sans-serif';
      g.textAlign = 'center';
      const last = seen.screen.at(-1);
      g.fillText(last ? `${last.kind} ${last.direction ?? ''}` : 'point, flick, twist or shake', api.scene.width / 2, 100);
    },
  },
  lens: {
    setup(api) {
      seen.lens.length = 0;
      seen.taps.length = 0;
      const wand = api.features.wand;
      for (const on of ['onFlick', 'onTwist', 'onShake']) wand[on]((event) => seen.lens.push(event));
    },
    draw() {},
    onTap(event) {
      seen.taps.push(event);
    },
  },
};
