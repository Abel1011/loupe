// Browser checks: the real pages, driven like a person would drive them.
// Runs in a normal Chrome tab from the running server: /tests/browser.html
// (add ?auto to run at load). No sound, no extensions, no dependencies.
//
// The shared helpers live in tests/browser/kit.js. After the checks below, every
// Feature that has its own check file, tests/browser/<name>.js, gets it run with
// the kit, so a Feature adds browser checks without editing this file.

import { createRoomClient, roomUrl, FEATURE_REGISTRY } from '/lib/index.js';
import { createKit, requestedFiles } from '/tests/browser/kit.js';

const APP = '/tests/apps/counter-app.js';
const TARGET = { x: 960, y: 540 };
const list = document.getElementById('results');
const summary = document.getElementById('summary');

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

async function coreChecks(kit) {
  const { check, assert, until } = kit;
  const { sim, loupeSim, lens, screen, screenWin, hands } = await kit.startSimulator(APP);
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

  // Runs last on this Simulator, after a person has used every page.
  await check('an app without a features list runs as before and loads no Feature code', async () => {
    assert(lens.status === 'tracking', `the lens is ${lens.status}`);
    const windows = [window, sim, screenWin];
    const loaded = windows.flatMap((win) => requestedFiles(win)).filter((p) => p.startsWith('/lib/features/'));
    assert(loaded.length === 0, `requested ${loaded.join(', ')}`);
  });

  watcher.client.close();
}

// The Feature check files that exist, in registry order.
async function featureCheckFiles() {
  const found = [];
  for (const name of Object.keys(FEATURE_REGISTRY)) {
    const url = `/tests/browser/${name}.js`;
    const response = await fetch(url, { method: 'HEAD', cache: 'no-store' });
    if (response.ok) found.push({ name, url });
  }
  return found;
}

async function run() {
  document.getElementById('run').disabled = true;
  list.textContent = '';
  summary.textContent = 'Running…';
  const kit = createKit({ list, frame: document.getElementById('sim') });
  const { results, check } = kit;
  // A group that fails outside its own checks (setup, a missing page) is one failed check.
  const group = async (label, fn) => {
    try {
      await fn();
    } catch (error) {
      await check(label, () => { throw error; });
    }
  };

  await group('the shared checks run', () => coreChecks(kit));

  for (const { name, url } of await featureCheckFiles()) {
    await group(`${name}: browser checks run`, async () => {
      const checks = (await import(url)).default;
      if (typeof checks !== 'function') throw new Error(`${url} has no default export function`);
      await checks(kit);
    });
  }

  const passed = results.filter((r) => r.ok).length;
  summary.textContent = `${passed === results.length ? 'PASS' : 'FAIL'}: ${passed} of ${results.length} checks passed`;
  document.title = summary.textContent;
  window.loupeTestResults = { done: true, passed, failed: results.length - passed, results };
  document.getElementById('run').disabled = false;
}

document.getElementById('run').addEventListener('click', () => run());
if (new URLSearchParams(location.search).has('auto')) run();
