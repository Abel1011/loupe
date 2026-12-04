// Room protocol: build and parse every message that travels through the relay.
//
// One module defines the wire format for the relay, the screen page and the
// lens page. Every message is a JSON object whose `t` field names its type.
// App payloads travel in `body` and are never read by the relay.

export const MESSAGE_LIMIT = 64 * 1024;

/** Channel reserved for library messages (for example the screen number). */
export const LIBRARY_CHANNEL = 'loupe';

/** Most screens that host one room together, each with its own Screen_Number. */
export const MAX_SCREENS = 3;

// Several screens in one room: a `host` message with `add: true` joins an
// existing room as another screen (or creates it), and `number` names the
// Screen_Number a reconnecting screen held. While a room has more than one
// screen, the relay tags what a screen sends to phones with `screen` (its
// Screen_Number), lists every Screen_Number in the `screen` message
// (`screens`, the room's first screen first), and a phone's `up` may name the
// screen it is for. A room with one screen sends none of these fields.

// Feature_Channels ("loupe:<name>") and the library channel PHONE_CHANNEL
// ("loupe:phone") are plain channel strings: `to`, `all` and `up` carry them
// unchanged. The Screen_Page sends each Phone its Phone_Colour as a `to`
// message on PHONE_CHANNEL with body { color }; the `screen` message (on
// LIBRARY_CHANNEL) is sent by the relay only.
export { featureChannel, PHONE_CHANNEL } from './features/channels.js';

const isString = (v) => typeof v === 'string' && v.length > 0;
const isOptionalString = (v) => v === undefined || isString(v);
const isNumber = (v) => Number.isInteger(v) && v >= 0;
const isOptionalNumber = (v) => v === undefined || isNumber(v);
const isScreenList = (v) => v === undefined
  || (Array.isArray(v) && v.length > 0 && v.length <= MAX_SCREENS && v.every(isNumber) && new Set(v).size === v.length);

// Required and optional fields per message type, with their checks.
const TYPES = {
  host: { room: isString, add: (v) => v === undefined || v === true, number: isOptionalNumber },
  join: { room: isString, token: isOptionalString },
  welcome: {
    phoneId: isString,
    token: isString,
    resumed: (v) => v === undefined || v === true,
    hostGone: (v) => v === undefined || v === true,
  },
  joined: { phoneId: isString },
  left: { phoneId: isString },
  'host-left': {},
  'host-back': {},
  'room-closed': {},
  screen: { channel: (v) => v === LIBRARY_CHANNEL, number: isNumber, screens: isScreenList },
  to: { phoneId: isString, channel: isString, screen: isOptionalNumber },
  all: { channel: isString, retain: isOptionalString, screen: isOptionalNumber },
  up: { channel: isString, from: isOptionalString, screen: isOptionalNumber },
  // Host -> relay: drop the retained message held under `channel` and key
  // `retain`. It carries no body and nothing Feature-specific.
  unretain: { channel: isString, retain: isString, body: (v) => v === undefined },
  error: { reason: isString, message: isOptionalString },
};

// A field is optional when its check accepts `undefined` (absent), so the same
// name can be optional in one type (`retain` in `all`) and required in another
// (`retain` in `unretain`).
const isOptional = (valid) => valid(undefined);

export const MESSAGE_TYPES = Object.freeze(Object.keys(TYPES));

const encoder = new TextEncoder();

/** Size of a string in UTF-8 bytes. */
export function byteLength(text) {
  return encoder.encode(text).length;
}

function check(msg) {
  if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) {
    return { ok: false, reason: 'not-object', message: 'A message must be a JSON object' };
  }
  if (!('t' in msg)) return { ok: false, reason: 'missing-type', message: 'Missing required field "t"' };
  const fields = TYPES[msg.t];
  if (!fields) return { ok: false, reason: 'unknown-type', message: `Unknown message type "${String(msg.t)}"` };
  for (const [name, valid] of Object.entries(fields)) {
    if (!isOptional(valid) && !(name in msg)) {
      return { ok: false, reason: 'missing-field', message: `Message "${msg.t}" lacks required field "${name}"` };
    }
    if (!valid(msg[name])) {
      return { ok: false, reason: 'invalid-field', message: `Message "${msg.t}" has an invalid "${name}" field` };
    }
  }
  return { ok: true, msg };
}

/** Serializes a message. Throws if the message is malformed or larger than MESSAGE_LIMIT. */
export function build(msg) {
  const result = check(msg);
  if (!result.ok) throw new Error(result.message);
  const text = JSON.stringify(msg);
  if (byteLength(text) > MESSAGE_LIMIT) {
    throw new Error(`Message exceeds the ${MESSAGE_LIMIT / 1024} KB limit (${MESSAGE_LIMIT} bytes)`);
  }
  return text;
}

/** Parses a message. Returns { ok: true, msg } or { ok: false, reason, message }. */
export function parse(text) {
  if (typeof text !== 'string') return { ok: false, reason: 'not-text', message: 'A message must be JSON text' };
  if (byteLength(text) > MESSAGE_LIMIT) {
    return { ok: false, reason: 'too-large', message: `Message exceeds the ${MESSAGE_LIMIT / 1024} KB limit (${MESSAGE_LIMIT} bytes)` };
  }
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'invalid-json', message: 'Message is not valid JSON' };
  }
  return check(msg);
}

/** The channel a message travels on, or null for protocol messages. */
export function channelOf(msg) {
  return msg && typeof msg.channel === 'string' ? msg.channel : null;
}

/** True when a message belongs to the app with the given channel. */
export function acceptForApp(msg, appChannel) {
  return channelOf(msg) === appChannel;
}
