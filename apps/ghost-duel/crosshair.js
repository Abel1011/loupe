// Ghost Duel: is a phone's crosshair over a ghost? The phone draws it red when it is.

import { ghostPosition, hitRadius, isAlive } from './ghost.js';

/** 'over' when `point` lies within the hit radius of at least one Alive ghost at `now`, else 'off'. */
export function crosshairState(point, ghosts, awarded, now) {
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return 'off';
  for (const ghost of ghosts) {
    if (!isAlive(ghost, now, awarded)) continue;
    const p = ghostPosition(ghost, now);
    if (Math.hypot(p.x - point.x, p.y - point.y) <= hitRadius(ghost)) return 'over';
  }
  return 'off';
}
