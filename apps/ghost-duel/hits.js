// Ghost Duel: the hit test. A Shot: { phoneId, x, y, at } (at = Clock_Time of the press).

import { ghostPosition, hitRadius, isAlive } from './ghost.js';

/**
 * classifyShot(shot, ghosts, awarded) -> { ghostId } | null. A ghost qualifies when it is Alive
 * at shot.at and the shot's point lies within its hit radius of its position at shot.at; the
 * nearest qualifying ghost wins, the lower id on equal distance. Null (a miss) when none
 * qualifies or when x, y or at is not a finite number.
 */
export function classifyShot(shot, ghosts, awarded) {
  if (!shot || ![shot.x, shot.y, shot.at].every(Number.isFinite)) return null;
  let best = null;
  for (const ghost of ghosts) {
    if (!isAlive(ghost, shot.at, awarded)) continue;
    const p = ghostPosition(ghost, shot.at);
    const d = Math.hypot(p.x - shot.x, p.y - shot.y);
    if (d > hitRadius(ghost)) continue;
    if (!best || d < best.d || (d === best.d && ghost.id < best.ghostId)) best = { ghostId: ghost.id, d };
  }
  return best ? { ghostId: best.ghostId } : null;
}
