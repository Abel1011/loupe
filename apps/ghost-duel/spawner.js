// Ghost Duel: keeps four ghosts in play. Pure: the seed goes in and comes back out.

import { GHOST_COUNT, COUNTDOWN_MS, RESPAWN_MAX_MS } from './constants.js';
import { nextRange } from './rng.js';
import { createGhost } from './ghost.js';

/** nextRespawnAt(seed, eventAt) -> [seed, spawnAt], spawnAt from eventAt to eventAt + RESPAWN_MAX_MS. */
export function nextRespawnAt(seed, eventAt) {
  const [s, offset] = nextRange(seed, 0, RESPAWN_MAX_MS);
  return [s, eventAt + Math.round(offset)];
}

/**
 * initialGhosts(seed, roundStart, firstId = 0) -> { ghosts, seed, nextId }: GHOST_COUNT ghosts,
 * each spawning from 0 to RESPAWN_MAX_MS after the countdown ends.
 */
export function initialGhosts(seed, roundStart, firstId = 0) {
  let s = seed;
  let id = firstId;
  const ghosts = [];
  for (let i = 0; i < GHOST_COUNT; i++) {
    let spawnAt;
    [s, spawnAt] = nextRespawnAt(s, roundStart + COUNTDOWN_MS);
    const made = createGhost(id++, spawnAt, s);
    s = made.seed;
    ghosts.push(made.ghost);
  }
  return { ghosts, seed: s, nextId: id };
}

/**
 * applyRespawns({ seed, nextId, ghosts }, events) -> { seed, nextId, ghosts }. For each event
 * ({ at }: an expiry or an award) one replacement ghost is scheduled with nextRespawnAt, so
 * the ghosts alive plus scheduled stay at GHOST_COUNT.
 */
export function applyRespawns(state, events) {
  let { seed, nextId } = state;
  const ghosts = [...state.ghosts];
  for (const event of events) {
    if (ghosts.length >= GHOST_COUNT) break;
    let spawnAt;
    [seed, spawnAt] = nextRespawnAt(seed, event.at);
    const made = createGhost(nextId++, spawnAt, seed);
    seed = made.seed;
    ghosts.push(made.ghost);
  }
  return { seed, nextId, ghosts };
}
