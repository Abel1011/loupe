// A small fake page for Node tests of code that builds page elements through
// `container.ownerDocument`. Only what the library uses is here.
//
// createFakeDocument()      a document with a body (no window)
// createFakeWindow()        a window and document, with animation frames the
//                           test runs by hand, counted listeners, a camera
//                           stub, motion and orientation events, a microphone
//                           with Web Audio, local storage and download links
// createFakeSensorSource()  a Sensor_Source for the lens `sensors` start option
// createFakeStorage()       an in-memory Storage (getItem, setItem, ...)
//
// Every double is silent and leaves nothing behind: no timer is ever started,
// nothing plays sound, and every listener or stream can be removed or closed
// and counted afterwards.

// Events that give a page a user gesture (transient user activation).
const GESTURE_EVENTS = new Set(['click', 'pointerdown', 'pointerup', 'touchend', 'keydown']);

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

/** Runs fn as if inside a user gesture on the window (if there is one). */
function withGesture(win, fn) {
  const activation = win?.navigator?.userActivation;
  if (!activation) return fn();
  const before = activation.isActive;
  activation.isActive = true;
  activation.hasBeenActive = true;
  try {
    return fn();
  } finally {
    activation.isActive = before;
  }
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
    /**
     * Calls the listeners of `type`. Click, pointer down and up, touch end and
     * key down count as a user gesture while their listeners run.
     */
    fire(type, event) {
      const run = () => {
        for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
      };
      if (GESTURE_EVENTS.has(type)) withGesture(doc.defaultView, run);
      else run();
    },
    /** A person presses the element: fires `click` inside a user gesture. */
    click() {
      withGesture(doc.defaultView, () => {
        el.fire('click', { type: 'click', target: el, preventDefault() {} });
        const name = el.download || el.getAttribute('download');
        const win = doc.defaultView;
        if (el.tagName === 'A' && name !== null && name !== '' && win?.downloads) {
          const href = el.href || el.getAttribute('href') || '';
          win.downloads.push({ name, href, blob: win.objectUrls?.get(href) ?? null });
        }
      });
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
    /**
     * Encodes the canvas asynchronously (a microtask, no timer). The bytes
     * start like a real JPEG or PNG file; their count comes from the window's
     * `blobSize(canvas, type, quality)` option. The call is recorded in `ops`.
     */
    el.toBlob = (callback, type = 'image/png', quality) => {
      el.ops.push({ op: 'toBlob', type, quality });
      Promise.resolve().then(() => {
        if (!el.width || !el.height) return callback(null);
        const size = (doc.defaultView?.blobSize ?? defaultBlobSize)(el, type, quality);
        callback(new Blob([encodedBytes(type, size)], { type }));
      });
    };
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
  if (tag === 'a') {
    el.href = '';
    el.download = '';
  }
  return el;
}

/** A tenth of a byte per pixel, scaled by the JPEG quality (default 0.92). */
function defaultBlobSize(canvas, type, quality) {
  const q = type === 'image/jpeg' ? (typeof quality === 'number' ? quality : 0.92) : 1;
  return Math.max(16, Math.round(canvas.width * canvas.height * q * 0.1));
}

function encodedBytes(type, size) {
  const bytes = new Uint8Array(Math.max(size, 8));
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + 7) & 0xff;
  if (type === 'image/jpeg') {
    bytes.set([0xff, 0xd8, 0xff, 0xe0]);
    bytes.set([0xff, 0xd9], bytes.length - 2);
  } else {
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  }
  return bytes;
}

/**
 * An in-memory Storage like `window.localStorage`. `initial` gives the
 * stored strings at start.
 */
export function createFakeStorage(initial = {}) {
  const items = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
  return {
    get length() {
      return items.size;
    },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (k) => (items.has(String(k)) ? items.get(String(k)) : null),
    setItem: (k, v) => void items.set(String(k), String(v)),
    removeItem: (k) => void items.delete(String(k)),
    clear: () => items.clear(),
  };
}

function namedError(name, message = name) {
  const error = new Error(message);
  error.name = name;
  return error;
}

/** A listener set that can be counted. */
function createListeners() {
  const set = new Set();
  return {
    add(fn) {
      set.add(fn);
      return () => set.delete(fn);
    },
    delete: (fn) => set.delete(fn),
    emit(value) {
      for (const fn of [...set]) fn(value);
    },
    get size() {
      return set.size;
    },
  };
}

/**
 * Copies the next sample block into `out` (zeros after the block). Returns
 * false and fills zeros when no block is waiting.
 */
