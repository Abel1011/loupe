// Mount: everything a Loupe view adds to an element, recorded so stop() can
// take it all away again. Used by startScreen, startLens and startSimulator so
// a framework component can mount and unmount them.

/**
 * The visible area of a window in CSS px: the visual viewport when the browser
 * has one (on Android Chrome it excludes the toolbar and the keyboard), else
 * the inner size. Zeros when the window has neither.
 */
export function visibleSize(win) {
  const vv = win?.visualViewport;
  const pick = (a, b) => (Number.isFinite(a) && a > 0 ? a : Number.isFinite(b) && b > 0 ? b : 0);
  return { width: pick(vv?.width, win?.innerWidth), height: pick(vv?.height, win?.innerHeight) };
}

const NO_INSETS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });

export function createMount(root) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const added = [];
  const listeners = [];
  const cleanups = [];
  const dataKeys = new Set();
  const styles = new Map();
  let stopped = false;
  let probe = null;

  const mount = {
    root,
    doc,
    win,
    get stopped() {
      return stopped;
    },
    /** Creates an element and appends it to parent (root by default). */
    element(tag, className = '', parent = root) {
      const el = doc.createElement(tag);
      if (className) el.className = className;
      parent.appendChild(el);
      if (parent === root) added.push(el);
      return el;
    },
    /** Records an element another helper already appended to root. */
    adopt(el) {
      if (el) added.push(el);
      return el;
    },
    listen(target, type, fn, options) {
      target.addEventListener(type, fn, options);
      listeners.push([target, type, fn, options]);
    },
    /** Sets root.dataset[key]; removed on stop. */
    data(key, value) {
      if (stopped) return;
      dataKeys.add(key);
      root.dataset[key] = value;
    },
    /** Sets root.style[prop]; the previous value comes back on stop. */
    style(prop, value) {
      if (!styles.has(prop)) styles.set(prop, root.style[prop] ?? '');
      root.style[prop] = value;
    },
    /** Makes root a positioned box for the absolutely placed canvases, if it is not one. */
    position() {
      const current = win.getComputedStyle ? win.getComputedStyle(root).position : root.style.position;
      if (!current || current === 'static') mount.style('position', 'relative');
      mount.style('overflow', 'hidden');
    },
    /** Calls fn whenever the visible area may have changed (window resize, visual viewport resize or scroll). */
    watchView(fn) {
      mount.listen(win, 'resize', fn);
      if (win.visualViewport?.addEventListener) {
        mount.listen(win.visualViewport, 'resize', fn);
        mount.listen(win.visualViewport, 'scroll', fn);
      }
    },
    /**
     * When root is the page body (the standalone pages), sizes it to the
     * visible area and keeps it so. 100vh on Android Chrome includes the area
     * behind the toolbar; the visual viewport does not. Any other root is
     * left to its owner.
     */
    fitVisible() {
      if (root !== doc.body && root !== doc.documentElement) return;
      const fit = () => {
        const { width, height } = visibleSize(win);
        if (!(height > 0)) return;
        mount.style('height', `${height}px`);
        if (width > 0) mount.style('width', `${width}px`);
      };
      fit();
      mount.watchView(fit);
    },
    /**
     * Safe-area insets in CSS px (notches, gesture bar), read through a hidden
     * probe whose padding is env(safe-area-inset-*). All zeros where the
     * browser has no such support. Needs viewport-fit=cover in the page.
     */
    insets() {
      if (!win.CSS?.supports?.('padding-top', 'env(safe-area-inset-top)') || !win.getComputedStyle) return NO_INSETS;
      if (!probe) {
        probe = mount.element('div', 'loupe-inset-probe');
        Object.assign(probe.style, {
          position: 'absolute', left: '0', top: '0', width: '0', height: '0', visibility: 'hidden', pointerEvents: 'none',
          paddingTop: 'env(safe-area-inset-top, 0px)', paddingRight: 'env(safe-area-inset-right, 0px)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)', paddingLeft: 'env(safe-area-inset-left, 0px)',
        });
      }
      const cs = win.getComputedStyle(probe);
      const px = (v) => (Number.isFinite(parseFloat(v)) ? Math.max(0, parseFloat(v)) : 0);
      return { top: px(cs.paddingTop), right: px(cs.paddingRight), bottom: px(cs.paddingBottom), left: px(cs.paddingLeft) };
    },
    /** Runs fn on every animation frame until stop. */
    loop(fn) {
      let id = null;
      const step = (t) => {
        id = null;
        if (stopped) return;
        fn(t);
        if (!stopped) id = win.requestAnimationFrame(step);
      };
      id = win.requestAnimationFrame(step);
      cleanups.push(() => {
        if (id !== null) win.cancelAnimationFrame?.(id);
        id = null;
      });
    },
    onStop(fn) {
      cleanups.push(fn);
    },
    /** Undoes everything, in reverse order. Safe to call more than once. */
    stop() {
      if (stopped) return;
      stopped = true;
      for (const fn of cleanups.reverse()) {
        try {
          fn();
        } catch (error) {
          console.error('Loupe: cleanup failed', error);
        }
      }
      for (const [target, type, fn, options] of listeners) target.removeEventListener(type, fn, options);
      for (const el of added) {
        if (el.remove) el.remove();
        else el.parentNode?.removeChild(el);
      }
      for (const key of dataKeys) delete root.dataset[key];
      for (const [prop, value] of styles) root.style[prop] = value;
    },
  };
  return mount;
}

/** A canvas that fills its positioned parent. */
export function fillCanvas(canvas) {
  Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', display: 'block' });
  return canvas;
}
