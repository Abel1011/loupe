// A small fake page for Node tests of code that builds page elements through
// `container.ownerDocument`. Only what the library uses is here.
//
// createFakeDocument()  a document with a body (no window)
// createFakeWindow()    a window and document, with animation frames the test
//                       runs by hand, counted listeners and a camera stub

export function createFakeDocument(win = null) {
  const doc = {
    defaultView: win,
    createElement(tag) {
      return createElement(doc, tag);
    },
    querySelector(selector) {
      return doc.body.querySelector(selector);
    },
  };
  doc.body = createElement(doc, 'body');
  return doc;
}

function matches(el, selector) {
  const [tag, ...classes] = selector.split('.');
  if (tag && el.tagName !== tag.toUpperCase()) return false;
  const own = String(el.className).split(/\s+/);
  return classes.every((c) => own.includes(c));
}

function createElement(doc, tag) {
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    ownerDocument: doc,
    children: [],
    attributes: {},
    dataset: {},
    className: '',
    textContent: '',
    hidden: false,
    style: {},
    clientWidth: 0,
    clientHeight: 0,
    parentNode: null,
    appendChild(child) {
      if (child.parentNode) child.parentNode.children = child.parentNode.children.filter((c) => c !== child);
      el.children.push(child);
      child.parentNode = el;
      return child;
    },
    append(...nodes) {
      for (const n of nodes) if (typeof n === 'object') el.appendChild(n);
    },
    removeChild(child) {
      el.children = el.children.filter((c) => c !== child);
      child.parentNode = null;
      return child;
    },
    remove() {
      if (el.parentNode) el.parentNode.removeChild(el);
    },
    setAttribute(name, value) {
      el.attributes[name] = String(value);
    },
    getAttribute(name) {
      return el.attributes[name] ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    /** Number of listeners attached (all types). */
    get listenerCount() {
      let n = 0;
      for (const set of listeners.values()) n += set.size;
      return n;
    },
    fire(type, event) {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: el.clientWidth, height: el.clientHeight }),
    querySelector(selector) {
      for (const c of el.children) {
        if (matches(c, selector)) return c;
        const deep = c.querySelector(selector);
        if (deep) return deep;
      }
      return null;
    },
    /** Every descendant whose class list contains `name`. */
    findAll(name) {
      const out = [];
      const walk = (e) => {
        for (const c of e.children) {
          if (String(c.className).split(/\s+/).includes(name)) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
  };
  if (tag === 'canvas') {
    el.width = 300;
    el.height = 150;
    el.ops = [];
    const ctx = {
      fillStyle: '#000',
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'low',
      fillRect: (x, y, w, h) => el.ops.push({ op: 'fillRect', fillStyle: ctx.fillStyle, x, y, w, h }),
      drawImage: (source, ...args) => el.ops.push({ op: 'drawImage', source, args }),
      getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      measureText: () => ({ width: 0 }),
    };
    // Any other drawing call is accepted and does nothing.
    const proxy = new Proxy(ctx, {
      get: (target, prop) => (prop in target ? target[prop] : () => {}),
      set: (target, prop, value) => {
        target[prop] = value;
        return true;
      },
    });
    el.getContext = () => proxy;
  }
  if (tag === 'video') {
    el.videoWidth = 0;
    el.videoHeight = 0;
    el.readyState = 0;
    el.srcObject = null;
    el.play = () => Promise.resolve();
  }
  if (tag === 'iframe') {
    el.contentDocument = doc.defaultView?.iframeDocument ?? null;
    el.contentWindow = null;
  }
  return el;
}

/**
 * A fake window. Animation frames only run when the test calls runFrames(n).
 * `camera` controls getUserMedia: { ok: true } gives a stream whose track
 * records stop(); { ok: false, name } rejects with that error name.
 */
export function createFakeWindow({ camera = { ok: true } } = {}) {
  const listeners = new Map();
  let nextFrame = 1;
  const frames = new Map();
  const tracks = [];
  const win = {
    devicePixelRatio: 1,
    innerWidth: 400,
    innerHeight: 800,
    isSecureContext: true,
    iframeDocument: null,
    tracks,
    navigator: {
      mediaDevices: {
        getUserMedia: async () => {
          if (!camera.ok) {
            const error = new Error('denied');
            error.name = camera.name ?? 'NotAllowedError';
            throw error;
          }
          const track = { stopped: false, stop() { track.stopped = true; } };
          tracks.push(track);
          return { getTracks: () => [track] };
        },
      },
    },
    getComputedStyle: (el) => ({ position: el.style.position || 'static' }),
    requestAnimationFrame(fn) {
      const id = nextFrame++;
      frames.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      frames.delete(id);
    },
    /** Runs the frames due now, n times. */
    runFrames(n = 1, time = 0) {
      for (let i = 0; i < n; i++) {
        const due = [...frames.values()];
        frames.clear();
        for (const fn of due) fn(time + i * 16);
      }
    },
    get pendingFrames() {
      return frames.size;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    get listenerCount() {
      let n = 0;
      for (const set of listeners.values()) n += set.size;
      return n;
    },
  };
  const doc = createFakeDocument(win);
  win.document = doc;
  return { win, doc };
}
