// Clock: a small Test_App for the `clock` Feature. A page flashes at a
// Room_Clock time the test picks with `flashAt(page, roomTime)`, and
// `flashes[page]` lists the Room_Clock times at which the flashes happened, so
// "the flash happens together" can be checked on every page. Features come
// from the `features` list, so the app contains only content. Like every app,
// it imports only from lib/index.js and does nothing on import.

import { DEFAULT_SCENE } from '../../lib/index.js';

/** Room_Clock times (ms) at which each page flashed. */
export const flashes = { screen: [], lens: [] };

const apis = { screen: null, lens: null };
const FLASH_MS = 150; // how long a flash stays lit

/** Schedules a flash on the 'screen' or 'lens' page at a Room_Clock time. Returns the cancel function. */
export function flashAt(page, roomTime) {
  const clock = apis[page].features.clock;
  return clock.scheduleAt(roomTime, () => flashes[page].push(clock.now()));
}

const lit = (page) => {
  const clock = apis[page].features.clock;
  return flashes[page].some((t) => clock.now() - t < FLASH_MS);
};

export default {
  id: 'clock',
  scene: { ...DEFAULT_SCENE },
  meta: { title: 'Clock test app' },
  features: [{ name: 'clock', options: { pollMs: 200 } }],
  screen: {
    setup(api) {
      apis.screen = api;
      flashes.screen = [];
    },
    draw(g, api) {
      g.fillStyle = lit('screen') ? '#fff' : '#222';
      g.fillRect(0, 0, api.scene.width, api.scene.height);
    },
  },
  lens: {
    setup(api) {
      apis.lens = api;
      flashes.lens = [];
    },
    draw(g, api) {
      g.strokeStyle = lit('lens') ? '#fff' : '#0af';
      g.lineWidth = 8;
      g.strokeRect(80, 80, api.scene.width - 160, api.scene.height - 160);
    },
  },
};
