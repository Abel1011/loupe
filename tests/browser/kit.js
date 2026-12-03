// The browser check kit: the helpers every browser check uses.
// tests/browser-tests.js builds one kit and hands it to the shared checks and to
// each Feature's own check file, tests/browser/<name>.js, whose default export is
//
//   export default async function (kit) {
//     const { lens, hands } = await kit.startSimulator('/tests/apps/<name>-app.js');
//     await kit.check('what a person sees', async () => { kit.assert(..., 'why'); });
//   }
//
// No sound, no extensions, no dependencies.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Waits until `predicate` returns a truthy value and returns that value.
export async function until(predicate, timeoutMs = 8000, label = 'a condition') {
  const end = performance.now() + timeoutMs;
  for (;;) {
    const value = predicate();
    if (value) return value;
    if (performance.now() > end) throw new Error(`timed out waiting for ${label}`);
    await sleep(20);
  }
}

// Waits until `win` has drawn `count` animation frames. The lens applies a
// change (a Zoom_Factor, a camera move) in its next frame, and timers keep
// running while a background tab draws no frames, so a sleep alone does not
// prove the lens has drawn. Two frames: the lens loop runs before the second.
export function frames(win, count = 2, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`the page drew no frame for ${timeoutMs} ms (is the tab in the background?)`)), timeoutMs);
    let left = count;
    const step = () => {
      if (--left <= 0) {
        clearTimeout(timer);
        resolve();
      } else win.requestAnimationFrame(step);
    };
    win.requestAnimationFrame(step);
  });
}

export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

// Synthetic touches on the lens canvas, in CSS px relative to the canvas.
export function touch(sim, lens) {
  const canvas = lens.canvas;
  const at = (p) => {
    const r = canvas.getBoundingClientRect();
    return { clientX: r.left + p.x, clientY: r.top + p.y };
  };
  const fire = (type, id, p, primary = true) => canvas.dispatchEvent(new sim.PointerEvent(type, {
    pointerId: id, pointerType: 'touch', isPrimary: primary, bubbles: true, cancelable: true, ...at(p),
  }));
  return {
    fire,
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

// The URLs of the files a window has requested so far (resource timing entries).
export function requestedFiles(win) {
  return win.performance.getEntriesByType('resource').map((e) => new URL(e.name).pathname);
}

/**
 * Builds the kit for one run.
 * @param {{ list: HTMLElement, frame: HTMLIFrameElement }} options
 *   `list` receives one item per check; `frame` hosts the Simulator.
 */
export function createKit({ list, frame }) {
  const results = [];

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

  // Opens the Simulator with `app` (and extra URL parameters) in the frame and
  // waits for the screen and lens pages. Each call replaces the previous Simulator.
  async function startSimulator(app, params = {}) {
    const query = new URLSearchParams({ app, ...params });
    if (!query.has('test')) query.set('test', '');
    frame.src = 'about:blank';
    await until(() => frame.contentWindow?.location.href === 'about:blank', 5000, 'the frame to clear');
    frame.src = `/simulator?${query.toString().replace(/=(?=&|$)/g, '')}`;
    const sim = await until(() => frame.contentWindow?.loupeSim && frame.contentWindow, 15000, 'the simulator');
    const { loupeSim } = sim;
    const lens = await until(() => sim.loupeLens, 10000, 'the lens');
    const screenWin = loupeSim.screenWindow;
    const screen = await until(() => screenWin.loupeScreen, 10000, 'the screen');
    return { sim, loupeSim, lens, screen, screenWin, hands: touch(sim, lens) };
  }

  return { results, check, assert, until, sleep, frames, touch, requestedFiles, startSimulator };
}
