// Automatic reconnect: the backoff schedule and the room client's state
// machine. Pure: no timers and no sockets. The room client runs the actions
// this module returns.

export const GRACE_MS = 30_000;
export const PHONE_GRACE_MS = 30_000;
export const BACKOFF_MIN_MS = 500;
export const BACKOFF_MAX_MS = 8_000;

/**
 * Waits between reconnect attempts: start at `min`, double after each failed
 * attempt, never more than `max`, never give up, back to `min` after a success.
 * `min` and `max` are overridable for tests only.
 */
export function createBackoff({ min = BACKOFF_MIN_MS, max = BACKOFF_MAX_MS } = {}) {
  let wait = min;
  return {
    /** The wait before the next attempt. */
    nextDelay() {
      return wait;
    },
    onFailure() {
      wait = Math.min(max, wait * 2);
    },
    onSuccess() {
      wait = min;
    },
  };
}

/**
 * State machine of one room client (role 'host' or 'phone').
 *
 * States: idle, connecting, hosting/joining (socket open, waiting to be
 * accepted), connected, reconnecting, rehosting/rejoining, host-gone (phone
 * only, the screen dropped) and stopped.
 *
 * on(event) returns the actions to run:
 *   { type: 'open-socket', delay }   open a new socket after `delay` ms
 *   { type: 'send', msg }            send a protocol message
 *   { type: 'show', status }         status for the page: connected,
 *                                    reconnecting, host-gone, room-closed, conflict
 *   { type: 'stop' }                 close the socket and never retry
 *
 * Events: start, open, accepted (host got its screen number, or phone got
 * welcome), close (WebSocket close or error), host-left, host-back,
 * room-closed, error { reason }, stop.
 */
export function createRoomClientState({ role, roomId, backoff = createBackoff() }) {
  if (role !== 'host' && role !== 'phone') throw new Error(`Unknown role ${role}`);
  let state = 'idle';
  let token = null;
  let phoneId = null;
  let resumed = false;

  const roleMessage = () => (role === 'host'
    ? { t: 'host', room: roomId }
    : token ? { t: 'join', room: roomId, token } : { t: 'join', room: roomId });

  const reconnect = (failed) => {
    if (failed) backoff.onFailure();
    state = 'reconnecting';
    return [{ type: 'show', status: 'reconnecting' }, { type: 'open-socket', delay: backoff.nextDelay() }];
  };

  function on(event) {
    if (state === 'stopped') return [];
    switch (event.type) {
      case 'start':
        if (state !== 'idle') return [];
        state = 'connecting';
        return [{ type: 'open-socket', delay: 0 }];
      case 'open':
        if (state === 'connecting') state = role === 'host' ? 'hosting' : 'joining';
        else if (state === 'reconnecting') state = role === 'host' ? 'rehosting' : 'rejoining';
        else return [];
        return [{ type: 'send', msg: roleMessage() }];
      case 'accepted': {
        if (!['hosting', 'joining', 'rehosting', 'rejoining'].includes(state)) return [];
        if (role === 'phone') {
          resumed = Boolean(event.resumed) && phoneId === event.phoneId;
          phoneId = event.phoneId;
          token = event.token;
        }
        backoff.onSuccess();
        if (role === 'phone' && event.hostGone) {
          // Joined a room whose screen is gone: wait for host-back.
          state = 'host-gone';
          return [{ type: 'show', status: 'host-gone' }];
        }
        state = 'connected';
        return [{ type: 'show', status: 'connected' }];
      }
      case 'close':
        if (state === 'idle') return [];
        // A reconnect attempt that closed before being accepted failed, so the
        // next wait doubles. A drop of a working link, or of the very first
        // attempt, waits the current (shortest) delay.
        return reconnect(['reconnecting', 'rehosting', 'rejoining'].includes(state));
      case 'host-left':
        if (role !== 'phone' || state !== 'connected') return [];
        state = 'host-gone';
        return [{ type: 'show', status: 'host-gone' }];
      case 'host-back':
        if (role !== 'phone' || state !== 'host-gone') return [];
        state = 'connected';
        return [{ type: 'show', status: 'connected' }];
      case 'room-closed':
        state = 'stopped';
        return [{ type: 'stop' }, { type: 'show', status: 'room-closed' }];
      case 'error':
        if (event.reason === 'host-conflict' && role === 'host') {
          state = 'stopped';
          return [{ type: 'stop' }, { type: 'show', status: 'conflict' }];
        }
        return [];
      case 'stop':
        state = 'stopped';
        return [{ type: 'stop' }];
      default:
        return [];
    }
  }

  return {
    on,
    get state() {
      return state;
    },
    get phoneId() {
      return phoneId;
    },
    get token() {
      return token;
    },
    /** True when the last welcome gave back the same phone id. */
    get resumed() {
      return resumed;
    },
    /** Touches reach the app only while connected and the screen is there. */
    touchesAllowed() {
      return state === 'connected';
    },
  };
}