function readBlock(queue, out) {
  const block = queue.shift();
  out.fill(0);
  if (!block) return false;
  out.set(block.length > out.length ? block.subarray(0, out.length) : block);
  return true;
}

function orientationReading(r = {}) {
  return { alpha: 0, beta: 0, gamma: 0, absolute: false, ...r };
}

function motionReading(r = {}) {
  return {
    acceleration: { x: 0, y: 0, z: 0 },
    accelerationIncludingGravity: { x: 0, y: 0, z: 9.81 },
    rotationRate: { alpha: 0, beta: 0, gamma: 0 },
    interval: 16,
    ...r,
  };
}

const SCREEN_TYPES = { 0: 'portrait-primary', 90: 'landscape-primary', 180: 'portrait-secondary', 270: 'landscape-secondary' };

/**
 * A fake window. Animation frames only run when the test calls runFrames(n).
 *
 * Options:
 * - `camera`: { ok: true, torch } gives a stream whose video track records
 *   stop(), reports `getCapabilities().torch` when `torch` is true and accepts
 *   `applyConstraints({ advanced: [{ torch }] })` (rejected with
 *   OverconstrainedError without torch); { ok: false, name } rejects.
 * - `motion`: how device orientation and motion behave.
 *   'open'    events exist and need no permission (Android Chrome, default);
 *   'granted' / 'denied'  `DeviceOrientationEvent.requestPermission()` and
 *             `DeviceMotionEvent.requestPermission()` resolve with that answer
 *             and events reach listeners only after 'granted';
 *   'missing' the page has no such events at all.
 * - `microphone`: { ok: true, sampleRate, blocks } gives an audio stream for
 *   `getUserMedia({ audio })`; an AnalyserNode connected to it returns the
 *   given Float32Array blocks one per `getFloatTimeDomainData` call, then
 *   silence. { ok: false, name } rejects with that error name.
 * - `storage`: the initial `localStorage` items, or 'blocked' to make every
 *   access to `localStorage` throw a SecurityError.
 * - `blobSize(canvas, type, quality)`: byte count of `canvas.toBlob` output.
 * - `screenAngle`: the start angle of `screen.orientation`.
 *
 * Test controls: runFrames, fireOrientation, fireMotion, setScreenAngle,
 * feedAudio, and the records tracks, audioContexts, permissionRequests,
 * downloads and objectUrls.
 */
