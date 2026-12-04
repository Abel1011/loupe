// Ghost Duel: the messages on the app's own channel. Each parser returns null on anything malformed.
//
// phone -> screen: { type: 'shot', x, y, at }   (at: Clock_Time of the press)
//                  { type: 'name', name }
// screen -> all:   { type: 'state', phase, roundStart, now, aimMode, ghosts, rows, winners }
//                  { type: 'award', seq, ghostId, phoneId, points, x, y }

import { NAME_MAX } from './scoreboard.js';

const PHASES = new Set(['waiting', 'countdown', 'running', 'results']);
const AIMS = new Set(['aim', 'arrows']);
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const finite = (...values) => values.every(Number.isFinite);

export function parseShot(body) {
  if (!isObject(body) || body.type !== 'shot' || !finite(body.x, body.y, body.at)) return null;
  return { x: body.x, y: body.y, at: body.at };
}

export function parseName(body) {
  if (!isObject(body) || body.type !== 'name' || typeof body.name !== 'string') return null;
  return { name: body.name.trim().slice(0, NAME_MAX) };
}

const GHOST_KEYS = ['spawnAt', 'lifetimeMs', 'size', 'cx', 'cy', 'ax', 'ay', 'wx', 'wy', 'px', 'py'];
const validGhost = (g) => isObject(g) && Number.isInteger(g.id) && (g.kind === 'normal' || g.kind === 'golden') && GHOST_KEYS.every((k) => Number.isFinite(g[k]));

export function parseState(body) {
  if (!isObject(body) || body.type !== 'state' || !PHASES.has(body.phase) || !AIMS.has(body.aimMode)) return null;
  if (body.roundStart !== null && !Number.isFinite(body.roundStart)) return null;
  if (!Array.isArray(body.ghosts) || !body.ghosts.every(validGhost)) return null;
  if (!Array.isArray(body.rows) || !body.rows.every((r) => isObject(r) && typeof r.phoneId === 'string' && typeof r.name === 'string' && finite(r.score, r.hits, r.shots))) return null;
  if (!Array.isArray(body.winners) || !body.winners.every((w) => typeof w === 'string')) return null;
  return body;
}

export function parseAward(body) {
  if (!isObject(body) || body.type !== 'award' || typeof body.phoneId !== 'string') return null;
  if (!Number.isInteger(body.seq) || !Number.isInteger(body.ghostId) || !finite(body.points, body.x, body.y)) return null;
  return body;
}
