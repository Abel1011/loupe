// The `clock` Feature on real pages: a Screen_Page and Lens_Pages joined
// through the real Server. The real Feature module is loaded by the pages.
// A phone whose own clock is far from the screen's is made with the Feature's
// `now` option (a function returning milliseconds), as an author could do.
// Nothing here sees the camera, so the lens gets a frame source with no picture.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startScreen, startLens, FEATURE_REGISTRY } from '../../lib/index.js';
import clockApp, { flashes, flashAt, requestFlash, describeSync, describeFlash } from '../apps/clock-app.js';
import { startTestServer, until } from '../helpers.js';
import { createFakeWindow } from '../fake-dom.js';

const VIEW_W = 960;
const VIEW_H = 540;
const POLL_MS = 200; // the Test_App's poll interval
const CLOSE_MS = 25; // how close "together" has to be on a laptop over loopback

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

function page() {
  const { win, doc } = createFakeWindow();
  win.innerWidth = VIEW_W;
  win.innerHeight = VIEW_H;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

const withOptions = (options) => ({ ...clockApp, features: [{ name: 'clock', options }] });
/**
 * Watches the timers that the clock Feature creates through globalThis. Only timers created
 * from lib/features/clock count, so unrelated timers (test runner, server, sockets) cannot
 * affect the result. `live()` is how many of them are still armed. Call `restore()` when done.
 */
function watchClockTimers() {
  const { setTimeout: st, setInterval: si, clearTimeout: ct, clearInterval: ci } = globalThis;
  const armed = new Set();
  const ours = () => /features[\\/]clock[\\/]/.test(new Error().stack);
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (!ours()) return st(fn, ms, ...args);
    const t = st(
      (...a) => {
        armed.delete(t);
        return fn(...a);
      },
      ms,
      ...args,
    );
    armed.add(t);
    return t;
  };
  globalThis.setInterval = (fn, ms, ...args) => {
    const t = si(fn, ms, ...args);
    if (ours()) armed.add(t);
    return t;
  };
  globalThis.clearTimeout = (t) => {
    armed.delete(t);
    return ct(t);
  };
  globalThis.clearInterval = (t) => {
    armed.delete(t);
    return ci(t);
  };
  return {
    live: () => armed.size,
    restore() {
      Object.assign(globalThis, { setTimeout: st, setInterval: si, clearTimeout: ct, clearInterval: ci });
    },
  };
}

async function startSession() {
  const sp = page();
  const screen = await startScreen({ root: sp.root, app: clockApp, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  await until(() => screen.client.state === 'connected' && screen.block !== null, 2000, 'the screen hosts its room');
  const phones = [];
  return {
    sp, screen, phones,
    clock: screen.features.clock,
    /** A phone whose own clock runs `skew` ms ahead of this computer's. */
    async addPhone({ skew = 0, app = null } = {}) {
      const p = page();
      const own = () => performance.now() + skew;
      const frameSource = { picture: p.doc.createElement('canvas'), grab: () => null };
      const lens = await startLens({
        root: p.root, app: app ?? withOptions({ pollMs: POLL_MS, now: own }), room: screen.roomId,
        location: p.location, search: p.search, frameSource,
      });
      assert.equal(lens.ok, true, lens.error);
      await until(() => lens.client.touchesAllowed(), 2000, 'the lens joins the room');
      const phone = { p, lens, own, clock: lens.features.clock };
      phones.push(phone);
      return phone;
    },
    close() {
      for (const phone of phones) phone.lens.stop();
      screen.stop();
    },
  };
}

test('clock is listed for both pages and both pages offer now() and scheduleAt()', async () => {
  assert.deepEqual(FEATURE_REGISTRY.clock.pages, ['screen', 'lens']);
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    for (const clock of [s.clock, phone.clock]) {
      assert.equal(typeof clock.now(), 'number');
      assert.equal(typeof clock.scheduleAt, 'function');
    }
    const a = s.clock.now();
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(s.clock.now() - a >= 25, 'the screen clock runs in milliseconds');
  } finally {
    s.close();
  }
});

test('a phone whose own clock is far off gets now() close to the screen\'s clock', async () => {
  const s = await startSession();
  try {
    const ahead = await s.addPhone({ skew: 5_000_000 });
    const behind = await s.addPhone({ skew: -123_456 });
    for (const phone of [ahead, behind]) {
      await until(() => phone.clock.synced(), 2000, 'the first reply');
      await until(() => phone.clock.pairCount() >= 4, 3000, 'the first burst of replies');
      const difference = Math.abs(phone.clock.now() - s.clock.now());
      assert.ok(difference < CLOSE_MS, `phone and screen differ by ${difference.toFixed(1)} ms`);
    }
    assert.ok(Math.abs(ahead.clock.offset() + 5_000_000) < CLOSE_MS, 'the offset is the skew, backwards');
    assert.ok(Math.abs(behind.clock.offset() - 123_456) < CLOSE_MS);
  } finally {
    s.close();
  }
});

test('the phone asks again and again, at least every 10 seconds', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    await until(() => phone.clock.pairCount() >= 4, 3000, 'the burst');
    const before = phone.clock.pairCount();
    await new Promise((r) => setTimeout(r, 4 * POLL_MS + 100));
    const after = phone.clock.pairCount();
    assert.ok(after - before >= 3, `${after - before} replies in ${4 * POLL_MS + 100} ms with a poll every ${POLL_MS} ms`);
  } finally {
    s.close();
  }
});

