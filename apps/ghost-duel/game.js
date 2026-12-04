// Ghost Duel: the referee's state and its reducer. The screen feeds it the shared clock and the
// phones' messages; step(state, event) returns a new state and never reads a clock, the network
// or Math.random, so every game rule is tested by feeding it events.
//
// State: { seed, roundStart (null while waiting), ghosts: Ghost[], awarded: Set<ghostId>,
//   pending: PendingHits, board: Map<phoneId, { score, hits, shots }>, names: Map<phoneId, string>,
//   numbers: Map<phoneId, number>, nextGhostId, effects: ShotEffect[], aimMode: 'aim' | 'arrows',
//   awards: [{ seq, ghostId, phoneId, points, x, y }] (the latest ones), awardSeq }

import { GHOST_COUNT, NO_SPAWN_LAST_MS, RESULTS_MS } from './constants.js';
import { createSeed } from './rng.js';
import { ghostPosition, ghostPoints, isExpired } from './ghost.js';
import { initialGhosts, applyRespawns } from './spawner.js';
import { classifyShot } from './hits.js';
import { addPendingHit, closeExpiredWindows } from './resolution.js';
import { createBoard, ensurePhone, recordShot, applyAward, resetBoard, removePhone } from './scoring.js';
import { playerName, freeNumber, scoreboardRows, NAME_MAX } from './scoreboard.js';
import { roundPhase, roundEnd, roundWinners } from './round.js';
import { shotEffect, isEffectDone } from './effects.js';

export const AIM_MODES = Object.freeze(['aim', 'arrows']);
/** How many recent awards the state keeps for the phones. */
const AWARDS_KEPT = 16;

/** A game with no round yet (it starts when the first phone joins). */
export function createGame(seed) {
  return {
    seed: createSeed(seed), roundStart: null, ghosts: [], awarded: new Set(), pending: new Map(),
    board: createBoard(), names: new Map(), numbers: new Map(), nextGhostId: 0, effects: [], aimMode: 'aim',
    awards: [], awardSeq: 0,
  };
}

/** A new round at `now`: every row at 0/0/0, four fresh ghosts, no effects. */
function startRound(s, now) {
  const made = initialGhosts(s.seed, now, s.nextGhostId);
  return {
    ...s, roundStart: now, board: resetBoard(s.board), awarded: new Set(), pending: new Map(), effects: [],
    ghosts: made.ghosts, seed: made.seed, nextGhostId: made.nextId,
  };
}

/** Closes every window due at `now`: awards, hit bursts for the winners and miss rings for the losers. */
function resolveHits(s, now) {
  const { pending, awards, losers } = closeExpiredWindows(s.pending, now);
  if (!awards.length && !losers.length) return { ...s, pending };
  let { board, awardSeq } = s;
  const awarded = new Set(s.awarded);
  const effects = [...s.effects];
  const log = [...s.awards];
  for (const award of awards) {
    const ghost = s.ghosts.find((g) => g.id === award.ghostId);
    if (!ghost || awarded.has(ghost.id)) continue;
    awarded.add(ghost.id);
    const points = ghostPoints(ghost);
    board = applyAward(board, award.phoneId, points);
    const p = ghostPosition(ghost, award.at);
    const name = playerName(s.names, award.phoneId, s.numbers.get(award.phoneId) ?? 0);
    effects.push(shotEffect('hit', now, p.x, p.y, award.phoneId, { points, name, golden: ghost.kind === 'golden' }));
    log.push({ seq: ++awardSeq, ghostId: ghost.id, phoneId: award.phoneId, points, x: p.x, y: p.y });
  }
  for (const loser of losers) effects.push(shotEffect('miss', now, loser.x, loser.y, loser.phoneId));
  return { ...s, pending, board, awarded, effects, awards: log.slice(-AWARDS_KEPT), awardSeq };
}

function tick(s, now) {
  const phase = roundPhase(s.roundStart, now);
  if (phase === 'waiting' || phase === 'countdown') return s;
  let next = resolveHits(s, now);
  if (phase === 'results') {
    if (next.ghosts.length && !next.pending.size) next = { ...next, ghosts: [] };
    if (now >= roundEnd(next.roundStart) + RESULTS_MS && next.board.size > 0) return startRound(next, now);
    return { ...next, effects: next.effects.filter((e) => !isEffectDone(e, now)) };
  }
  // running: ghosts that expired or were won leave, and new ones replace them
  // a ghost with a shot still waiting for its resolution window stays until the window closes
  const gone = next.ghosts.filter((g) => next.awarded.has(g.id) || (isExpired(g, now) && !next.pending.has(g.id)));
  if (gone.length) next = { ...next, ghosts: next.ghosts.filter((g) => !gone.includes(g)) };
  if (roundEnd(next.roundStart) - now > NO_SPAWN_LAST_MS && next.ghosts.length < GHOST_COUNT) {
    const events = Array.from({ length: GHOST_COUNT - next.ghosts.length }, () => ({ at: now }));
    const made = applyRespawns({ seed: next.seed, nextId: next.nextGhostId, ghosts: next.ghosts }, events);
    next = { ...next, seed: made.seed, nextGhostId: made.nextId, ghosts: made.ghosts };
  }
  return { ...next, effects: next.effects.filter((e) => !isEffectDone(e, now)) };
}

