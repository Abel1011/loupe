// Faint markers: a small Test_App for the `faint-markers` Feature. The screen
// fills the scene with the light Marker colour, so the faint Markers blend
// into it; the lens draws a frame around the scene, so a person can see the
// layer stay glued to the screen.
//
// The default export lists the Feature without options (the 36-level default
// colours). faintMarkersApp({ dark, light }) gives the same app with colours
// of your own, for example a Faint_Contrast of 32.
// Imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** The default light colour of `faint-markers`, used as the scene background. */
const DEFAULT_LIGHT = '#c8c8c8';

/** The Test_App with the given Feature options ({} for the defaults). */
export function faintMarkersApp(options = {}) {
  const background = options.light ?? DEFAULT_LIGHT;
  return {
    id: 'faint-markers-test',
    scene: { ...DEFAULT_SCENE },
    meta: { title: 'Faint markers test app' },
    features: Object.keys(options).length ? [{ name: 'faint-markers', options }] : ['faint-markers'],
    screen: {
      background, // the letterbox matches the scene (the light colour)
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
