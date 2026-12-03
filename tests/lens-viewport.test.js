// The lens page fits the visible area, not 100vh. On Android Chrome the layout
// height includes the area behind the toolbar, so the page follows the visual
// viewport (height, else innerHeight) and keeps every control inside it, also
// after the toolbar hides or the phone rotates. Safe-area insets (notch,
// gesture bar) shrink the box the controls are placed in.
//
// To test your own page the same way: give the fake window a visualViewport
// double, start the lens, change the double and fire its `resize`, then look
// at the controls' boxes in the page.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startLens, blockIndexForScreen } from '../lib/index.js';
import thumbApp from './apps/thumb-app.js';
import { startTestServer, host, until } from './helpers.js';
import { createFakeWindow } from './fake-dom.js';

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

/** A visual viewport double: set() changes the size and fires `resize`. */
function visualViewportDouble(width, height) {
  const listeners = new Map();
  const vv = {
    width,
    height,
    offsetTop: 0,
    offsetLeft: 0,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    set(w, h) {
      vv.width = w;
      vv.height = h;
      for (const fn of [...(listeners.get('resize') ?? [])]) fn({ type: 'resize' });
    },
    get listenerCount() {
      let n = 0;
      for (const set of listeners.values()) n += set.size;
      return n;
    },
  };
  return vv;
}

const boxOf = (el) => ({ left: parseFloat(el.style.left), top: parseFloat(el.style.top), width: parseFloat(el.style.width), height: parseFloat(el.style.height) });

/** A camera that shows nothing: the controls do not need the screen in view. */
function blankCamera(doc) {
  const picture = doc.createElement('canvas');
  picture.width = 400;
  picture.height = 800;
  return { picture, grab: () => null };
}

/**
 * Starts the lens with the thumb Test_App. `layoutHeight` is innerHeight (what
 * 100vh gives); `visible` is the visual viewport, or null for a browser without one.
 * `insets` makes the window report safe-area insets through the page's probe.
 */
async function startSession(room, { layoutHeight = 800, visible = { w: 400, h: 800 }, insets = null, rootIsBody = false } = {}) {
  const { win, doc } = createFakeWindow();
  win.innerWidth = 400;
  win.innerHeight = layoutHeight;
  const vv = visible ? visualViewportDouble(visible.w, visible.h) : null;
  if (vv) win.visualViewport = vv;
  if (insets) {
    win.CSS = { supports: () => true };
    const plain = win.getComputedStyle;
    win.getComputedStyle = (el) => (String(el.className).includes('loupe-inset-probe')
      ? { paddingTop: `${insets.top}px`, paddingRight: `${insets.right}px`, paddingBottom: `${insets.bottom}px`, paddingLeft: `${insets.left}px` }
      : plain(el));
  }
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = rootIsBody ? doc.body : doc.createElement('div');
  if (!rootIsBody) doc.body.appendChild(root);
  const screen = await host(server, room);
  const lens = await startLens({
    root, app: thumbApp, room, location, search: new URLSearchParams(),
    frameSource: blankCamera(doc),
    importFeature: async (name) => {
      if (name === 'thumb') return import('../lib/features/thumb/index.js');
      return { start: () => ({ api: {}, stop() {} }) };
    },
  });
  assert.equal(lens.ok, true, lens.error);
  await until(() => lens.block === blockIndexForScreen(screen.number) && lens.client.touchesAllowed(), 2000, 'the lens joins the room');
  return {
    root, win, vv, lens,
    controls: () => [...root.findAll('loupe-tool'), ...root.findAll('loupe-button')].map(boxOf),
    big: () => boxOf(root.findAll('loupe-button')[0]),
    async close() {
      lens.stop();
      await screen.client.close();
    },
  };
}

