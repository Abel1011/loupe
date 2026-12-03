// Features: a small Test_App that lists optional Features, for the tests of
// the Feature extension points. It lists two Features that run on both pages
// and one that runs only on the lens, so a test sees which ones each page
// loads and in which order. Tests replace the real Feature_Modules with the
// probe Feature (tests/features/probe-feature.js) through `importFeature`.
// Like every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** Names of the Feature_Apis the page gave the App, in order. */
const featureNames = (api) => Object.keys(api.features ?? {});

export default {
  id: 'features',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Features test app' },
  // Screen: clock, numbers. Lens: clock, tilt, numbers.
  features: ['clock', 'tilt', { name: 'numbers', options: { label: 'second' } }],
  screen: {
    background: '#1d2b3a', // the letterbox matches the scene
    setup() {},
    draw(g, api) {
      g.fillStyle = '#1d2b3a';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
      g.fillStyle = '#fff';
      g.font = '64px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText(`features: ${featureNames(api).join(', ') || 'none'}`, api.scene.width / 2, api.scene.height / 2);
    },
  },
  lens: {
    setup() {},
    draw(g, api) {
      g.strokeStyle = '#7fd';
      g.lineWidth = 12;
      g.strokeRect(200, 200, api.scene.width - 400, api.scene.height - 400);
    },
  },
};
