// The `thumb` Feature on the Lens_Page, through the page handle and what a
// person does: presses on tools and buttons, a resized view, a restart. The
// real `thumb` module runs; `clock` is a small stand-in that adds one tool.
//
// To test your own Feature the same way: start the lens with a frame source
// and `importFeature`, then look at the controls in the page and press them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startLens, blockIndexForScreen } from '../../lib/index.js';
import thumbApp from '../apps/thumb-app.js';
import { startTestServer, host, until } from '../helpers.js';
import { createFakeWindow, createFakeStorage } from '../fake-dom.js';

const VIEW_W = 400;
const VIEW_H = 800;
const SIDE_KEY = 'loupe:thumb:side';

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

/** A stand-in for the `clock` Feature: it only adds one tool. */
const clockStandIn = {
  start(ctx) {
    const remove = ctx.toolSlot({ label: 'Clock', icon: 'C' });
    return { api: {}, stop: remove };
  },
};

/** Replaces `localStorage` for one test; returns the storage and a restore function. */
function withStorage(initial = {}) {
  const storage = createFakeStorage(initial);
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => storage });
  return {
    storage,
    restore() {
      if (before) Object.defineProperty(globalThis, 'localStorage', before);
      else delete globalThis.localStorage;
    },
  };
}

const boxOf = (el) => ({ left: parseFloat(el.style.left), top: parseFloat(el.style.top), width: parseFloat(el.style.width), height: parseFloat(el.style.height) });
const centre = (b) => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 });
const overlap = (a, b) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
const pointer = (type, t) => ({ type, pointerId: 1, clientX: 0, clientY: 0, timeStamp: t, preventDefault() {}, stopPropagation() {} });

/** A camera that shows nothing: the controls do not need the screen in view. */
function blankCamera(doc) {
  const picture = doc.createElement('canvas');
  picture.width = VIEW_W;
  picture.height = VIEW_H;
  return { picture, grab: () => null };
}

/** Starts the lens on a room with the real `thumb` and the Test_App. */
async function startSession(room) {
  const { win, doc } = createFakeWindow();
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  // A ResizeObserver double: the test calls `resize()` after changing the root's size.
  const observers = [];
  win.ResizeObserver = class {
    constructor(fn) {
      observers.push(fn);
    }
    observe() {}
    disconnect() {}
  };
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  const screen = await host(server, room);
  const log = { api: null };
  const app = {
    ...thumbApp,
    lens: {
      ...thumbApp.lens,
      setup(api) {
        log.api = api;
        thumbApp.lens.setup(api);
      },
    },
  };
  const lens = await startLens({
    root, app, room, location, search: new URLSearchParams(),
    frameSource: blankCamera(doc),
    importFeature: async (name) => (name === 'thumb' ? import('../../lib/features/thumb/index.js') : clockStandIn),
  });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block === blockIndexForScreen(screen.number) && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
  const controls = () => ({
    tools: root.findAll('loupe-tool'),
    buttons: root.findAll('loupe-button'),
  });
  return {
    root, win, screen, lens, log, controls,
    resize(w, h) {
      root.clientWidth = w;
      root.clientHeight = h;
      for (const fn of observers) fn([]);
    },
    async close() {
      lens.stop();
      await screen.client.close();
    },
  };
}

const labelOf = (tool) => tool.getAttribute('aria-label');

test('thumb: only the enabled Features\' tools show, and the buttons sit within reach of the right thumb', async () => {
  const mem = withStorage();
  const s = await startSession('thumb-reach');
  try {
    const { tools, buttons } = s.controls();
    assert.deepEqual(tools.map(labelOf), ['Switch hand (now right)', 'Clock'], 'the tools of the enabled Features only');
    assert.deepEqual(buttons.map((b) => b.textContent), ['Fire', 'Jump']);
    const [fire, jump] = buttons.map(boxOf);
    assert.ok(fire.width >= 72 && fire.height >= 72, 'the big button is at least 72 x 72');
    assert.ok(centre(fire).y >= 0.75 * VIEW_H, 'in the lowest quarter');
    assert.ok(VIEW_W - centre(fire).x <= 0.3 * VIEW_W, 'within 30% of the right edge');
    assert.ok(jump.width >= 48 && jump.height >= 48);

    const toolBoxes = tools.map(boxOf);
    const all = [fire, jump, ...toolBoxes];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) assert.equal(overlap(all[i], all[j]), false, `controls ${i} and ${j} do not overlap`);
    }
    for (const t of toolBoxes) {
      assert.ok(VIEW_W - (t.left + t.width) <= 16, 'a tool at the right edge');
      assert.ok(t.top + t.height <= Math.min(fire.top, jump.top), 'above the buttons');
    }
    assert.equal(mem.storage.getItem(SIDE_KEY), null, 'nothing is stored before the player chooses');
  } finally {
    await s.close();
    mem.restore();
  }
});

