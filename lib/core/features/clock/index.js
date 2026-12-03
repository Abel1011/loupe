// Logic of the `clock` Feature that runs in Node: the offset estimate
// (offset.js) and the checks of the two messages on "loupe:clock". Pure.
//
// Request (phone -> screen): { k: 'req', n, t0 }
// Reply   (screen -> phone): { k: 'rep', n, t0, t1, t2 }
// n is a counter of the phone, t0 its clock when it sent the request.

export * from './offset.js';

/** Largest clock value accepted in a message (ms). */
const LIMIT = 1e15;
const valid = (v) => Number.isFinite(v) && Math.abs(v) <= LIMIT;

const isObject = (body) => body && typeof body === 'object' && !Array.isArray(body);

/** Checks a request; returns { n, t0 } or null. */
export function parseRequest(body) {
  if (!isObject(body) || body.k !== 'req') return null;
  if (!Number.isSafeInteger(body.n) || body.n < 0 || !valid(body.t0)) return null;
  return { n: body.n, t0: body.t0 };
}

/** Checks a reply; returns { n, t0, t1, t2 } or null. */
export function parseReply(body) {
  if (!isObject(body) || body.k !== 'rep') return null;
  if (!Number.isSafeInteger(body.n) || body.n < 0) return null;
  if (![body.t0, body.t1, body.t2].every(valid) || body.t2 < body.t1) return null;
  return { n: body.n, t0: body.t0, t1: body.t1, t2: body.t2 };
}
