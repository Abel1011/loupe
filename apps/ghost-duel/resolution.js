// Ghost Duel: first hit wins. Hits on a ghost wait RESOLUTION_WINDOW_MS from the earliest one,
// then the earliest Clock_Time wins (the lower phone id on a tie), whatever the arrival order.
//
// PendingHits: Map<ghostId, { windowEnd, hits: [{ phoneId, at, x, y, color }] }>.

import { RESOLUTION_WINDOW_MS } from './constants.js';

const byTimeThenPhone = (a, b) => a.at - b.at || (a.phoneId < b.phoneId ? -1 : a.phoneId > b.phoneId ? 1 : 0);

/**
 * addPendingHit(pending, ghostId, hit, awarded, now) -> pending (a new Map). No change when the
 * ghost is already awarded or its window has closed. The first hit opens the window; an
 * earlier hit that arrives later moves the window's end earlier.
 */
export function addPendingHit(pending, ghostId, hit, awarded, now) {
  if (awarded?.has?.(ghostId)) return pending;
  const entry = pending.get(ghostId);
  if (entry && now >= entry.windowEnd) return pending;
  const next = new Map(pending);
  const hits = [...(entry?.hits ?? []), hit];
  const earliest = Math.min(...hits.map((h) => h.at));
  next.set(ghostId, { windowEnd: earliest + RESOLUTION_WINDOW_MS, hits });
  return next;
}

/**
 * closeExpiredWindows(pending, now) -> { pending, awards, losers }. awards: [{ ghostId, phoneId,
 * at, x, y, color }] for each window with windowEnd <= now; losers: the other hits of those
 * windows, so the screen can draw a miss for each.
 */
export function closeExpiredWindows(pending, now) {
  const next = new Map(pending);
  const awards = [];
  const losers = [];
  for (const [ghostId, entry] of pending) {
    if (now < entry.windowEnd) continue;
    next.delete(ghostId);
    const sorted = [...entry.hits].sort(byTimeThenPhone);
    awards.push({ ghostId, ...sorted[0] });
    for (const hit of sorted.slice(1)) losers.push({ ghostId, ...hit });
  }
  return { pending: next, awards, losers };
}
