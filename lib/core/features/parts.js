// Versioned parts for large retained payloads (the Sharp_Copy of `sharp` and
// the Scene_Fingerprint of `picture-tracking`), plus the scene change check.
// Pure: runs in Node with no browser globals.
//
// A payload (base64 text) is split into parts retained under fixed keys
// `prefix + i`. Each part body is self-describing: { v, i, n, ...meta, data },
// where `v` is the payload's version and `n` its part count. A receiver joins
// a version only when it holds all `n` parts of that same `v`, so no joined
// payload mixes two versions. After sending every part of a new version, the
// sender removes the surplus keys of the earlier one (`staleKeys`).

import { build, byteLength, MESSAGE_LIMIT } from '../protocol.js';
import { FEATURE_REGISTRY } from './registry.js';
import { featureChannel } from './channels.js';

// Fields of a part body owned by this module; `meta` may not use them.
const PART_FIELDS = ['v', 'i', 'n', 'data'];

// When the caller gives no channel, the size check uses the longest Feature
// channel, so a part that passes fits on every Feature_Channel.
const LONGEST_FEATURE_CHANNEL = Object.keys(FEATURE_REGISTRY)
  .map(featureChannel)
  .reduce((a, b) => (b.length > a.length ? b : a));

// Pending versions a collector keeps at once; older incomplete ones are dropped.
const MAX_PENDING_VERSIONS = 4;
// Completed versions a collector remembers, so late duplicates never re-yield.
const MAX_DONE_VERSIONS = 16;

const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;
const isCount = (v) => Number.isInteger(v) && v >= 0;

/**
 * Splits `text` into retained parts.
 * Returns [{ key, body }] with key `prefix + i` and body { v, i, n, ...meta, data },
 * as many parts as needed (at least one; an empty text gives one empty part).
 * Each part's message `{ t: 'all', channel, retain: key, body }` is built and
 * checked against MESSAGE_LIMIT; throws before returning if one would not fit.
 */
export function splitParts(text, { version, prefix, maxChars, meta = {}, channel = LONGEST_FEATURE_CHANNEL } = {}) {
  if (typeof text !== 'string') throw new TypeError('splitParts: text must be a string');
  if (!isNonEmptyString(version)) throw new TypeError('splitParts: version must be a non-empty string');
  if (!isNonEmptyString(prefix)) throw new TypeError('splitParts: prefix must be a non-empty string');
  if (!Number.isInteger(maxChars) || maxChars < 1) {
    throw new TypeError('splitParts: maxChars must be a positive integer');
  }
  if (meta === null || typeof meta !== 'object' || Array.isArray(meta)) {
    throw new TypeError('splitParts: meta must be an object');
  }
  const reserved = PART_FIELDS.filter((f) => Object.hasOwn(meta, f));
  if (reserved.length > 0) {
    throw new TypeError(`splitParts: meta may not set the part fields ${reserved.join(', ')}`);
  }
  if (!isNonEmptyString(channel)) throw new TypeError('splitParts: channel must be a non-empty string');

  const n = Math.max(1, Math.ceil(text.length / maxChars));
  const parts = [];
  for (let i = 0; i < n; i++) {
    const key = prefix + i;
    const body = { v: version, i, n, ...meta, data: text.slice(i * maxChars, (i + 1) * maxChars) };
    let size;
    try {
      size = byteLength(build({ t: 'all', channel, retain: key, body }));
    } catch (err) {
      throw new Error(`splitParts: part ${i} of ${n} under "${key}" does not fit the message limit: ${err.message}`);
    }
    if (size > MESSAGE_LIMIT) {
      throw new Error(`splitParts: part ${i} of ${n} under "${key}" is ${size} bytes, over the ${MESSAGE_LIMIT}-byte limit`);
    }
    parts.push({ key, body });
  }
  return parts;
}

// A valid part body, or null. Accepts a body or a { key, body } entry.
function partBody(part) {
  const body = part && typeof part === 'object' && 'body' in part && !('data' in part) ? part.body : part;
  if (body === null || typeof body !== 'object') return null;
  const { v, i, n, data } = body;
  if (!isNonEmptyString(v) || !Number.isInteger(n) || n < 1) return null;
  if (!Number.isInteger(i) || i < 0 || i >= n || typeof data !== 'string') return null;
  return body;
}

function metaOf(body) {
  const meta = {};
  for (const [k, val] of Object.entries(body)) if (!PART_FIELDS.includes(k)) meta[k] = val;
  return meta;
}

/**
 * Joins the parts of one version, given in any order (bodies or { key, body }
 * entries). Returns the joined text, or null unless every part is valid, all
 * share one `v` and one `n`, and all `n` indices are present. Duplicates of an
 * index are allowed only when they carry the same data.
 */
