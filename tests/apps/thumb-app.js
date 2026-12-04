// Thumb: a small Test_App for the `thumb` Feature. It lists `thumb` and
// `clock` (a second Feature whose tool must show up in the Tool_Column), and
// its lens code adds a big button and a small button through the Button_Slot.
// Each press and release is sent to the screen as `{ event, label }` on the
// App's channel, so a test sees that the App's handlers ran. The screen shows
// how many times each button was pressed and lights the one held down, so a
// person checking by hand sees every press arrive.
// Like every app, it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

const BUTTONS = ['Fire', 'Jump'];
const presses = { Fire: 0, Jump: 0 };
const down = { Fire: false, Jump: false };

export default {
  id: 'thumb',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Thumb test app' },
  features: ['thumb', 'clock'],
  screen: {
    background: '#243b2c', // the letterbox matches the scene
    setup() {},
    onMessage(body) {
      if (!body || !BUTTONS.includes(body.label)) return;
      if (body.event === 'press') {
        presses[body.label]++;
        down[body.label] = true;
      } else if (body.event === 'release') {
        down[body.label] = false;
      }
    },
    draw(g, api) {
      const { width, height } = api.scene;
      g.fillStyle = '#243b2c';
      g.fillRect(0, 0, width, height);
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      BUTTONS.forEach((label, i) => {
        const x = width * (0.2 + 0.3 * i); // left of the join panel
        g.fillStyle = down[label] ? '#ffd54a' : '#1b2a20';
        g.beginPath();
        g.arc(x, height * 0.45, height * 0.18, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = down[label] ? '#000' : '#fff';
        g.font = '700 72px system-ui, sans-serif';
        g.fillText(label, x, height * 0.45);
        g.fillStyle = '#fff';
        g.font = '48px system-ui, sans-serif';
        g.fillText(`pressed ${presses[label]}`, x, height * 0.75);
      });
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