test('a poll interval over 10 seconds is reported by name and the page keeps running', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone({ app: withOptions({ pollMs: 20_000 }) });
    assert.deepEqual(phone.lens.results.map((r) => [r.name, r.ok]), [['clock', false]]);
    assert.match(phone.lens.results[0].error, /clock.*pollMs/);
    assert.equal(phone.lens.features.clock.state, 'unavailable');
  } finally {
    s.close();
  }
});

test('scheduleAt fires at the Room_Clock time on the screen and on two phones, together', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone({ skew: 777_000 });
    const b = await s.addPhone({ skew: -42_000 });
    await until(() => a.clock.pairCount() >= 4 && b.clock.pairCount() >= 4, 3000, 'both phones in sync');
    const roomTime = s.clock.now() + 400;
    const fired = [];
    for (const [name, clock] of [['screen', s.clock], ['a', a.clock], ['b', b.clock]]) {
      clock.scheduleAt(roomTime, () => fired.push({ name, at: clock.now(), real: performance.now() }));
    }
    assert.deepEqual(fired, [], 'nothing fires early');
    await until(() => fired.length === 3, 2000, 'all three callbacks');
    for (const f of fired) assert.ok(f.at >= roomTime - 0.5, `${f.name} fired ${(roomTime - f.at).toFixed(1)} ms early on its own clock`);
    const real = fired.map((f) => f.real);
    assert.ok(Math.max(...real) - Math.min(...real) < CLOSE_MS, `callbacks ${(Math.max(...real) - Math.min(...real)).toFixed(1)} ms apart`);
  } finally {
    s.close();
  }
});

test('the Test_App flashes on the screen and the phone at the same Room_Clock time', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone({ app: { ...clockApp, features: [{ name: 'clock', options: { pollMs: POLL_MS, now: () => performance.now() + 9000 } }] } });
    await until(() => phone.clock.pairCount() >= 4, 3000, 'in sync');
    const roomTime = s.clock.now() + 300;
    flashAt('screen', roomTime);
    flashAt('lens', roomTime);
    await until(() => flashes.screen.length === 1 && flashes.lens.length === 1, 2000, 'both flashes');
    assert.ok(Math.abs(flashes.screen[0] - flashes.lens[0]) < CLOSE_MS);
    assert.ok(flashes.screen[0] >= roomTime - 0.5 && flashes.screen[0] < roomTime + CLOSE_MS);
  } finally {
    s.close();
  }
});

test('a time in the past fires at once, and a cancelled callback never fires', async () => {
  const s = await startSession();
  try {
    const phone = await s.addPhone();
    let past = 0;
    phone.clock.scheduleAt(phone.clock.now() - 1000, () => past++);
    await until(() => past === 1, 500, 'the past callback');
    let cancelled = 0;
    const cancel = s.clock.scheduleAt(s.clock.now() + 100, () => cancelled++);
    cancel();
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(cancelled, 0);
    assert.throws(() => s.clock.scheduleAt(NaN, () => {}), /roomTime/);
    assert.throws(() => s.clock.scheduleAt(0, 'no'), /function/);
  } finally {
    s.close();
  }
});

