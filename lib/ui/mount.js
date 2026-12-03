// Mount: everything a Loupe view adds to an element, recorded so stop() can
// take it all away again. Used by startScreen, startLens and startSimulator so
// a framework component can mount and unmount them.

export function createMount(root) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const added = [];
  const listeners = [];
  const cleanups = [];
  const dataKeys = new Set();
  const styles = new Map();
  let stopped = false;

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
