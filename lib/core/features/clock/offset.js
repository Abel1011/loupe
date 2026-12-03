// Clock offset estimate (NTP style), pure: runs in Node, no browser globals.
//
// A pair is one timed request and its reply:
//   t0  the phone's clock when it sent the request
//   t1  the screen's clock when the request arrived
//   t2  the screen's clock when it sent the reply
//   t3  the phone's clock when the reply arrived
// The offset is the number to add to the phone's clock to get the screen's
// clock (the Room_Clock).

/** How many of the latest pairs are looked at. */
export const PAIR_WINDOW = 8;

const isPair = (p) => p && [p.t0, p.t1, p.t2, p.t3].every(Number.isFinite);

/** Round trip of a pair, without the time the screen held the request: (t3 − t0) − (t2 − t1). */
export function roundTrip(pair) {
  return pair.t3 - pair.t0 - (pair.t2 - pair.t1);
}

/** Offset of one pair: ((t1 − t0) + (t2 − t3)) / 2. */
export function pairOffset(pair) {
  return (pair.t1 - pair.t0 + (pair.t2 - pair.t3)) / 2;
}

/**
 * The pair that gives the estimate: the shortest round trip among the last
 * PAIR_WINDOW valid pairs (the earliest of equals), or null when there is none.
 * Pairs that are not numbers, or whose round trip is negative, are ignored.
 */
export function bestPair(pairs) {
  if (!Array.isArray(pairs)) return null;
  let best = null;
  let bestRtt = Infinity;
  for (const pair of pairs.slice(-PAIR_WINDOW)) {
    if (!isPair(pair)) continue;
    const rtt = roundTrip(pair);
    if (rtt < 0 || rtt >= bestRtt) continue;
    best = pair;
    bestRtt = rtt;
  }
  return best;
}

/**
 * estimateOffset(pairs) -> number | null
 * The offset of the shortest round trip among the last 8 pairs, or null when
 * there is no valid pair. With equal delays each way the result is exact; with
 * unequal delays it is within half the shortest round trip of the true offset.
 */
export function estimateOffset(pairs) {
  const pair = bestPair(pairs);
  return pair ? pairOffset(pair) : null;
}