function shot(s, { shot: sh, now }) {
  if (!sh || roundPhase(s.roundStart, now) !== 'running' || !s.board.has(sh.phoneId)) return s;
  if (![sh.x, sh.y, sh.at].every(Number.isFinite)) return s;
  const board = recordShot(s.board, sh.phoneId);
  const hit = classifyShot(sh, s.ghosts, s.awarded);
  if (hit) {
    const pending = addPendingHit(s.pending, hit.ghostId, { phoneId: sh.phoneId, at: sh.at, x: sh.x, y: sh.y }, s.awarded, now);
    if (pending !== s.pending) return { ...s, board, pending };
  }
  return { ...s, board, effects: [...s.effects, shotEffect('miss', now, sh.x, sh.y, sh.phoneId)] };
}

function join(s, { phoneId, now }) {
  if (s.board.has(phoneId)) return s;
  const numbers = new Map(s.numbers).set(phoneId, freeNumber(s.numbers));
  const next = { ...s, numbers, board: ensurePhone(s.board, phoneId) };
  const phase = roundPhase(s.roundStart, now);
  if (phase === 'waiting') return startRound(next, now);
  if (phase === 'results' && now >= roundEnd(s.roundStart) + RESULTS_MS) return startRound(next, now);
  return next;
}

function leave(s, { phoneId }) {
  if (!s.board.has(phoneId) && !s.numbers.has(phoneId)) return s;
  const numbers = new Map(s.numbers);
  numbers.delete(phoneId);
  const names = new Map(s.names);
  names.delete(phoneId);
  return { ...s, board: removePhone(s.board, phoneId), numbers, names };
}

/**
 * step(state, event) -> state. Events: { type: 'tick', now }, { type: 'shot', shot: { phoneId, x, y, at }, now },
 * { type: 'join', phoneId, now }, { type: 'leave', phoneId }, { type: 'name', phoneId, name },
 * { type: 'restart', now }, { type: 'aimMode', mode }. A malformed event changes nothing.
 */
export function step(state, event) {
  if (!state || !event || typeof event !== 'object') return state;
  const now = event.now;
  switch (event.type) {
    case 'tick':
      return Number.isFinite(now) ? tick(state, now) : state;
    case 'shot':
      return Number.isFinite(now) ? shot(state, event) : state;
    case 'join':
      return typeof event.phoneId === 'string' && Number.isFinite(now) ? join(state, event) : state;
    case 'leave':
      return typeof event.phoneId === 'string' ? leave(state, event) : state;
    case 'name': {
      if (typeof event.phoneId !== 'string' || typeof event.name !== 'string' || !state.board.has(event.phoneId)) return state;
      return { ...state, names: new Map(state.names).set(event.phoneId, event.name.trim().slice(0, NAME_MAX)) };
    }
    case 'restart':
      return Number.isFinite(now) ? startRound(state, now) : state;
    case 'aimMode':
      return AIM_MODES.includes(event.mode) && event.mode !== state.aimMode ? { ...state, aimMode: event.mode } : state;
    default:
      return state;
  }
}

/** The phase, the winners (live) and the rows, for drawing and for the phones. */
export function view(state, now, colorOf) {
  const rows = scoreboardRows(state.board, state.names, state.numbers, colorOf);
  return { phase: roundPhase(state.roundStart, now), rows, winners: roundWinners(state.board) };
}

/** The `state` message every phone gets (Requirement 10.5): no positions, only the ghosts' data. */
export function snapshot(state, now, colorOf) {
  const { phase, rows, winners } = view(state, now, colorOf);
  return {
    type: 'state', phase, roundStart: state.roundStart, now, aimMode: state.aimMode,
    ghosts: state.ghosts.filter((g) => !state.awarded.has(g.id)),
    rows: rows.map(({ phoneId, name, score, hits, shots }) => ({ phoneId, name, score, hits, shots })),
    winners,
  };
}
