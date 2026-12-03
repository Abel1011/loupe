// Class mode: a small Test_App that lists the `class-mode` Feature. The
// screen shows the open Question and four answer boxes to aim at; tests (and
// teachers' apps) open and close Questions through the Feature_Api on
// `api.features['class-mode']`. Like every app, it imports only from
// lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

const { width: W, height: H } = DEFAULT_SCENE;

/** The four answer boxes, in Scene_Coordinates. */
export const BOXES = [
  { label: 'A', x: 0.1 * W, y: 0.3 * H, w: 0.35 * W, h: 0.25 * H, color: '#c0392b' },
  { label: 'B', x: 0.55 * W, y: 0.3 * H, w: 0.35 * W, h: 0.25 * H, color: '#2471a3' },
  { label: 'C', x: 0.1 * W, y: 0.62 * H, w: 0.35 * W, h: 0.25 * H, color: '#b7950b' },
  { label: 'D', x: 0.55 * W, y: 0.62 * H, w: 0.35 * W, h: 0.25 * H, color: '#1e8449' },
];

export default {
  id: 'class-mode-test',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Class mode test app' },
  features: ['class-mode'],
  screen: {
    setup() {},
    draw(g, api) {
      g.fillStyle = '#14202c';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      const question = api.features['class-mode'].question();
      g.fillStyle = '#fff';
      g.font = '48px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(question ? question.prompt : 'No question open', api.scene.width / 2, 0.15 * api.scene.height);
      for (const b of BOXES) {
        g.fillStyle = b.color;
        g.fillRect(b.x, b.y, b.w, b.h);
        g.fillStyle = '#fff';
        g.fillText(b.label, b.x + b.w / 2, b.y + b.h / 2);
      }
    },
  },
  lens: {
    setup() {},
    draw() {},
  },
};