export function createFakeWindow({
  camera = { ok: true },
  motion = 'open',
  microphone = { ok: true },
  storage = {},
  blobSize = defaultBlobSize,
  screenAngle = 0,
} = {}) {
  const listeners = new Map();
  let nextFrame = 1;
  const frames = new Map();
  const tracks = [];
  const audioContexts = [];
  const permissionRequests = [];
  const audioQueue = [...(microphone.blocks ?? [])];
  const objectUrls = new Map();
  let nextUrl = 1;
  let motionAllowed = motion === 'open';
  const store = storage === 'blocked' ? null : createFakeStorage(storage);

  const userActivation = { isActive: false, hasBeenActive: false };
  const record = (kind) => permissionRequests.push({ kind, inGesture: userActivation.isActive });

  const emit = (type, event) => {
    for (const fn of [...(listeners.get(type) ?? [])]) fn(event);
  };

  function makeVideoTrack() {
    const track = {
      kind: 'video',
      stopped: false,
      torch: false,
      constraints: [],
      stop() {
        track.stopped = true;
      },
      getCapabilities: () => (camera.torch ? { torch: true } : {}),
      getSettings: () => (camera.torch ? { torch: track.torch } : {}),
      async applyConstraints(constraints = {}) {
        track.constraints.push(constraints);
        if (track.stopped) throw namedError('InvalidStateError');
        for (const set of constraints.advanced ?? []) {
          if ('torch' in set) {
            if (!camera.torch) throw namedError('OverconstrainedError', 'torch is not supported');
            track.torch = Boolean(set.torch);
          }
        }
      },
    };
    return track;
  }

  function makeAudioTrack() {
    const track = {
      kind: 'audio',
      stopped: false,
      stop() {
        track.stopped = true;
      },
    };
    return track;
  }

  // Web Audio double. Nothing is ever played: `connectedToDestination` tells
  // a test whether any node was wired to the speakers.
  function AudioContext() {
    const ctx = {
      sampleRate: microphone.sampleRate ?? 48000,
      state: userActivation.isActive ? 'running' : 'suspended',
      connectedToDestination: false,
      destination: { kind: 'destination' },
      currentTime: 0,
      async resume() {
        if (ctx.state !== 'closed') ctx.state = 'running';
      },
      async suspend() {
        if (ctx.state !== 'closed') ctx.state = 'suspended';
      },
      async close() {
        ctx.state = 'closed';
      },
      createMediaStreamSource(stream) {
        const source = node();
        source.stream = stream;
        return source;
      },
      createAnalyser() {
        const analyser = node();
        analyser.fftSize = 2048;
        analyser.smoothingTimeConstant = 0.8;
        Object.defineProperty(analyser, 'frequencyBinCount', { get: () => analyser.fftSize / 2 });
        const live = () =>
          ctx.state !== 'closed' &&
          analyser.inputs.some((s) => s.stream?.getTracks().some((t) => t.kind === 'audio' && !t.stopped));
        analyser.getFloatTimeDomainData = (out) => (live() ? readBlock(audioQueue, out) : out.fill(0));
        analyser.getByteTimeDomainData = (out) => {
          const f = new Float32Array(out.length);
          if (live()) readBlock(audioQueue, f);
          for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(128 + f[i] * 128)));
        };
        // The spectrum is not simulated; Features compute what they need from
        // the time-domain samples.
        analyser.getFloatFrequencyData = (out) => out.fill(-100);
        analyser.getByteFrequencyData = (out) => out.fill(0);
        return analyser;
      },
      createGain() {
        const gain = node();
        gain.gain = { value: 1 };
        return gain;
      },
    };
    function node() {
      const n = {
        inputs: [],
        outputs: [],
        connect(target) {
          if (target === ctx.destination) ctx.connectedToDestination = true;
          else target.inputs?.push(n);
          n.outputs.push(target);
          return target;
        },
        disconnect() {
          for (const t of n.outputs) if (t.inputs) t.inputs = t.inputs.filter((s) => s !== n);
          n.outputs = [];
        },
      };
      return n;
    }
    audioContexts.push(ctx);
    return ctx;
  }

  const screenListeners = new Map();
  const orientation = {
    angle: screenAngle,
    type: SCREEN_TYPES[screenAngle] ?? 'portrait-primary',
    addEventListener(type, fn) {
      if (!screenListeners.has(type)) screenListeners.set(type, new Set());
      screenListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      screenListeners.get(type)?.delete(fn);
    },
    get listenerCount() {
      let n = 0;
      for (const set of screenListeners.values()) n += set.size;
      return n;
    },
  };

  const win = {
    devicePixelRatio: 1,
    innerWidth: 400,
    innerHeight: 800,
    isSecureContext: true,
    iframeDocument: null,
    tracks,
    audioContexts,
    permissionRequests,
    downloads: [],
    objectUrls,
    blobSize,
    screen: { orientation },
    AudioContext,
    URL: {
      createObjectURL(blob) {
        const url = `blob:fake/${nextUrl++}`;
        objectUrls.set(url, blob);
        return url;
      },
      revokeObjectURL(url) {
        objectUrls.delete(url);
      },
    },
    navigator: {
      userActivation,
      mediaDevices: {
        getUserMedia: async (constraints = { video: true }) => {
          if (constraints.audio && !constraints.video) {
            record('microphone');
            if (!microphone.ok) throw namedError(microphone.name ?? 'NotAllowedError', 'denied');
            const track = makeAudioTrack();
            tracks.push(track);
            return { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [] };
          }
          if (!camera.ok) throw namedError(camera.name ?? 'NotAllowedError', 'denied');
          const track = makeVideoTrack();
          tracks.push(track);
          return { getTracks: () => [track], getVideoTracks: () => [track], getAudioTracks: () => [] };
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
    /** Number of window listeners (all types, `screen.orientation` not included). */
    get listenerCount() {
      let n = 0;
      for (const set of listeners.values()) n += set.size;
      return n;
    },
    /** The phone turns: a `deviceorientation` event in degrees, if allowed. */
    fireOrientation(reading) {
      if (motion !== 'missing' && motionAllowed) emit('deviceorientation', orientationReading(reading));
    },
    /** The phone moves: a `devicemotion` event (m/s², deg/s, ms), if allowed. */
    fireMotion(reading) {
      if (motion !== 'missing' && motionAllowed) emit('devicemotion', motionReading(reading));
    },
    /** The screen rotates to 0, 90, 180 or 270 degrees. */
    setScreenAngle(angle) {
      orientation.angle = angle;
      orientation.type = SCREEN_TYPES[angle] ?? orientation.type;
      for (const fn of [...(screenListeners.get('change') ?? [])]) fn({ type: 'change' });
    },
    /** More microphone samples, read one block per analyser call. */
    feedAudio(...blocks) {
      audioQueue.push(...blocks);
    },
    /** Audio contexts not yet closed. */
    get openAudioContexts() {
      return audioContexts.filter((c) => c.state !== 'closed').length;
    },
  };

  Object.defineProperty(win, 'localStorage', {
    get() {
      if (!store) throw namedError('SecurityError', 'storage is blocked');
      return store;
    },
  });

  if (motion !== 'missing') {
    const ask = (kind) => async () => {
      record(kind);
      if (motion === 'granted') motionAllowed = true;
      return motion;
    };
    win.DeviceOrientationEvent = function DeviceOrientationEvent() {};
    win.DeviceMotionEvent = function DeviceMotionEvent() {};
    if (motion === 'granted' || motion === 'denied') {
      win.DeviceOrientationEvent.requestPermission = ask('orientation');
      win.DeviceMotionEvent.requestPermission = ask('motion');
    }
  }

  const doc = createFakeDocument(win);
  win.document = doc;
  return { win, doc };
}

/**
 * A Sensor_Source for the lens `sensors` start option, so tests and the
 * Simulator give rotation, motion, orientation and microphone readings
 * without a phone. Features read it as `ctx.sensors`:
 *
 * - `requestMotion()` -> Promise<'granted' | 'denied' | 'unavailable'>;
 *   readings flow only after it resolved 'granted'.
 * - `onOrientation(fn)` -> off; fn({ alpha, beta, gamma, absolute, time }) in degrees.
 * - `onMotion(fn)` -> off; fn({ acceleration, accelerationIncludingGravity,
 *   rotationRate, interval, time }) in m/s², deg/s and ms.
 * - `screenAngle()` -> 0, 90, 180 or 270; `onScreenAngle(fn)` -> off.
 * - `openMicrophone()` -> Promise<{ sampleRate, read(out), close() }>; `read`
 *   fills a Float32Array with the next sample block and returns true, or
 *   fills zeros and returns false when no block is waiting. Rejects with an
 *   Error named NotAllowedError or NotFoundError.
 *
 * Options: `motion` ('granted' | 'denied' | 'missing'), `microphone`
 * ({ ok: true, sampleRate } or { ok: false, name }), `screenAngle`.
 *
 * Test controls: emitOrientation, emitMotion, setScreenAngle, feedAudio, and
 * the records `requests`, `listenerCount` and `openMicrophones`.
 */
export function createFakeSensorSource({ motion = 'granted', microphone = { ok: true }, screenAngle = 0 } = {}) {
  const orientationListeners = createListeners();
  const motionListeners = createListeners();
  const screenListeners = createListeners();
  const audioQueue = [];
  const requests = [];
  let allowed = false;
  let angle = screenAngle;
  let openMics = 0;
  let time = 0;

  return {
    async requestMotion() {
      requests.push('motion');
      if (motion === 'missing') return 'unavailable';
      if (motion === 'granted') allowed = true;
      return motion === 'granted' ? 'granted' : 'denied';
    },
    onOrientation: (fn) => orientationListeners.add(fn),
    onMotion: (fn) => motionListeners.add(fn),
    screenAngle: () => angle,
    onScreenAngle: (fn) => screenListeners.add(fn),
    async openMicrophone() {
      requests.push('microphone');
      if (!microphone.ok) throw namedError(microphone.name ?? 'NotAllowedError', 'microphone not available');
      openMics++;
      let open = true;
      return {
        sampleRate: microphone.sampleRate ?? 48000,
        read: (out) => (open ? readBlock(audioQueue, out) : (out.fill(0), false)),
        close() {
          if (open) openMics--;
          open = false;
        },
      };
    },

    // Test controls.
    emitOrientation(reading = {}) {
      time = reading.time ?? time + 16;
      if (allowed) orientationListeners.emit(orientationReading({ time, ...reading }));
    },
    emitMotion(reading = {}) {
      time = reading.time ?? time + 16;
      if (allowed) motionListeners.emit(motionReading({ time, ...reading }));
    },
    setScreenAngle(next) {
      angle = next;
      screenListeners.emit(next);
    },
    feedAudio(...blocks) {
      audioQueue.push(...blocks);
    },
    requests,
    get listenerCount() {
      return orientationListeners.size + motionListeners.size + screenListeners.size;
    },
    get openMicrophones() {
      return openMics;
    },
  };
}