test('viewport: the lens page body takes the visual viewport height, not the layout height', async () => {
  const s = await startSession('vp-body', { layoutHeight: 800, visible: { w: 400, h: 700 }, rootIsBody: true });
  try {
    assert.equal(s.root.style.height, '700px', 'the root follows the visual viewport');
    assert.equal(s.root.style.width, '400px');
    s.vv.set(400, 760); // the address bar slides away a little
    assert.equal(s.root.style.height, '760px');
    s.vv.set(700, 360); // the phone rotates
    assert.equal(s.root.style.height, '360px');
    assert.equal(s.root.style.width, '700px');
  } finally {
    await s.close();
  }
});

test('viewport: without a visual viewport the root follows the inner height', async () => {
  const s = await startSession('vp-inner', { layoutHeight: 640, visible: null, rootIsBody: true });
  try {
    assert.equal(s.root.style.height, '640px');
    assert.equal(s.root.style.width, '400px');
  } finally {
    await s.close();
  }
});

test('viewport: every control lies inside the visible height, and re-lays out when it changes', async () => {
  // 100vh would give 800, but only 690 px are visible (the browser toolbar covers the rest).
  const s = await startSession('vp-controls', { layoutHeight: 800, visible: { w: 400, h: 690 } });
  try {
    const inside = (h, w = 400) => {
      for (const b of s.controls()) {
        assert.ok(b.top >= 0 && b.top + b.height <= h + 1e-6, `a control fits the visible height ${h} (top ${b.top}, height ${b.height})`);
        assert.ok(b.left >= 0 && b.left + b.width <= w + 1e-6, 'a control fits the visible width');
      }
    };
    inside(690);
    const big = s.big();
    assert.ok(big.top + big.height <= 690, 'the big button is not under the toolbar');
    s.vv.set(400, 620);
    inside(620);
    assert.ok(s.big().top + s.big().height <= 620);
    s.vv.set(400, 800); // the toolbar hides
    inside(800);
    s.vv.set(760, 320); // landscape
    inside(320, 760);
  } finally {
    await s.close();
  }
});

test('viewport: a smaller visible area moves the big button up', async () => {
  const s = await startSession('vp-move', { visible: { w: 400, h: 800 } });
  try {
    const low = s.big();
    s.vv.set(400, 600);
    const high = s.big();
    assert.ok(high.top < low.top, 'the button follows the bottom edge of the visible area');
    assert.equal(high.top + high.height, low.top + low.height - 200, 'it keeps its distance from the bottom edge');
  } finally {
    await s.close();
  }
});

test('viewport: safe-area insets shrink the box the controls are placed in', async () => {
  const none = await startSession('vp-insets-0', { visible: { w: 400, h: 800 } });
  const plain = none.controls();
  await none.close();
  const insets = { top: 40, right: 24, bottom: 30, left: 10 };
  const s = await startSession('vp-insets-1', { visible: { w: 400, h: 800 }, insets });
  try {
    const boxes = s.controls();
    assert.equal(boxes.length, plain.length);
    for (const b of boxes) {
      assert.ok(b.top >= insets.top, 'no control in the top inset');
      assert.ok(b.top + b.height <= 800 - insets.bottom + 1e-6, 'no control in the bottom inset');
      assert.ok(b.left >= insets.left, 'no control in the left inset');
      assert.ok(b.left + b.width <= 400 - insets.right + 1e-6, 'no control in the right inset');
    }
    const lowest = (list) => Math.max(...list.map((b) => b.top + b.height));
    assert.ok(Math.abs(lowest(plain) - lowest(boxes) - insets.bottom) < 1e-6, 'the bottom row moves up by the bottom inset');
  } finally {
    await s.close();
  }
});

test('viewport: zero insets change nothing, and stopping removes the visual viewport listeners', async () => {
  const a = await startSession('vp-zero-a', { visible: { w: 400, h: 800 } });
  const b = await startSession('vp-zero-b', { visible: { w: 400, h: 800 }, insets: { top: 0, right: 0, bottom: 0, left: 0 } });
  try {
    assert.deepEqual(b.controls(), a.controls());
    assert.ok(b.vv.listenerCount > 0, 'the page listens to the visual viewport');
  } finally {
    await a.close();
    await b.close();
  }
  assert.equal(a.vv.listenerCount, 0);
  assert.equal(b.vv.listenerCount, 0);
});