test('an error in a scheduled callback is contained and the clock keeps working', async () => {
  const s = await startSession();
  const log = console.error;
  const warn = console.warn;
  console.error = () => {};
  console.warn = () => {};
  try {
    let ok = 0;
    s.clock.scheduleAt(s.clock.now() + 20, () => {
      throw new Error('boom');
    });
    s.clock.scheduleAt(s.clock.now() + 60, () => ok++);
    await until(() => ok === 1, 1000, 'the second callback');
  } finally {
    console.error = log;
    console.warn = warn;
    s.close();
  }
});

test('stop() leaves no timer, no listener and no pending callback on either page', async () => {
  const watch = watchClockTimers();
  try {
    await stopLeavesNothing();
  } finally {
    watch.restore();
  }
  async function stopLeavesNothing() {
  const s = await startSession();
  const phone = await s.addPhone();
  await until(() => phone.clock.pairCount() >= 2, 2000, 'some replies');
  assert.ok(watch.live() > 0, 'the watcher sees the clock timers while it runs');
  let fired = 0;
  phone.clock.scheduleAt(phone.clock.now() + 150, () => fired++);
  s.clock.scheduleAt(s.clock.now() + 150, () => fired++);
  phone.lens.stop();
  const count = phone.clock.pairCount();
  assert.deepEqual(phone.p.root.children, [], 'the lens page is empty');
  assert.equal(phone.p.win.listenerCount, 0);
  assert.equal(phone.p.win.pendingFrames, 0);
  s.screen.stop();
  assert.deepEqual(s.sp.root.children, [], 'the screen page is empty');
  assert.equal(s.sp.win.listenerCount, 0);
  await new Promise((r) => setTimeout(r, 2 * POLL_MS + 100));
  assert.equal(fired, 0, 'no callback fires after stop()');
  assert.equal(phone.clock.pairCount(), count, 'no reply is counted after stop()');
  assert.equal(watch.live(), 0, 'the clock Feature left timers running');
  assert.equal(phone.clock.scheduleAt(0, () => fired++) !== undefined, true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(fired, 0, 'scheduling after stop() does nothing');
  assert.equal(watch.live(), 0, 'scheduling after stop() arms no timer');
  }
});

test('the Test_App texts say the sync state and the countdown', () => {
  assert.equal(describeSync({ synced: false, offset: 0, pairs: 0 }), 'not synced yet (waiting for the screen)');
  assert.equal(describeSync({ synced: true, offset: -12.34, pairs: 4 }), 'synced, offset -12.3 ms, 4 pairs');
  assert.equal(describeSync({ synced: true, offset: 5, pairs: 1 }), 'synced, offset 5.0 ms, 1 pair');
  assert.equal(describeFlash({ pendingAt: null, now: 0, litNow: false }), 'no flash planned');
  assert.equal(describeFlash({ pendingAt: 3400, now: 2000, litNow: false }), 'flash in 1.4 s');
  assert.equal(describeFlash({ pendingAt: 3400, now: 3400, litNow: true }), 'FLASH!');
});

test('the Flash button of the screen and of a phone flashes the screen and every phone together', async () => {
  const s = await startSession();
  try {
    const a = await s.addPhone({ skew: 31_000 });
    const b = await s.addPhone({ skew: -8_000 });
    await until(() => a.clock.pairCount() >= 4 && b.clock.pairCount() >= 4, 3000, 'both phones in sync');
    // Only the last phone's lens page is the App's `lens` side in this test file: it shares the app's module state.
    for (const press of ['screen', 'lens']) {
      flashes.screen.length = 0;
      flashes.lens.length = 0;
      const roomTime = requestFlash(press, 300);
      assert.equal(typeof roomTime, 'number');
      await until(() => flashes.screen.length === 1 && flashes.lens.length >= 1, 2000, `${press} button: the flashes`);
      assert.ok(flashes.screen[0] >= roomTime - 0.5 && flashes.screen[0] < roomTime + CLOSE_MS, `${press} button: the screen flashed at the time asked`);
      assert.ok(Math.abs(flashes.screen[0] - flashes.lens[0]) < CLOSE_MS, `${press} button: screen and phone flashed together`);
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(flashes.screen.length, 1, `${press} button: the screen flashes once`);
    }
  } finally {
    s.close();
  }
});
