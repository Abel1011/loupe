// Browser checks: the real pages, driven like a person would drive them.
// Runs in a normal Chrome tab from the running server: /tests/browser.html
// (add ?auto to run at load). No sound, no extensions, no dependencies.

import { createRoomClient, roomUrl } from '/lib/index.js';

const APP = '/tests/apps/counter-app.js';
const TARGET = { x: 960, y: 540 };
const results = [];
const list = document.getElementById('results');
const summary = document.getElementById('summary');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(predicate, timeoutMs = 8000, label = 'a condition') {
  const end = performance.now() + timeoutMs;
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (performance.now() > end) throw new Error(`timed out waiting for ${label}`);
    await sleep(20);
  }
}

async function check(name, fn) {
  const item = document.createElement('li');
  item.textContent = `${name}: running…`;
  list.appendChild(item);
  try {
    await fn();
    results.push({ name, ok: true });
    item.className = 'pass';
    item.textContent = name;
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    item.className = 'fail';
    item.textContent = `${name}: ${error.message}`;
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// Synthetic touches on the lens canvas, in CSS px relative to the canvas.
function touch(sim, lens) {
  const canvas = lens.canvas;
  const at = (p) => {
    const r = canvas.getBoundingClientRect();
    return { clientX: r.left + p.x, clientY: r.top + p.y };
  };
  const fire = (type, id, p, primary = true) => canvas.dispatchEvent(new sim.PointerEvent(type, {
    pointerId: id, pointerType: 'touch', isPrimary: primary, bubbles: true, cancelable: true, ...at(p),
  }));
  return {
    async tap(p) {
      fire('pointerdown', 1, p);
      await sleep(40);
      fire('pointerup', 1, p);
    },
    async drag(p, dx, dy, steps = 6) {
      fire('pointerdown', 2, p);
      for (let i = 1; i <= steps; i++) {
        await sleep(16);
        fire('pointermove', 2, { x: p.x + (dx * i) / steps, y: p.y + (dy * i) / steps });
      }
      fire('pointerup', 2, { x: p.x + dx, y: p.y + dy });
    },
    async pinch(c, from, to, steps = 6) {
      fire('pointerdown', 3, { x: c.x - from, y: c.y }, true);
      fire('pointerdown', 4, { x: c.x + from, y: c.y }, false);
      for (let i = 1; i <= steps; i++) {
        await sleep(16);
        const d = from + ((to - from) * i) / steps;
        fire('pointermove', 3, { x: c.x - d, y: c.y }, true);
        fire('pointermove', 4, { x: c.x + d, y: c.y }, false);
      }
      fire('pointerup', 3, { x: c.x - to, y: c.y }, true);
      fire('pointerup', 4, { x: c.x + to, y: c.y }, false);
    },
  };
}

// A room client joined as an extra phone, to read the retained "state".
function observe(roomId) {
  const client = createRoomClient({ url: roomUrl(location), role: 'phone', roomId, appChannel: 'counter' });
  const seen = { state: null, messages: 0 };
  client.on('message', ({ body, retained }) => {
    seen.messages++;
    if (retained === 'state') seen.state = body;
  });
  client.start();
  return { client, seen };
}

async function run() {
  document.getElementById('run').disabled = true;
  results.length = 0;
  list.textContent = '';
  summary.textContent = 'Running…';
  const frame = document.getElementById('sim');
  frame.src = `/simulator?app=${encodeURIComponent(APP)}&test`;
  const sim = await until(() => frame.contentWindow?.loupeSim && frame.contentWindow, 15000, 'the simulator');
  const { loupeSim } = sim;
  const lens = await until(() => sim.loupeLens, 10000, 'the lens');
  const screenWin = loupeSim.screenWindow;
  const screen = await until(() => screenWin.loupeScreen, 10000, 'the screen');
  const hands = touch(sim, lens);
  const target = () => lens.sceneToCss(TARGET);

  await check('the lens finds the screen', async () => {
    await until(() => lens.status === 'tracking', 10000, 'tracking');
  });

  const watcher = observe(loupeSim.roomId);
  await until(() => watcher.seen.state, 5000, 'the retained state');

  await check('the screen shows a join QR code built from the join URL', async () => {
    const qr = screenWin.document.querySelector('canvas.loupe-join-qr');
    assert(qr, 'no QR canvas');
    assert(Number(qr.dataset.modules) >= 21, 'QR has too few modules');
    const pixels = qr.getContext('2d').getImageData(0, 0, qr.width, qr.height).data;
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 50) dark++;
    assert(dark > 100, 'QR has no dark modules');
    const text = screenWin.document.querySelector('.loupe-join-url').textContent;
    const url = new URL(text);
    assert(url.searchParams.get('room') === loupeSim.roomId, 'join URL lacks the room');
    assert(url.searchParams.get('app') === APP, 'join URL lacks the app');
  });

  await check('a tap on the target reaches the screen', async () => {
    const before = watcher.seen.state.taps;
    await hands.tap(target());
    await until(() => watcher.seen.state.taps === before + 1, 4000, 'one more tap');
  });

  await check('a drag reaches the screen', async () => {
    const before = watcher.seen.state.drags;
    await hands.drag(target(), 50, 20);
    await until(() => watcher.seen.state.drags === before + 1, 4000, 'one more drag');
  });

  await check('a pinch reaches the screen with its scale', async () => {
    const before = watcher.seen.state.pinches;
    await hands.pinch(target(), 30, 60);
    await until(() => watcher.seen.state.pinches > before, 4000, 'a pinch');
    await until(() => Math.abs(watcher.seen.state.lastScale - 2) < 0.05, 4000, 'scale 2');
  });

  await check('a phone that joins late gets the current state at once', async () => {
    const late = observe(loupeSim.roomId);
    try {
      await until(() => late.seen.state, 3000, 'the retained state');
      assert(late.seen.state.taps === watcher.seen.state.taps, 'late phone sees the same taps');
      assert(late.seen.messages === 1, 'the state came as one retained message');
    } finally {
      late.client.close();
    }
  });

  await check('pointing away from the screen shows the hint', async () => {
    const view = loupeSim.getView();
    loupeSim.setView({ x: 4 });
    try {
      await until(() => lens.status === 'tracking-lost', 4000, 'tracking-lost');
      const hint = sim.document.querySelector('.loupe-sim-phone .loupe-hint');
      assert(hint && !hint.hidden && /point at the screen/i.test(hint.textContent), 'hint is shown');
    } finally {
      loupeSim.setView(view);
    }
    await until(() => lens.status === 'tracking', 4000, 'tracking again');
  });

  await check('when the screen drops, phones wait; when it is back, they track the same markers', async () => {
    const block = lens.block;
    screen.dropLink();
    await until(() => lens.status === 'host-gone', 4000, 'host-gone');
    const status = sim.document.querySelector('.loupe-sim-phone .loupe-status');
    assert(status && !status.hidden && /screen disconnected/i.test(status.textContent), 'waiting message is shown');
    await until(() => lens.status === 'tracking', 8000, 'tracking again');
    assert(status.hidden, 'waiting message is hidden');
    assert(lens.block === block, 'same marker block');
  });

  await check('when the phone drops for a moment, it keeps its id and its counts', async () => {
    const id = lens.phoneId;
    const before = watcher.seen.state.perPhone?.[id]?.taps ?? 0;
    await hands.tap(target());
    await until(() => watcher.seen.state.perPhone?.[id]?.taps === before + 1, 4000, 'a tap for this phone');
    const taps = before + 1;
    lens.dropLink();
    await until(() => lens.status === 'reconnecting', 2000, 'reconnecting');
    await until(() => lens.status === 'tracking', 8000, 'tracking again');
    assert(lens.phoneId === id, `phone id changed from ${id} to ${lens.phoneId}`);
    const after = watcher.seen.state.perPhone[id]?.taps;
    assert(after === taps, `counts kept: had ${taps} taps, now ${after} (phones: ${JSON.stringify(Object.keys(watcher.seen.state.perPhone))})`);
    await hands.tap(target());
    await until(() => watcher.seen.state.perPhone[id].taps === taps + 1, 4000, 'the next tap counts for the same phone');
  });

  watcher.client.close();
  const passed = results.filter((r) => r.ok).length;
  summary.textContent = `${passed === results.length ? 'PASS' : 'FAIL'}: ${passed} of ${results.length} checks passed`;
  document.title = summary.textContent;
  window.loupeTestResults = { done: true, passed, failed: results.length - passed, results };
  document.getElementById('run').disabled = false;
}

document.getElementById('run').addEventListener('click', () => run());
if (new URLSearchParams(location.search).has('auto')) run();
