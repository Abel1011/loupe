// Room client: the browser side of the room. Wraps a WebSocket, tags app
// messages with the app's channel, gives each Feature its own channel
// ("loupe:<name>"), passes library messages on "loupe:phone" to the library,
// drops every other channel, and reconnects on its own when the link drops.
// It has no camera or frame API: camera pictures never leave the phone.

import { build, parse, acceptForApp, byteLength, LIBRARY_CHANNEL, MESSAGE_LIMIT, PHONE_CHANNEL } from '../core/protocol.js';
import { featureChannel, featureOfChannel } from '../core/features/channels.js';
import { isFeatureName } from '../core/features/registry.js';
import { createBackoff, createRoomClientState } from '../core/reconnect.js';

/** Most phone messages kept while offline. */
export const OUTBOX_LIMIT = 200;

/** Most Feature sends per second from one page, per Feature (parts exempt). */
export const FEATURE_RATE_LIMIT = 30;
const RATE_WINDOW_MS = 1000;

/**
 * The relay's WebSocket URL. By default the relay is the server that served
 * the page (https -> wss). `relay` names another relay server: an http(s) or
 * ws(s) URL; a bare origin gets the /ws path.
 */
export function roomUrl(location, relay = null) {
  if (relay) {
    const u = new URL(relay, location?.href);
    if (u.protocol === 'http:') u.protocol = 'ws:';
    if (u.protocol === 'https:') u.protocol = 'wss:';
    if (u.pathname === '/') u.pathname = '/ws';
    return u.href;
  }
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${location.host}/ws`;
}

/**
 * createRoomClient({ url, role: 'host' | 'phone', roomId, appChannel, addScreen })
 *
 * addScreen (host only): join the room as another screen when it already has
 * one (up to MAX_SCREENS), or create it. Without it, hosting a room whose
 * first screen is connected is refused with host-conflict.
 *
 * Events (client.on(name, fn)):
 *   status (connected | reconnecting | host-gone | room-closed | conflict | room-full)
 *   welcome { phoneId, resumed }, screen (number), joined (phoneId), left (phoneId),
 *   screens ([number, ...])   every Screen_Number of the room, its first screen first
 *     (a host hears only its own); after each screen message
 *   host-left, host-back, room-closed, error (message), stopped,
 *   message { body, from, retained, kind }   app messages on the app channel only
 *   library { channel, body, from, retained, kind }   library messages on "loupe:phone"
 *     (the Phone_Colour and the retained "marker-frame" message)
 * While the room has several screens, a message from a screen also carries
 * `screen`, the Screen_Number that sent it; in a room with one screen it never does.
 *
 * client.feature(name) returns the Feature's own room handle (see below).
 *
 * Test-only options: WebSocketImpl, backoffMin, backoffMax, timers,
 * now (clock in ms for the Feature rate cap), warn (rate-cap warning).
 */
export function createRoomClient({
  url,
  role,
  roomId,
  appChannel,
  addScreen = false,
  WebSocketImpl,
  backoffMin,
  backoffMax,
  timers,
  now,
  warn,
}) {
  const WS = WebSocketImpl ?? globalThis.WebSocket;
  const clock = timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id) };
  const nowMs = now ?? (() => (globalThis.performance ? globalThis.performance.now() : Date.now()));
  const warnFn = warn ?? ((text) => console.warn(text));
  const machine = createRoomClientState({ role, roomId, backoff: createBackoff({ min: backoffMin, max: backoffMax }) });
  const listeners = new Map();
  let ws = null;
  let timer = null;
  let stopped = false;
  let screenNumber = null;
  let screens = [];
  // The screen a phone's messages are for while the room has several (the
  // lens sets it to the screen in view); null: the room's first screen.
  let targetScreen = null;
  // Retained sends and removals made while not connected, keyed by channel and
  // key: the latest per key goes out once the screen is accepted again, in the
  // order they were last made, so the retained state is never lost.
  const pendingRetained = new Map();
  const pendingKey = (channel, key) => `${channel}\u0000${key}`;
  const outbox = [];
  // Feature handles by Feature_Name, and each Feature's listeners.
  const featureHandles = new Map();
  const featureListeners = new Map();

  function emit(name, value) {
    for (const fn of listeners.get(name) ?? []) {
      try {
        fn(value);
      } catch (error) {
        console.error(`room client: a "${name}" listener failed`, error);
      }
    }
  }

  function run(actions) {
    for (const action of actions) {
      if (action.type === 'open-socket') {
        clock.clearTimeout(timer);
        timer = clock.setTimeout(() => {
          timer = null;
          openSocket();
        }, action.delay);
      } else if (action.type === 'send') {
        if (ws && ws.readyState === 1) ws.send(build(hostMessage(action.msg)));
      } else if (action.type === 'show') {
        emit('status', action.status);
      } else if (action.type === 'stop') {
        stopped = true;
        clock.clearTimeout(timer);
        timer = null;
        const old = ws;
        ws = null;
        if (old) old.close();
        emit('stopped');
      }
    }
  }

  // A screen that knows its Screen_Number names it when it hosts again, so a
  // room with several screens gives each one back its own place.
  function hostMessage(msg) {
    if (msg.t !== 'host') return msg;
    const out = { ...msg };
    if (addScreen) out.add = true;
    if (screenNumber !== null) out.number = screenNumber;
    return out;
  }

  function openSocket() {
    if (stopped) return;
    const socket = new WS(url);
    ws = socket;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      if (ws !== socket) return;
      ws = null;
      run(machine.on({ type: 'close' }));
    };
    socket.addEventListener('open', () => {
      if (ws === socket) run(machine.on({ type: 'open' }));
    });
    socket.addEventListener('message', (event) => {
      if (ws === socket) onText(event.data);
    });
    socket.addEventListener('close', end);
    socket.addEventListener('error', () => {
      end();
      try {
        socket.close();
      } catch {
        // already closing
      }
    });
  }

  function onText(text) {
    const result = parse(typeof text === 'string' ? text : String(text));
    if (!result.ok) return;
    const msg = result.msg;
    switch (msg.t) {
      case 'welcome':
        run(machine.on({ type: 'accepted', phoneId: msg.phoneId, token: msg.token, resumed: msg.resumed === true, hostGone: msg.hostGone === true }));
        emit('welcome', { phoneId: msg.phoneId, resumed: machine.resumed });
        flushOutbox();
        return;
      case 'screen':
        if (msg.channel !== LIBRARY_CHANNEL) return;
        screenNumber = msg.number;
        screens = msg.screens ? [...msg.screens] : [msg.number];
        if (role === 'host') {
          run(machine.on({ type: 'accepted' }));
          const pending = [...pendingRetained.values()];
          pendingRetained.clear();
          for (const pendingMsg of pending) sendApp(pendingMsg);
        }
        emit('screen', msg.number);
        emit('screens', [...screens]);
        return;
      case 'joined':
      case 'left':
        emit(msg.t, msg.phoneId);
        return;
      case 'host-left':
      case 'host-back':
      case 'room-closed':
        run(machine.on({ type: msg.t }));
        emit(msg.t);
        if (msg.t === 'host-back') flushOutbox();
        if (msg.t === 'room-closed') outbox.length = 0;
        return;
      case 'error':
        run(machine.on({ type: 'error', reason: msg.reason }));
        // A room that already has MAX_SCREENS screens: this screen stops, like a conflict.
        if (msg.reason === 'room-full' && role === 'host') run([...machine.on({ type: 'stop' }), { type: 'show', status: 'room-full' }]);
        emit('error', msg);
        return;
      case 'to':
      case 'all':
      case 'up':
        routeChannelMessage(msg);
        return;
      default:
    }
  }

  // Phone messages sent while the phone is offline (or the screen is gone)
  // wait here and go out in order once the screen can receive them.
  function flushOutbox() {
    while (outbox.length && role === 'phone' && machine.state === 'connected' && ws && ws.readyState === 1) {
      ws.send(build(outbox.shift()));
    }
  }

  // Sends a host message now, or keeps a retained send or a removal for
  // later. `text` is the already built message, when the caller built it.
  function sendApp(msg, text = build(msg)) {
    const ready = ws && ws.readyState === 1 && (machine.state === 'connected' || machine.state === 'host-gone') && !stopped;
    if (!ready) {
      if (msg.retain !== undefined && role === 'host' && !stopped) {
        // The latest send or removal for a key replaces any earlier one and
        // moves to the end, so queued changes go out in the order made.
        const key = pendingKey(msg.channel, msg.retain);
        pendingRetained.delete(key);
        pendingRetained.set(key, msg);
      }
      return false;
    }
    ws.send(text);
    return true;
  }

  // Phone -> screen: sent now, or queued in the one outbox shared by the App
  // and every Feature, so order is kept across channels.
  function sendUp(msg, text = build(msg)) {
    if (stopped) return false;
    if (screens.length > 1 && targetScreen !== null && screens.includes(targetScreen)) {
      msg = { ...msg, screen: targetScreen };
      text = build(msg);
    }
    if (machine.state === 'connected' && ws && ws.readyState === 1 && !outbox.length) {
      ws.send(text);
      return true;
    }
    outbox.push(msg);
    if (outbox.length > OUTBOX_LIMIT) outbox.shift();
    flushOutbox();
    return true;
  }

  // Inbound `to`, `all` and `up`: the App channel to the App listeners, a
  // Feature_Channel to that Feature's listeners, "loupe:phone" to the
  // library, anything else dropped.
  function routeChannelMessage(msg) {
    const value = { body: msg.body, from: msg.from ?? null, retained: msg.retain ?? null, kind: msg.t };
    if (msg.screen !== undefined) value.screen = msg.screen;
    if (acceptForApp(msg, appChannel)) {
      emit('message', value);
      return;
    }
    if (msg.channel === PHONE_CHANNEL) {
      emit('library', { channel: msg.channel, ...value });
      return;
    }
    const name = featureOfChannel(msg.channel);
    if (name === null) return;
    for (const fn of featureListeners.get(name) ?? []) {
      try {
        fn(value);
      } catch (error) {
        console.error(`room client: a listener of the "${name}" feature failed`, error);
      }
    }
  }

  // The Feature handle of design §6: its own channel, a size guard naming the
  // Feature and a sliding one-second rate cap that `{ parts: true }` skips.
  function createFeatureHandle(name) {
    const channel = featureChannel(name);
    const sentAt = [];
    let warned = false;

    function allowed(parts) {
      if (parts) return true;
      const t = nowMs();
      while (sentAt.length && t - sentAt[0] >= RATE_WINDOW_MS) sentAt.shift();
      if (sentAt.length >= FEATURE_RATE_LIMIT) {
        if (!warned) {
          warned = true;
          warnFn(`Feature "${name}" sends more than ${FEATURE_RATE_LIMIT} messages per second; extra messages are dropped`);
        }
        return false;
      }
      sentAt.push(t);
      return true;
    }

    function guarded(msg) {
      try {
        return build(msg);
      } catch (error) {
        const size = byteLength(JSON.stringify(msg) ?? '');
        if (size > MESSAGE_LIMIT) {
          throw new Error(`Feature "${name}": message of ${size} bytes exceeds the ${MESSAGE_LIMIT}-byte limit; nothing was sent`);
        }
        throw new Error(`Feature "${name}": ${error.message}`);
      }
    }

    // Builds first (throws before anything is sent), then applies the cap.
    function send(msg, options, deliver) {
      const text = guarded(msg);
      if (!allowed(options?.parts === true)) return false;
      return deliver(msg, text);
    }

    return Object.freeze({
      name,
      channel,
      /** Host only: to one phone. */
      sendToPhone(phoneId, body, options) {
        return send({ t: 'to', phoneId, channel, body }, options, sendApp);
      },
      /** Host only: to every phone. */
      sendToAll(body, options) {
        return send({ t: 'all', channel, body }, options, sendApp);
      },
      /** Host only: to every phone, kept by the relay for phones that join later. */
      sendRetained(key, body, options) {
        return send({ t: 'all', channel, body, retain: key }, options, sendApp);
      },
      /** Host only: asks the relay to drop the retained message under `key`. */
      removeRetained(key, options) {
        return send({ t: 'unretain', channel, retain: key }, options, sendApp);
      },
      /** Phone only: to the screen, through the same outbox as App messages. */
      sendToHost(body, options) {
        return send({ t: 'up', channel, body }, options, sendUp);
      },
      /** Receives `{ body, from, retained, kind }` for this Feature's channel only. */
      on(fn) {
        if (!featureListeners.has(name)) featureListeners.set(name, new Set());
        const set = featureListeners.get(name);
        const entry = (value) => fn(value);
        set.add(entry);
        return () => set.delete(entry);
      },
    });
  }

  return {
    on(name, fn) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(fn);
      return () => listeners.get(name).delete(fn);
    },
    start() {
      run(machine.on({ type: 'start' }));
    },
    /** Host only: to one phone. Returns false when the message could not be sent. */
    sendToPhone(phoneId, body) {
      return sendApp({ t: 'to', phoneId, channel: appChannel, body });
    },
    /** Host only: to every phone. */
    sendToAll(body) {
      return sendApp({ t: 'all', channel: appChannel, body });
    },
    /**
     * Host only: to every phone, and kept by the relay for phones that join
     * later. While the link is down, the latest body per key is kept here and
     * sent when the screen is back.
     */
    sendRetained(key, body) {
      return sendApp({ t: 'all', channel: appChannel, body, retain: key });
    },
    /**
     * Host only: asks the relay to drop the retained message under `key`, so
     * no phone that joins or rejoins later gets it. While the link is down,
     * the removal replaces any pending retained send under that key and goes
     * out once the screen is accepted again.
     */
    removeRetained(key) {
      return sendApp({ t: 'unretain', channel: appChannel, retain: key });
    },
    /**
     * The room handle of one Feature, bound to its Feature_Channel
     * "loupe:<name>". The same handle is returned for the same name.
     * Screen: sendToPhone(id, body), sendToAll(body), sendRetained(key, body),
     * removeRetained(key). Lens: sendToHost(body). Both: on(fn) -> unsubscribe.
     * Every send takes an optional last argument `{ parts: true }` that skips
     * the rate cap (the parts of one picture and the removals that follow).
     */
    feature(name) {
      if (!isFeatureName(name)) throw new Error(`Unknown feature "${String(name)}"`);
      if (!featureHandles.has(name)) featureHandles.set(name, createFeatureHandle(name));
      return featureHandles.get(name);
    },
    /**
     * Host only: library messages on "loupe:phone" (the Phone_Colour and the
     * retained "marker-frame" message). Same send path as App messages, so a
     * retained send made while not connected goes out once the screen is back.
     */
    library: Object.freeze({
      sendToPhone: (phoneId, body) => sendApp({ t: 'to', phoneId, channel: PHONE_CHANNEL, body }),
      sendRetained: (key, body) => sendApp({ t: 'all', channel: PHONE_CHANNEL, body, retain: key }),
    }),
    /**
     * Phone only: to the screen. While the phone is offline or the screen is
     * gone, messages are queued (up to OUTBOX_LIMIT, oldest dropped first) and
     * sent in order when the screen can receive them. Returns false only when
     * the client has stopped.
     */
    sendToHost(body) {
      if (stopped) return false;
      return sendUp({ t: 'up', channel: appChannel, body }); // throws now if the message is too large
    },
    /** Number of phone messages waiting to be sent. */
    get queued() {
      return outbox.length;
    },
    /** Test hook: closes the socket the way a dropped network would; reconnect follows. */
    dropLink() {
      if (ws) ws.close();
    },
    close() {
      run(machine.on({ type: 'stop' }));
    },
    get state() {
      return machine.state;
    },
    get phoneId() {
      return machine.phoneId;
    },
    get resumed() {
      return machine.resumed;
    },
    /** Host: its own Screen_Number. Phone: the room's first screen's. */
    get screenNumber() {
      return screenNumber;
    },
    /** Every Screen_Number of the room, its first screen first (a host knows only its own). */
    get screens() {
      return [...screens];
    },
    /**
     * Phone only: the screen that sendToHost and the Features' sendToHost reach
     * while the room has several screens (null: the room's first screen). A
     * number the room does not hold also means the first screen.
     */
    setTargetScreen(number) {
      targetScreen = Number.isInteger(number) ? number : null;
    },
    get targetScreen() {
      return targetScreen;
    },
    touchesAllowed() {
      return machine.touchesAllowed();
    },
  };
}