test('thumb: switching the Holding_Side mirrors the controls and is remembered after a restart', async () => {
  const mem = withStorage();
  const first = await startSession('thumb-switch-1');
  try {
    const before = first.controls().buttons.map(boxOf);
    first.controls().tools[0].click();
    const { tools, buttons } = first.controls();
    const after = buttons.map(boxOf);
    assert.equal(labelOf(tools[0]), 'Switch hand (now left)');
    for (let i = 0; i < before.length; i++) {
      assert.ok(Math.abs(after[i].left - (VIEW_W - before[i].left - before[i].width)) < 1e-6, `button ${i} is mirrored`);
      assert.ok(Math.abs(after[i].top - before[i].top) < 1e-6);
    }
    assert.ok(boxOf(tools[0]).left <= 16, 'the Tool_Column is on the left edge');
    assert.equal(mem.storage.getItem(SIDE_KEY), 'left');
    assert.equal(first.lens.features.thumb.holdingSide(), 'left');
  } finally {
    await first.close();
  }
  // A restart on the same phone: the choice is still there.
  const second = await startSession('thumb-switch-2');
  try {
    const [fire] = second.controls().buttons.map(boxOf);
    assert.ok(centre(fire).x <= 0.3 * VIEW_W, 'the big button starts on the left');
    second.controls().tools[0].click();
    assert.equal(mem.storage.getItem(SIDE_KEY), 'right');
  } finally {
    await second.close();
    mem.restore();
  }
});

test('thumb: blocked storage does not stop the switch', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('storage is blocked');
    },
  });
  const s = await startSession('thumb-blocked');
  try {
    s.controls().tools[0].click();
    assert.equal(s.lens.features.thumb.holdingSide(), 'left');
  } finally {
    await s.close();
    if (before) Object.defineProperty(globalThis, 'localStorage', before);
    else delete globalThis.localStorage;
  }
});

test('thumb: the layout follows a resized view and a changed number of buttons', async () => {
  const mem = withStorage();
  const s = await startSession('thumb-relayout');
  try {
    const [fire] = s.controls().buttons.map(boxOf);
    s.resize(700, 420);
    const [moved] = s.controls().buttons.map(boxOf);
    assert.notDeepEqual(moved, fire, 'the big button moved with the view');
    assert.ok(centre(moved).y >= 0.75 * 420 && centre(moved).y <= 420, 'still in the lowest quarter of the new view');
    assert.ok(700 - centre(moved).x <= 0.3 * 700);

    // Another button: the new one lands on the arc without overlapping the others.
    const remove = s.log.api.buttonSlot({ label: 'Duck', size: 'small', onPress() {} });
    const { buttons, tools } = s.controls();
    assert.equal(buttons.length, 3);
    const boxes = [...buttons, ...tools].map(boxOf);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) assert.equal(overlap(boxes[i], boxes[j]), false, `controls ${i} and ${j} do not overlap`);
    }
    for (const t of tools.map(boxOf)) assert.ok(t.top + t.height <= Math.min(...buttons.map(boxOf).map((b) => b.top)), 'the Tool_Column stays above the arc');
    remove();
    assert.equal(s.controls().buttons.length, 2);
  } finally {
    await s.close();
    mem.restore();
  }
});

test('thumb: a press and a release on a button reach the App\'s handlers', async () => {
  const mem = withStorage();
  const s = await startSession('thumb-press');
  try {
    const [fire, jump] = s.controls().buttons;
    fire.fire('pointerdown', pointer('pointerdown', 10));
    const press = await s.screen.client.waitFor((m) => m.t === 'up' && m.body?.event === 'press', 2000, 'the press');
    assert.equal(press.body.label, 'Fire');
    fire.fire('pointerup', pointer('pointerup', 80));
    const release = await s.screen.client.waitFor((m) => m.t === 'up' && m.body?.event === 'release', 2000, 'the release');
    assert.equal(release.body.label, 'Fire');
    jump.fire('pointerdown', pointer('pointerdown', 120));
    const jumped = await s.screen.client.waitFor((m) => m.t === 'up' && m.body?.label === 'Jump', 2000, 'the second button');
    assert.equal(jumped.body.event, 'press');
  } finally {
    await s.close();
    mem.restore();
  }
});

test('thumb: stopping the page removes every control', async () => {
  const mem = withStorage();
  const s = await startSession('thumb-cleanup');
  try {
    assert.equal(s.controls().tools.length + s.controls().buttons.length, 4);
    s.lens.stop();
    assert.equal(s.controls().tools.length + s.controls().buttons.length, 0);
    s.resize(500, 500); // a late resize does nothing
  } finally {
    await s.close();
    mem.restore();
  }
});