export function joinParts(parts) {
  if (!Array.isArray(parts) || parts.length === 0) return null;
  const first = partBody(parts[0]);
  if (!first) return null;
  const { v, n } = first;
  const data = new Array(n);
  let count = 0;
  for (const part of parts) {
    const body = partBody(part);
    if (!body || body.v !== v || body.n !== n) return null;
    if (data[body.i] === undefined) {
      data[body.i] = body.data;
      count++;
    } else if (data[body.i] !== body.data) {
      return null;
    }
  }
  return count === n ? data.join('') : null;
}

/**
 * Collects parts as they arrive, in any order, with drops and duplicates.
 * `add(part)` returns { v, data, meta } when that part completes all `n` parts
 * of its version, and null otherwise. Versions are never mixed. Completing a
 * version drops the buffers of every other version, and parts of a version
 * that has already completed are ignored, so a payload is yielded once.
 * `latest()` returns the last completed { v, data, meta } or null.
 */
export function createPartCollector() {
  let pending = new Map(); // v -> { n, data: string[], count, meta }
  const done = []; // completed versions, oldest first
  let latest = null;

  function add(part) {
    const body = partBody(part);
    if (!body || done.includes(body.v)) return null;
    let entry = pending.get(body.v);
    if (entry && entry.n !== body.n) {
      pending.delete(body.v);
      entry = undefined;
    }
    if (!entry) {
      entry = { n: body.n, data: new Array(body.n), count: 0, meta: metaOf(body) };
      pending.set(body.v, entry);
      while (pending.size > MAX_PENDING_VERSIONS) pending.delete(pending.keys().next().value);
    }
    if (entry.data[body.i] !== undefined) return null;
    entry.data[body.i] = body.data;
    entry.count++;
    if (entry.count < entry.n) return null;

    pending = new Map();
    done.push(body.v);
    if (done.length > MAX_DONE_VERSIONS) done.shift();
    latest = { v: body.v, data: entry.data.join(''), meta: entry.meta };
    return latest;
  }

  function reset() {
    pending = new Map();
    done.length = 0;
    latest = null;
  }

  return { add, latest: () => latest, reset };
}

/**
 * The retained keys left over from an earlier payload: `prefix + i` for
 * newCount <= i < prevMax, in increasing order (empty when prevMax <= newCount).
 */
export function staleKeys(prevMax, newCount, prefix) {
  if (!isCount(prevMax)) throw new TypeError('staleKeys: prevMax must be a non-negative integer');
  if (!isCount(newCount)) throw new TypeError('staleKeys: newCount must be a non-negative integer');
  if (!isNonEmptyString(prefix)) throw new TypeError('staleKeys: prefix must be a non-empty string');
  const keys = [];
  for (let i = newCount; i < prevMax; i++) keys.push(prefix + i);
  return keys;
}

// 64-bit FNV-1a, kept as two unsigned 32-bit halves.
const FNV_OFFSET_HI = 0xcbf29ce4;
const FNV_OFFSET_LO = 0x84222325;
const FNV_PRIME_LO = 0x1b3; // prime = 2^40 + 0x1b3
const TWO_32 = 2 ** 32;

/**
 * 64-bit FNV-1a hash of a gray picture (`w`×`h` values 0–255, row-major),
 * quantised to 32 levels so noise a JPEG would not show does not count as a
 * change. The size is hashed too. Returns 16 lowercase hex digits.
 */
export function sceneHash(gray, w, h) {
  if (!Number.isInteger(w) || w < 1 || !Number.isInteger(h) || h < 1) {
    throw new TypeError('sceneHash: w and h must be positive integers');
  }
  if (!gray || typeof gray.length !== 'number' || gray.length < w * h) {
    throw new TypeError(`sceneHash: gray must hold at least ${w * h} values`);
  }
  let hi = FNV_OFFSET_HI;
  let lo = FNV_OFFSET_LO;
  const step = (byte) => {
    lo = (lo ^ byte) >>> 0;
    // (hi·2^32 + lo) × (2^40 + 0x1b3) mod 2^64
    const low = lo * FNV_PRIME_LO; // < 2^41, exact
    const carry = Math.floor(low / TWO_32);
    hi = (Math.imul(hi, FNV_PRIME_LO) + (lo << 8) + carry) >>> 0;
    lo = low >>> 0;
  };
  for (const s of [w, h]) {
    step(s & 0xff); step((s >>> 8) & 0xff); step((s >>> 16) & 0xff); step(s >>> 24);
  }
  const count = w * h;
  for (let k = 0; k < count; k++) step((gray[k] & 0xff) >>> 3);
  return hi.toString(16).padStart(8, '0') + lo.toString(16).padStart(8, '0');
}

/** True when two scene hashes differ, so the scene changed. */
export function sceneChanged(a, b) {
  return a !== b;
}
