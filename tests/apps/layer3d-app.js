// Layer3d: a small Test_App that lists the `layer3d` Feature. Its lens code
// builds a few three.js objects in Scene_Space with the module the Feature
// offers (api.features.layer3d.THREE): a red pin flat on the screen (z = 0),
// a box standing in front of the screen (z > 0) and a ball behind it (z < 0).
// The screen draws a dark background with a light square under the pin, so a
// person sees where the pin belongs. Like every app, it imports only from
// lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** The scene point the pin sits on (z = 0). */
export const PIN = Object.freeze({ x: 1200, y: 400 });
/** Half the side of the pin, scene units. */
export const PIN_HALF = 40;

/** What the lens code saw: the Feature_Api, and the objects it added. */
export const seen = { api: null, objects: null, draws: 0 };

export default {
  id: 'layer3d-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: '3D layer test app' },
  features: ['layer3d'],
  screen: {
    background: '#1d2b3a', // the letterbox matches the scene
    setup() {},
    draw(g, api) {
      g.fillStyle = '#1d2b3a';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      g.fillStyle = '#dde';
      g.fillRect(PIN.x - PIN_HALF, PIN.y - PIN_HALF, 2 * PIN_HALF, 2 * PIN_HALF);
    },
  },
  lens: {
    setup(api) {
      const layer = api.features.layer3d;
      seen.api = layer;
      seen.draws = 0;
      seen.objects = null;
      // A Feature that could not start has only { state: 'unavailable', error }.
      if (!layer?.THREE) return;
      const { THREE } = layer;
      layer.add(new THREE.AmbientLight(0xffffff, 0.6));
      const sun = new THREE.DirectionalLight(0xffffff, 1.2);
      sun.position.set(0, -1, 2);
      layer.add(sun);

      // The pin: flat on the screen plane, facing the player.
      const pin = new THREE.Mesh(new THREE.PlaneGeometry(2 * PIN_HALF, 2 * PIN_HALF), new THREE.MeshBasicMaterial({ color: 0xff0000, side: THREE.DoubleSide }));
      pin.position.set(PIN.x, PIN.y, 0);
      // A box in front of the screen and a ball behind it, in scene units.
      const box = new THREE.Mesh(new THREE.BoxGeometry(200, 200, 200), new THREE.MeshStandardMaterial({ color: 0x33aaff }));
      box.position.set(500, 700, 300);
      const ball = new THREE.Mesh(new THREE.SphereGeometry(150, 24, 16), new THREE.MeshStandardMaterial({ color: 0xffaa33 }));
      ball.position.set(1500, 700, -400);
      for (const obj of [pin, box, ball]) layer.add(obj);
      seen.objects = { pin, box, ball };
    },
    draw() {
      seen.draws++;
    },
  },
};
