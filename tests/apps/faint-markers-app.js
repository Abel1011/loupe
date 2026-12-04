// Faint markers: a small Test_App for the `faint-markers` Feature. The screen
// fills the scene with its dark background, which is also the dark Marker
// colour, so the faint Markers blend into it; the lens draws a frame around
// the scene, so a person can see the layer stay glued to the screen.
//
// The default export lists the Feature without options (colours from the
// background, 36 levels apart). faintMarkersApp({ dark, light }) gives the
// same app with colours of your own, for example a Faint_Contrast of 32, and
// uses the dark one as its background.
// Imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** The scene background, the same as the library's default `screen.background`. */
const DEFAULT_BACKGROUND = '#10141c';

/** The Test_App with the given Feature options ({} for the defaults). */
export function faintMarkersApp(options = {}) {
  const background = options.dark ?? DEFAULT_BACKGROUND;
  return {
    id: 'faint-markers-test',
    scene: { ...DEFAULT_SCENE },
    meta: { title: 'Faint markers test app' },
    features: Object.keys(options).length ? [{ name: 'faint-markers', options }] : ['faint-markers'],
    screen: {
      background, // the letterbox matches the scene
      setup() {},
      draw(g, api) {
        g.fillStyle = background;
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
}

export default faintMarkersApp();
