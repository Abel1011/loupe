// Room client: the browser side of the room. Wraps a WebSocket, tags app
// messages with the app's channel, drops other channels, and reconnects on its
// own when the link drops. It has no camera or frame API: camera pictures
// never leave the phone.

import { build, parse, acceptForApp, LIBRARY_CHANNEL } from '../core/protocol.js';
import { createBackoff, createRoomClientState } from '../core/reconnect.js';

/** The relay's WebSocket URL for a page location (https -> wss). */
/** Most phone messages kept while offline. */
export const OUTBOX_LIMIT = 200;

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
 * createRoomClient({ url, role: 'host' | 'phone', roomId, appChannel })
 *
 * Events (client.on(name, fn)):
 *   status (connected | reconnecting | host-gone | room-closed | conflict)
 *   welcome { phoneId, resumed }, screen (number), joined (phoneId), left (phoneId),
 *   host-left, host-back, room-closed, error (message), stopped,
 *   message { body, from, retained, kind }   app messages on the app channel only
 *
 * Test-only options: WebSocketImpl, backoffMin, backoffMax, timers.
 */
export function createRoomClient({
  url,
  role,
  roomId,
  appChannel,
  WebSocketImpl,
  backoffMin,
  backoffMax,
  timers,
}) {
  const WS = WebSocketImpl ?? globalThis.WebSocket;
  const clock = timers ?? { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id) };
  const machine = createRoomClientState({ role, roomId, backoff: createBackoff({ min: backoffMin, max: backoffMax }) });
  const listeners = new Map();
  let ws = null;
  let timer = null;
  let stopped = false;
  let screenNumber = null;
  // Retained sends made while not connected: the latest per key goes out
  // once the screen is accepted again, so its state is never lost.
  const pendingRetained = new Map();
  const outbox = [];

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
        if (ws && ws.readyState === 1) ws.send(build(action.msg));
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
        if (role === 'host') {
          run(machine.on({ type: 'accepted' }));
          for (const [key, body] of pendingRetained) sendApp({ t: 'all', channel: appChannel, body, retain: key });
          pendingRetained.clear();
        }
        emit('screen', msg.number);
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
        emit('error', msg);
        return;
      case 'to':
      case 'all':
      case 'up':
        // Library messages are handled above; app messages pass only on the app channel.
        if (!acceptForApp(msg, appChannel)) return;
        emit('message', { body: msg.body, from: msg.from ?? null, retained: msg.retain ?? null, kind: msg.t });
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

  function sendApp(msg) {
    const ready = ws && ws.readyState === 1 && (machine.state === 'connected' || machine.state === 'host-gone') && !stopped;
    if (!ready) {
      if (msg.retain !== undefined && role === 'host' && !stopped) {
        build(msg); // throws now if the message is too large
        pendingRetained.set(msg.retain, msg.body);
      }
      return false;
    }
    ws.send(build(msg));
    return true;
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
     * Phone only: to the screen. While the phone is offline or the screen is
     * gone, messages are queued (up to OUTBOX_LIMIT, oldest dropped first) and
     * sent in order when the screen can receive them. Returns false only when
     * the client has stopped.
     */
    sendToHost(body) {
      const msg = { t: 'up', channel: appChannel, body };
      if (stopped) return false;
      if (machine.state === 'connected' && ws && ws.readyState === 1 && !outbox.length) {
        ws.send(build(msg));
        return true;
      }
      build(msg); // throws now if the message is too large
      outbox.push(msg);
      if (outbox.length > OUTBOX_LIMIT) outbox.shift();
      flushOutbox();
      return true;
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
    get screenNumber() {
      return screenNumber;
    },
    touchesAllowed() {
      return machine.touchesAllowed();
    },
  };
}
