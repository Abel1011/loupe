// The `clock` Feature: one shared clock for the screen and every phone, so an
// App can make things happen at the same moment on all of them (Room_Clock).
// The Room_Clock is the screen's clock, in milliseconds.
//
// Channel "loupe:clock". A phone sends a timed request to the screen, the
// screen answers with the times it received and replied, and the phone works
// out how far its own clock is from the screen's (NTP style). It does this
// four times in a quick burst when it starts, then at least every 10 seconds,
// and keeps the pair with the shortest round trip among the last 8.
//
// Options (both pages, all optional, for tests and special cases):
//   now     () => ms   the page's own clock (default: performance.now())
//   pollMs  number     time between requests on the phone, 50..10000 (default 5000)
// Feature_Api on both pages:
//   now()                       the Room_Clock in ms
//   scheduleAt(roomTime, fn)    calls fn() when now() reaches roomTime; returns a cancel function
// Feature_Api on the lens also has:
//   synced()    true once a reply has arrived
//   offset()    ms to add to the phone's own clock to get the Room_Clock
//   pairCount() how many replies have arrived

import { estimateOffset, parseRequest, parseReply, PAIR_WINDOW } from '../../core/features/clock/index.js';

/** Time between requests on the phone, by default. Never more than MAX_POLL_MS (Req 17.9). */
export const POLL_MS = 5000;
export const MIN_POLL_MS = 50;
export const MAX_POLL_MS = 10000;
/** Requests sent in a quick burst when the phone starts, and the gap between them. */
const BURST = 4;
const BURST_GAP_MS = 250;
/** Requests waiting for a reply. */
const MAX_PENDING = 16;
/** setTimeout cannot wait longer than this. */
const MAX_TIMER_MS = 2 ** 31 - 1;

function ownClock(options) {
  if (options.now === undefined) return () => globalThis.performance.now();
  if (typeof options.now !== 'function') throw new TypeError('clock: option now must be a function returning milliseconds');
  return options.now;
}

function pollInterval(options) {
  const ms = options.pollMs ?? POLL_MS;
  if (!Number.isFinite(ms) || ms < MIN_POLL_MS || ms > MAX_POLL_MS) {
    throw new RangeError(`clock: option pollMs must be a number from ${MIN_POLL_MS} to ${MAX_POLL_MS} ms, got ${options.pollMs}`);
  }
  return ms;
}

export function start(ctx, options = {}) {
  const own = ownClock(options);
  const pollMs = ctx.page === 'lens' ? pollInterval(options) : POLL_MS;
  return ctx.page === 'screen' ? startScreen(ctx, own) : startLens(ctx, own, pollMs);
}

/** scheduleAt for a page: its timers are cleared by close(). */
function createScheduler(ctx, now) {
  const timers = new Set();
  let closed = false;

  function scheduleAt(roomTime, fn) {
    if (!Number.isFinite(roomTime)) throw new TypeError('clock.scheduleAt: roomTime must be a number of milliseconds');
    if (typeof fn !== 'function') throw new TypeError('clock.scheduleAt: expected a function');
    if (closed) return () => {};
    const guarded = ctx.guard(fn);
    let timer = null;
    const arm = () => {
      const wait = Math.min(MAX_TIMER_MS, Math.max(0, roomTime - now()));
      timer = setTimeout(fire, wait);
    };
    function fire() {
      timer = null;
      // A timer can fire a little early, or the clock may have been adjusted: wait the rest.
      if (roomTime - now() > 0.5) {
        arm();
        return;
      }
      timers.delete(cancel);
      guarded();
    }
    function cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      timers.delete(cancel);
    }
    timers.add(cancel);
    arm();
    return cancel;
  }

  return {
    scheduleAt,
    close() {
      closed = true;
      for (const cancel of [...timers]) cancel();
    },
  };
}

// ---- screen ---------------------------------------------------------------

function startScreen(ctx, own) {
  const scheduler = createScheduler(ctx, own);

  const offRoom = ctx.room.on(({ body, from }) => {
    if (!from) return;
    const request = parseRequest(body);
    if (!request) return;
    const t1 = own();
    ctx.room.sendToPhone(from, { k: 'rep', n: request.n, t0: request.t0, t1, t2: own() });
  });

  const api = Object.freeze({ now: own, scheduleAt: scheduler.scheduleAt });
  return {
    api,
    stop() {
      offRoom();
      scheduler.close();
    },
  };
}

// ---- lens -----------------------------------------------------------------

function startLens(ctx, own, pollMs) {
  const pairs = [];
  const pending = new Map(); // n -> t0
  let offset = 0;
  let count = 0;
  let counter = 0;
  let stopped = false;

  const now = () => own() + offset;
  const scheduler = createScheduler(ctx, now);

  function request() {
    if (stopped) return;
    const n = counter++;
    const t0 = own();
    pending.set(n, t0);
    if (pending.size > MAX_PENDING) pending.delete(pending.keys().next().value);
    ctx.room.sendToHost({ k: 'req', n, t0 });
  }

  const offRoom = ctx.room.on(({ body }) => {
    const reply = parseReply(body);
    if (!reply || pending.get(reply.n) !== reply.t0) return;
    pending.delete(reply.n);
    pairs.push({ t0: reply.t0, t1: reply.t1, t2: reply.t2, t3: own() });
    if (pairs.length > PAIR_WINDOW) pairs.shift();
    count++;
    const estimate = estimateOffset(pairs);
    if (estimate !== null) offset = estimate;
  });

  const burst = [];
  for (let i = 0; i < BURST; i++) {
    burst.push(setTimeout(request, i * BURST_GAP_MS));
  }
  const poll = setInterval(request, pollMs);

  const api = Object.freeze({
    now,
    scheduleAt: scheduler.scheduleAt,
    synced: () => count > 0,
    offset: () => offset,
    pairCount: () => count,
  });

  return {
    api,
    stop() {
      stopped = true;
      for (const t of burst) clearTimeout(t);
      burst.length = 0;
      clearInterval(poll);
      offRoom();
      scheduler.close();
      pending.clear();
      pairs.length = 0;
    },
  };
}
