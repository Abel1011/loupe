// Showcase: a small Test_App that lists the `showcase` Feature (which brings
// `layer3d` with it). The lens code adds two three.js objects inside the
// screen (z <= 0): a cube and a ball, built with the module the Feature
// offers (api.features.layer3d.THREE). The screen draws a dark background
// and, for each object the Feature says is held or dropped, a coloured
// marker, so a person sees which objects left the screen. The lens shows a
// one-line hint on how to touch the objects under them. Like every app, it
// imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** The objects and where they rest, in Scene_Space (z <= 0: inside the screen). */
export const OBJECTS = Object.freeze([
  Object.freeze({ id: 'cube', rest: Object.freeze({ x: 700, y: 540, z: -200 }), size: 200 }),
  Object.freeze({ id: 'ball', rest: Object.freeze({ x: 1300, y: 540, z: -300 }), size: 150 }),
]);

/** The hint the lens draws under the objects, glued to the screen. */
export const LENS_HINT = 'tap or drag an object to take it out · drag to move · pinch to resize';

/**
 * What the pages saw: the three.js objects of each lens (keyed by that lens's
 * layer3d Feature_Api), the changes the screen was told about, and the marks
 * the screen drew last.
 */
export const seen = { lenses: new Map(), changes: [], marks: [] };

export default {
  id: 'showcase-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Showcase test app' },
  features: ['showcase'],
  screen: {
    background: '#1d2b3a', // the letterbox matches the scene
    setup(api) {
      seen.changes = [];
      seen.marks = [];
      api.features.showcase.onChange((change) => seen.changes.push(change));
    },
    draw(g, api) {
      g.fillStyle = '#1d2b3a';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      seen.marks = [];
      for (const o of api.features.showcase.objects()) {
        // Held objects show the colour of the Phone that holds them; dropped ones show white.
        const color = o.state === 'held' ? o.color : '#ffffff';
        seen.marks.push({ id: o.id, state: o.state, color });
        const rest = OBJECTS.find((x) => x.id === o.id)?.rest;
        if (!rest) continue;
        g.strokeStyle = color;
        g.lineWidth = 8;
        g.strokeRect(rest.x - 100, rest.y - 100, 200, 200);
      }
    },
  },
  lens: {
    setup(api) {
      const layer = api.features.layer3d;
      const showcase = api.features.showcase;
      if (!layer?.THREE || !showcase?.add) return;
      const { THREE } = layer;
      layer.add(new THREE.AmbientLight(0xffffff, 0.8));
      const cube = new THREE.Mesh(new THREE.BoxGeometry(200, 200, 200), new THREE.MeshStandardMaterial({ color: 0x33aaff }));
      const ball = new THREE.Mesh(new THREE.SphereGeometry(75, 24, 16), new THREE.MeshStandardMaterial({ color: 0xffaa33 }));
      showcase.add('cube', cube, OBJECTS[0].rest);
      showcase.add('ball', ball, OBJECTS[1].rest);
      seen.lenses.set(layer, { cube, ball });
    },
    draw(g, api) {
      g.fillStyle = '#ffffff';
      g.font = '600 52px system-ui, sans-serif'; // as large as one line across the scene allows
      g.textAlign = 'center';
      g.fillText(LENS_HINT, api.scene.width / 2, api.scene.height - 120);
    },
  },
};
