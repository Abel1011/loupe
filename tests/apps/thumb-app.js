// Thumb: a small Test_App for the `thumb` Feature. It lists `thumb` and
// `clock` (a second Feature whose tool must show up in the Tool_Column), and
// its lens code adds a big button and a small button through the Button_Slot.
// Each press and release is sent to the screen as `{ event, label }` on the
// App's channel, so a test sees that the App's handlers ran.
// Like every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

export default {
  id: 'thumb',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Thumb test app' },
  features: ['thumb', 'clock'],
  screen: {
    background: '#243b2c', // the letterbox matches the scene
    setup() {},
    draw(g, api) {
      g.fillStyle = '#243b2c';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
    },
  },
  lens: {
    setup(api) {
      const report = (event, label) => () => api.sendToHost({ event, label });
      api.buttonSlot({ label: 'Fire', size: 'big', onPress: report('press', 'Fire'), onRelease: report('release', 'Fire') });
      api.buttonSlot({ label: 'Jump', size: 'small', onPress: report('press', 'Jump'), onRelease: report('release', 'Jump') });
    },
    draw() {},
  },
};
