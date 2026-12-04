// Ghost Duel: the round phase, the winners and the timer. Pure functions of the round start
// and the Clock_Time.

import { COUNTDOWN_MS, ROUND_SECONDS, URGENT_MS } from './constants.js';

const ROUND_MS = ROUND_SECONDS * 1000;

/** When the running part of a round ends. */
export const roundEnd = (roundStart) => roundStart + COUNTDOWN_MS + ROUND_MS;

/**
 * roundPhase(roundStart, now) -> 'waiting' | 'countdown' | 'running' | 'results'. 'waiting'
 * while no round has started (roundStart null); then 'countdown' for COUNTDOWN_MS, 'running'
 * for ROUND_SECONDS, and 'results' until the next round starts.
 */
export function roundPhase(roundStart, now) {
  if (roundStart === null || roundStart === undefined || !Number.isFinite(roundStart)) return 'waiting';
  const t = now - roundStart;
  if (t < COUNTDOWN_MS) return 'countdown';
  if (t < COUNTDOWN_MS + ROUND_MS) return 'running';
  return 'results';
}

/** Milliseconds left in the countdown or the running round, 0 otherwise. */
export function timeLeftMs(roundStart, now) {
  const phase = roundPhase(roundStart, now);
  if (phase === 'countdown') return roundStart + COUNTDOWN_MS - now;
  if (phase === 'running') return roundEnd(roundStart) - now;
  return 0;
}

/** Whole seconds left in the running round, rounded up, from 0 to ROUND_SECONDS. */
export function timeLeftSeconds(roundStart, now) {
  if (roundPhase(roundStart, now) !== 'running') return 0;
  return Math.min(ROUND_SECONDS, Math.max(0, Math.ceil(timeLeftMs(roundStart, now) / 1000)));
}

/** Whole seconds left in the countdown, rounded up (3, 2, 1), 0 otherwise. */
export function countdownSeconds(roundStart, now) {
  if (roundPhase(roundStart, now) !== 'countdown') return 0;
  return Math.ceil(timeLeftMs(roundStart, now) / 1000);
}

/** The Urgent_Timer: the phase is 'running' and 0 < time left <= URGENT_MS. */
export function isUrgent(roundStart, now) {
  if (roundPhase(roundStart, now) !== 'running') return false;
  const left = timeLeftMs(roundStart, now);
  return left > 0 && left <= URGENT_MS;
}

/** Phone ids with the highest score: every tied id (all phones when all are at 0); [] with no phones. */
export function roundWinners(board) {
  let top = -Infinity;
  for (const { score } of board.values()) top = Math.max(top, score);
  return [...board].filter(([, e]) => e.score === top).map(([id]) => id);
}

/** "0:SS" for whole seconds. */
export const clockText = (seconds) => `0:${String(Math.max(0, seconds)).padStart(2, '0')}`;
