// The probe Feature: a test Feature_Module for the tests of the Feature
// extension points (loader, Feature_Context hooks, guards and cleanup).
//
// Use it as the module the loader imports for any Feature_Name:
//
//   const { win, doc } = createFakeWindow();          // tests/fake-dom.js
//   const probe = createProbeFeature({ document: doc, window: win });
//   await startFeatures({ page: 'screen', app, makeContext, importFeature: async () => probe });
//   probe.runs[0].context      // the Feature_Context it was given
//   probe.runs[0].calls        // how often each hook ran, e.g. calls.onDrawOverScene
//   probe.live                 // what it added and has not removed yet
//
// What the probe does in start(context, options):
// - records the Feature_Context and the options;
// - registers a callback on every hook the context offers (draw stages,
//   frame, homography, tracking, phone join and leave) and counts its calls;
// - adds an element (through context.addElement on the lens, else to the
//   document body), a window listener, a timer and a room subscription;
// - returns { api, stop }; stop() removes everything it added.
//
// It throws on purpose when told to, by the factory option or the Feature
// option `throwIn`:
//   'start'      start() throws
//   'draw'       every draw stage callback throws
//   'hook'       every other hook callback throws
//   '<hook>'     only that hook's callback throws, e.g. 'onDrawOverScene'
//
// The probe is silent: its timer only counts ticks, once a minute.

/** Draw stages of the Screen_Page and the Lens_Page Feature_Context. */
export const DRAW_HOOKS = Object.freeze(['onDrawUnderScene', 'onDrawOverScene', 'onDrawPage', 'onDrawUnderLayer', 'onDrawOverLayer']);

/** The other callback hooks of the two Feature_Contexts. */
export const EVENT_HOOKS = Object.freeze(['onFrame', 'onHomography', 'onTracking', 'onPhoneJoin', 'onPhoneLeave']);

const TIMER_MS = 60_000;

/** The error the probe throws in `where`, so tests can recognise it. */
export function probeError(where) {
  return new Error(`probe: thrown in ${where}`);
}

/**
 * createProbeFeature({ throwIn, document, window }) -> probe
 *   throwIn   where to throw (see above); a Feature option `throwIn` wins
 *   document  where to create the element (defaults to globalThis.document)
 *   window    where to add the listener (defaults to globalThis.window)
 * probe: { start(context, options), runs, live, stops }
 *   runs   one record per start: { context, options, calls, last, received, element, stopped }
 *   live   { elements, listeners, timers, subscriptions, hooks } still added
 *   stops  how many times stop() ran
 */
export function createProbeFeature({ throwIn = null, document: doc = null, window: win = null } = {}) {
  const live = { elements: 0, listeners: 0, timers: 0, subscriptions: 0, hooks: 0 };
  const runs = [];
  const probe = { runs, live, stops: 0, start };

  function start(context, options = {}) {
    const where = options.throwIn ?? throwIn;
    const run = { context, options, calls: {}, last: {}, received: [], element: null, ticks: 0, stopped: false };
    runs.push(run);
    if (where === 'start') throw probeError('start');

    const throwsIn = (hook) => where === hook || (where === 'draw' && DRAW_HOOKS.includes(hook)) || (where === 'hook' && EVENT_HOOKS.includes(hook));
    const undo = [];

    // A callback on every hook the context offers.
    for (const hook of [...DRAW_HOOKS, ...EVENT_HOOKS]) {
      if (typeof context?.[hook] !== 'function') continue;
      run.calls[hook] = 0;
      const off = context[hook]((...args) => {
        run.calls[hook]++;
        run.last[hook] = args;
        if (throwsIn(hook)) throw probeError(hook);
      });
      live.hooks++;
      undo.push(() => {
        if (typeof off === 'function') off();
        live.hooks--;
      });
    }

    // An element: through the lens hook, else in the document body.
    const document = doc ?? globalThis.document ?? null;
    if (document) {
      const el = document.createElement('div');
      el.className = 'probe-feature';
      if (typeof context?.addElement === 'function') context.addElement(el);
      else document.body.appendChild(el);
      run.element = el;
      live.elements++;
      undo.push(() => {
        el.remove();
        live.elements--;
      });
    }

    // A window listener.
    const target = win ?? globalThis.window ?? null;
    if (target?.addEventListener) {
      const onResize = () => {
        run.calls.resize = (run.calls.resize ?? 0) + 1;
      };
      target.addEventListener('resize', onResize);
      live.listeners++;
      undo.push(() => {
        target.removeEventListener('resize', onResize);
        live.listeners--;
      });
    }

    // A timer. It is not unref'd: one left running keeps a Node test alive.
    const timer = setInterval(() => {
      run.ticks++;
    }, TIMER_MS);
    live.timers++;
    undo.push(() => {
      clearInterval(timer);
      live.timers--;
    });

    // A room subscription on the Feature's own channel.
    if (typeof context?.room?.on === 'function') {
      const off = context.room.on((message) => run.received.push(message));
      live.subscriptions++;
      undo.push(() => {
        if (typeof off === 'function') off();
        live.subscriptions--;
      });
    }

    const api = Object.freeze({ state: 'on', run });
    const stop = () => {
      if (run.stopped) return;
      run.stopped = true;
      probe.stops++;
      for (const fn of undo.reverse()) fn();
    };
    return { api, stop };
  }

  return probe;
}

/**
 * A plain Feature_Module shape (`start` only) backed by one shared probe, for
 * pages that import a module by URL, such as the browser checks.
 */
export const sharedProbe = createProbeFeature();
export const start = (context, options) => sharedProbe.start(context, options);
