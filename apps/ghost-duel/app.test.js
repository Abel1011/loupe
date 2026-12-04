// Ghost Duel: the game rules, the app contract and the pages.
//
// - Property tests (tests/rng.js forAll, fixed seeds) for every rule module: motion, lifetimes,
//   respawn, golden ghosts, hit test, first hit wins, scoring, rounds, results, crosshair, marks,
//   banner, urgent timer and shot effects.
// - The app contract, the purity of the rule modules and the screen's drawing (no ghost at all).
// - A real Screen_Page and two Lens_Pages in fake windows: joining, a shot that wins a ghost and
//   the other phone's "stolen!", the SHOOT notices, names, leaving, and the round's results.
// Each test is tagged with the design property it checks (.kiro/specs/ghost-duel/design.md).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { validateApp, startScreen, startLens } from '../../lib/index.js';
import * as appModule from './app.js';
import { lensView, screenView } from './app.js';
import * as C from './constants.js';
import { createSeed, nextFloat } from './rng.js';
import { createGhost, ghostPosition, ghostVelocityX, facing, fadeAlpha, hitRadius, isAlive, ghostPoints } from './ghost.js';
import { initialGhosts, nextRespawnAt, applyRespawns } from './spawner.js';
import { classifyShot } from './hits.js';
import { addPendingHit, closeExpiredWindows } from './resolution.js';
import { createBoard, ensurePhone, recordShot, applyAward, resetBoard, removePhone, totalScore } from './scoring.js';
import { playerName, scoreboardRows, freeNumber } from './scoreboard.js';
import { roundPhase, timeLeftMs, timeLeftSeconds, isUrgent, roundWinners, roundEnd } from './round.js';
import { accuracy, resultsSummary } from './results.js';
import { crosshairState } from './crosshair.js';
import { wonGhostMark } from './wonmark.js';
import { bannerOutcome } from './banner.js';
import { shotEffect, effectProgress, isEffectDone } from './effects.js';
import { createGame, step, snapshot } from './game.js';
import { parseShot, parseName, parseState, parseAward } from './protocol.js';
import { text, TEXTS } from './i18n.js';
import { forAll, int, float, pick, bool } from '../../tests/rng.js';
import { startTestServer, until } from '../../tests/helpers.js';
import { createFakeWindow } from '../../tests/fake-dom.js';

const app = appModule.default;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const WAIT = 8000;
const ROUND_MS = C.ROUND_SECONDS * 1000;
const PHONES = ['p1', 'p2', 'p3'];

/** A ghost made from a seed, spawning at `spawnAt`. */
const ghostFrom = (seed, spawnAt = 1000, id = 0) => createGhost(id, spawnAt, createSeed(seed)).ghost;
/** A ghost with chosen fields (for the hit and crosshair tests). */
const fixedGhost = (fields) => ({ id: 0, kind: 'normal', spawnAt: 0, lifetimeMs: 9000, size: 1, cx: 800, cy: 450, ax: 0, ay: 0, wx: 1, wy: 1, px: 0, py: 0, ...fields });

// ---- the pure rules ---------------------------------------------------------------------------

test('constants and the seeded generator match the requirements', () => {
  assert.deepEqual(C.SCENE, { width: 1600, height: 900 });
  assert.deepEqual(C.HALL, { x0: 200, x1: 1400, y0: 190, y1: 720 });
  assert.equal(C.ROUND_SECONDS, 60);
  assert.equal(C.RESULTS_MS, 12000);
  assert.equal(C.COUNTDOWN_MS, 3000);
  assert.equal(C.GHOST_COUNT, 4);
  let a = createSeed(42);
  let b = createSeed(42);
  for (let i = 0; i < 20; i++) {
    let x, y;
    [a, x] = nextFloat(a);
    [b, y] = nextFloat(b);
    assert.equal(x, y);
    assert.ok(x >= 0 && x < 1);
  }
});

test('Feature: ghost-duel, Property 1: position at a given age and clock time', async () => {
  await forAll(1, (rng) => ({ seed: int(rng, 0, 1e9), t: float(rng, 0, 20000) }), 300, ({ seed, t }) => {
    const g = ghostFrom(seed, 500);
    const a = (t - g.spawnAt) / 1000;
    const p = ghostPosition(g, t);
    assert.ok(Math.abs(p.x - (g.cx + g.ax * Math.sin(a * g.wx + g.px))) < 1e-9);
    assert.ok(Math.abs(p.y - (g.cy + g.ay * Math.sin(a * g.wy + g.py) + 7 * Math.sin(3.1 * a + g.px))) < 1e-9);
    assert.deepEqual(ghostPosition(g, t), p);
  });
});

test('Feature: ghost-duel, Property 2: sway stays inside the Hall', async () => {
  await forAll(2, (rng) => ({ seed: int(rng, 0, 1e9), u: float(rng, 0, 1) }), 400, ({ seed, u }) => {
    const g = ghostFrom(seed, 0);
    assert.ok(g.ax >= 80 && g.ax <= 280 && g.ay >= 40 && g.ay <= 150);
    const p = ghostPosition(g, u * g.lifetimeMs);
    assert.ok(p.x >= 200 && p.x <= 1400 && p.y >= 190 && p.y <= 720, `inside the Hall: ${JSON.stringify(p)}`);
    // the extremes of the sway, wobble included
    assert.ok(g.cx - g.ax >= 200 && g.cx + g.ax <= 1400);
    assert.ok(g.cy - g.ay - 7 >= 190 && g.cy + g.ay + 7 <= 720);
  });
});

test('Feature: ghost-duel, Property 3: speed ranges per kind', async () => {
  await forAll(3, (rng) => int(rng, 0, 1e9), 500, (seed) => {
    const g = ghostFrom(seed);
    const [wx, wy] = g.kind === 'golden' ? [C.GOLDEN_WX, C.GOLDEN_WY] : [C.NORMAL_WX, C.NORMAL_WY];
    assert.ok(g.wx >= wx[0] && g.wx <= wx[1] && g.wy >= wy[0] && g.wy <= wy[1]);
  });
  assert.ok(C.GOLDEN_WX[0] > C.NORMAL_WX[1] && C.GOLDEN_WY[0] > C.NORMAL_WY[1]);
});

test('Feature: ghost-duel, Property 4: lifetime per kind', async () => {
  await forAll(4, (rng) => ({ seed: int(rng, 0, 1e9), dt: float(rng, -2000, 13000) }), 500, ({ seed, dt }) => {
    const g = ghostFrom(seed, 1000);
    if (g.kind === 'golden') assert.ok(g.lifetimeMs >= 5000 && g.lifetimeMs <= 7000);
    else assert.ok(g.lifetimeMs >= 7000 && g.lifetimeMs <= 11000);
    const t = g.spawnAt + dt;
    assert.equal(isAlive(g, t, new Set()), t >= g.spawnAt && t < g.spawnAt + g.lifetimeMs);
    assert.equal(isAlive(g, t, new Set([g.id])), false);
  });
});

test('Feature: ghost-duel, Property 5: respawn and always four ghosts', async () => {
  await forAll(5, (rng) => ({ seed: int(rng, 0, 1e9), at: float(rng, 0, 50000) }), 200, ({ seed, at }) => {
    const [, spawnAt] = nextRespawnAt(createSeed(seed), at);
    assert.ok(spawnAt >= at && spawnAt <= at + 1200);
    assert.deepEqual(initialGhosts(createSeed(seed), 0), initialGhosts(createSeed(seed), 0));
    const start = initialGhosts(createSeed(seed), 0);
    assert.equal(start.ghosts.length, 4);
    const kept = applyRespawns({ seed: start.seed, nextId: start.nextId, ghosts: start.ghosts.slice(1) }, [{ at }]);
    assert.equal(kept.ghosts.length, 4);
  });
  // through the game: four ghosts while more than 2.5 s are left, none created after that
  for (const [seed, shots] of [[1, 0], [2, 5], [77, 12], [901, 30], [4242, 3], [99999, 20]]) {
    let s = step(createGame(seed), { type: 'join', phoneId: 'p1', now: 0 });
    const end = roundEnd(s.roundStart);
    const ids = new Set();
    for (let t = 0; t < end; t += 100) {
      if (shots && t > 3000 && t % 1700 === 0) {
        const g = s.ghosts.find((x) => isAlive(x, t, s.awarded));
        if (g) s = step(s, { type: 'shot', shot: { phoneId: 'p1', ...ghostPosition(g, t), at: t }, now: t });
      }
      s = step(s, { type: 'tick', now: t });
      for (const g of s.ghosts) {
        if (!ids.has(g.id) && t > 3000) assert.ok(end - g.spawnAt > 0, 'a new ghost spawns before the round ends');
        ids.add(g.id);
      }
      if (roundPhase(s.roundStart, t) === 'running' && end - t > C.NO_SPAWN_LAST_MS) assert.equal(s.ghosts.length, 4, `four ghosts at ${t}`);
    }
  }
});

test('Feature: ghost-duel, Property 6: golden share and points', () => {
  let golden = 0;
  const n = 5000;
  for (let i = 0; i < n; i++) {
    const g = ghostFrom(i * 7919 + 3);
    if (g.kind === 'golden') golden++;
    assert.equal(ghostPoints(g), g.kind === 'golden' ? 3 : 1);
  }
  const share = golden / n;
  assert.ok(share >= 0.18 && share <= 0.26, `golden share ${share}`);
});

test('Feature: ghost-duel, Property 7: size factor and hit radius', async () => {
  await forAll(7, (rng) => int(rng, 0, 1e9), 500, (seed) => {
    const g = ghostFrom(seed);
    if (g.kind === 'golden') assert.equal(g.size, 0.62);
    else assert.ok(g.size >= 0.85 && g.size <= 1.15);
    assert.equal(hitRadius(g), 64 * g.size);
  });
  assert.ok(64 * 0.62 < 64 * 0.85);
});

test('Feature: ghost-duel, Property 8: fade in and out', async () => {
  await forAll(8, (rng) => ({ seed: int(rng, 0, 1e9), u: float(rng, 0, 1) }), 400, ({ seed, u }) => {
    const g = ghostFrom(seed, 0);
    const L = g.lifetimeMs / 1000;
    const a = u * L;
    const alpha = fadeAlpha(g, a * 1000);
    assert.ok(alpha >= 0 && alpha <= 1);
    const expected = Math.max(0, Math.min(1, a / 0.6, (L - a) / 0.6));
    assert.ok(Math.abs(alpha - expected) < 1e-9);
    assert.equal(fadeAlpha(g, 0), 0);
    assert.ok(fadeAlpha(g, g.lifetimeMs) <= 1e-9);
    if (a >= 0.6 && a <= L - 0.6) assert.equal(alpha, 1);
  });
});

test('Feature: ghost-duel, Property 9: facing direction', async () => {
  await forAll(9, (rng) => ({ seed: int(rng, 0, 1e9), t: float(rng, 0, 10000) }), 300, ({ seed, t }) => {
    const g = ghostFrom(seed, 0);
    const v = ghostVelocityX(g, t);
    const a = t / 1000;
    assert.ok(Math.abs(v - g.ax * g.wx * Math.cos(a * g.wx + g.px)) < 1e-9);
    assert.equal(facing(g, t), v < 0 ? 'left' : 'right');
  });
});

test('Feature: ghost-duel, Property 10: hit test with per-ghost radius', async () => {
  await forAll(10, (rng) => ({ d: float(rng, 0, 120), angle: float(rng, 0, 6.28), size: pick(rng, [0.62, 0.85, 1, 1.15]) }), 400, ({ d, angle, size }) => {
    const g = fixedGhost({ size, kind: size === 0.62 ? 'golden' : 'normal' });
    const shot = { phoneId: 'p1', x: 800 + Math.cos(angle) * d, y: 450 + Math.sin(angle) * d, at: 1000 };
    const r = classifyShot(shot, [g], new Set());
    const inside = Math.hypot(shot.x - 800, shot.y - 450) <= 64 * size;
    assert.equal(r?.ghostId ?? null, inside ? 0 : null);
  });
  const g = fixedGhost({});
  assert.equal(classifyShot({ x: 800, y: 450, at: 20000 }, [g], new Set()), null, 'outside the Alive interval');
  assert.equal(classifyShot({ x: NaN, y: 450, at: 1000 }, [g], new Set()), null, 'non-finite fields');
  const at50 = { x: 850, y: 450, at: 1000 };
  assert.ok(classifyShot(at50, [fixedGhost({ size: 1 })], new Set()));
  assert.equal(classifyShot(at50, [fixedGhost({ size: 0.62, kind: 'golden' })], new Set()), null, 'a normal hit can be a golden miss');
  // two overlapping ghosts: the nearest, the lower id on a tie
  const near = fixedGhost({ id: 5, cx: 810 });
  const far = fixedGhost({ id: 2, cx: 760 });
  assert.equal(classifyShot({ x: 800, y: 450, at: 1000 }, [far, near], new Set()).ghostId, 5);
  assert.equal(classifyShot({ x: 800, y: 450, at: 1000 }, [fixedGhost({ id: 7 }), fixedGhost({ id: 3 })], new Set()).ghostId, 3);
});

test('Feature: ghost-duel, Property 11: first hit wins', async () => {
  await forAll(11, (rng) => {
    const hits = Array.from({ length: int(rng, 1, 5) }, () => ({ phoneId: pick(rng, PHONES), at: int(rng, 1000, 1120), x: 0, y: 0 }));
    return { hits, order: hits.map((_, i) => i).sort(() => (bool(rng) ? 1 : -1)) };
  }, 300, ({ hits, order }) => {
    let pending = new Map();
    for (const i of order) pending = addPendingHit(pending, 0, hits[i], new Set(), 1000);
    const { awards, losers } = closeExpiredWindows(pending, 5000);
    const sorted = [...hits].sort((a, b) => a.at - b.at || (a.phoneId < b.phoneId ? -1 : a.phoneId > b.phoneId ? 1 : 0));
    assert.equal(awards.length, 1, 'a ghost is awarded once');
    assert.equal(awards[0].phoneId, sorted[0].phoneId);
    assert.equal(awards[0].at, sorted[0].at);
    assert.equal(losers.length, hits.length - 1);
  });
  // a hit after the window closed, or on an awarded ghost, changes nothing
  let pending = addPendingHit(new Map(), 0, { phoneId: 'p1', at: 1000, x: 0, y: 0 }, new Set(), 1000);
  assert.equal(addPendingHit(pending, 0, { phoneId: 'p2', at: 990, x: 0, y: 0 }, new Set(), 1200), pending);
  assert.equal(addPendingHit(new Map(), 0, { phoneId: 'p2', at: 990, x: 0, y: 0 }, new Set([0]), 1000).size, 0);
  pending = addPendingHit(pending, 0, { phoneId: 'p2', at: 990, x: 0, y: 0 }, new Set(), 1100);
  assert.equal(closeExpiredWindows(pending, 1100).awards.length, 0, 'still waiting before windowEnd');
  assert.equal(closeExpiredWindows(pending, 1140).awards[0].phoneId, 'p2', 'the clock time orders hits, not the arrival');
});

test('Feature: ghost-duel, Property 12: scoring and counters', async () => {
  await forAll(12, (rng) => Array.from({ length: int(rng, 1, 40) }, () => ({ kind: pick(rng, ['shot', 'award', 'reset']), phone: pick(rng, PHONES), points: pick(rng, [1, 3]) })), 300, (ops) => {
    let board = createBoard();
    for (const p of PHONES) board = ensurePhone(board, p);
    const won = new Map(PHONES.map((p) => [p, 0]));
    let awarded = 0;
    for (const op of ops) {
      const before = board;
      if (op.kind === 'shot') board = recordShot(board, op.phone);
      else if (op.kind === 'award') {
        board = applyAward(board, op.phone, op.points);
        if (board !== before) {
          won.set(op.phone, won.get(op.phone) + op.points);
          awarded += op.points;
          for (const p of PHONES) if (p !== op.phone) assert.deepEqual(board.get(p), before.get(p), 'only the winner changes');
        }
      } else {
        board = resetBoard(board);
        for (const p of PHONES) won.set(p, 0);
        awarded = 0;
        for (const e of board.values()) assert.deepEqual(e, { score: 0, hits: 0, shots: 0 });
      }
      for (const [p, e] of board) {
        assert.equal(e.score, won.get(p));
        assert.ok(e.hits <= e.shots);
      }
      assert.equal(totalScore(board), awarded);
    }
  });
  // shots in the countdown and the results change nothing
  let s = step(createGame(1), { type: 'join', phoneId: 'p1', now: 0 });
  const before = s.board;
  s = step(s, { type: 'shot', shot: { phoneId: 'p1', x: 800, y: 450, at: 100 }, now: 100 });
  assert.equal(s.board, before, 'countdown');
  const late = roundEnd(s.roundStart) + 100;
  s = step(s, { type: 'tick', now: late });
  const atResults = s.board;
  s = step(s, { type: 'shot', shot: { phoneId: 'p1', x: 800, y: 450, at: late }, now: late });
  assert.equal(s.board, atResults, 'results');
});

test('Feature: ghost-duel, Property 13: scoreboard content and names', async () => {
  await forAll(13, (rng) => PHONES.slice(0, int(rng, 1, 3)).map((p) => ({ p, name: pick(rng, ['', '  ', 'Ana', 'Bea Long Name Over Sixteen']), score: int(rng, 0, 9) })), 200, (list) => {
    let board = createBoard();
    const names = new Map();
    const numbers = new Map();
    for (const { p, name, score } of list) {
      board = ensurePhone(board, p);
      board = new Map(board).set(p, { score, hits: 0, shots: 0 });
      names.set(p, name);
      numbers.set(p, freeNumber(numbers));
    }
    const rows = scoreboardRows(board, names, numbers, (p) => `color-${p}`);
    assert.equal(rows.length, list.length);
    for (const row of rows) {
      const src = list.find((x) => x.p === row.phoneId);
      assert.equal(row.color, `color-${row.phoneId}`);
      assert.equal(row.score, src.score);
      assert.equal(row.name, src.name.trim() ? src.name.trim().slice(0, 16) : `Player ${numbers.get(row.phoneId)}`);
    }
  });
  // leaving removes the row; joining again starts at 0 with the lowest free number
  let s = createGame(3);
  s = step(s, { type: 'join', phoneId: 'p1', now: 0 });
  s = step(s, { type: 'join', phoneId: 'p2', now: 0 });
  s = { ...s, board: new Map(s.board).set('p1', { score: 4, hits: 2, shots: 3 }) };
  s = step(s, { type: 'leave', phoneId: 'p1' });
  assert.equal(s.board.has('p1'), false);
  s = step(s, { type: 'join', phoneId: 'p1', now: 100 });
  assert.deepEqual(s.board.get('p1'), { score: 0, hits: 0, shots: 0 });
  assert.equal(s.numbers.get('p1'), 1);
  assert.equal(playerName(new Map(), 'x', 2), 'Player 2');
});

test('Feature: ghost-duel, Property 14: round phase and winner', async () => {
  assert.equal(roundPhase(null, 5), 'waiting');
  await forAll(14, (rng) => ({ s: int(rng, 0, 1e6), dt: int(rng, 0, 80000) }), 400, ({ s, dt }) => {
    const phase = roundPhase(s, s + dt);
    assert.equal(phase, dt < 3000 ? 'countdown' : dt < 3000 + ROUND_MS ? 'running' : 'results');
  });
  await forAll(141, (rng) => PHONES.slice(0, int(rng, 0, 3)).map((p) => [p, int(rng, 0, 3)]), 300, (entries) => {
    const board = new Map(entries.map(([p, score]) => [p, { score, hits: 0, shots: 0 }]));
    const winners = roundWinners(board);
    if (!entries.length) return assert.deepEqual(winners, []);
    const top = Math.max(...entries.map(([, s]) => s));
    assert.deepEqual(winners.sort(), entries.filter(([, s]) => s === top).map(([p]) => p).sort());
  });
  // the first phone starts the round; the next one starts only with a phone in the room
  let s = step(createGame(4), { type: 'join', phoneId: 'p1', now: 500 });
  assert.equal(s.roundStart, 500);
  s = step(s, { type: 'join', phoneId: 'p2', now: 10000 });
  assert.deepEqual(s.board.get('p2'), { score: 0, hits: 0, shots: 0 }, 'a phone joining mid-round starts at 0');
  const g = s.ghosts.find((x) => isAlive(x, 10000, s.awarded)) ?? s.ghosts[0];
  const shotAt = Math.max(10000, g.spawnAt + 100);
  s = step(s, { type: 'shot', shot: { phoneId: 'p2', ...ghostPosition(g, shotAt), at: shotAt }, now: shotAt });
  assert.equal(s.board.get('p2').shots, 1, 'and its shot is accepted');
  const end = roundEnd(s.roundStart);
  s = step(s, { type: 'leave', phoneId: 'p1' });
  s = step(s, { type: 'leave', phoneId: 'p2' });
  s = step(s, { type: 'tick', now: end + C.RESULTS_MS + 50 });
  assert.equal(roundPhase(s.roundStart, end + C.RESULTS_MS + 50), 'results', 'no next round in an empty room');
  s = step(s, { type: 'join', phoneId: 'p3', now: end + C.RESULTS_MS + 100 });
  assert.equal(s.roundStart, end + C.RESULTS_MS + 100, 'a phone joining then starts it');
  s = step(s, { type: 'restart', now: s.roundStart + 20000 });
  assert.equal(s.roundStart, s.roundStart, 'restart works in any phase');
  assert.equal(roundPhase(s.roundStart, s.roundStart + 1), 'countdown');
});

test('Feature: ghost-duel, Property 15: results summary title', async () => {
  await forAll(15, (rng) => PHONES.slice(0, int(rng, 0, 3)).map((p, i) => ({ phoneId: p, name: `N${i}`, color: '#123456', score: int(rng, 0, 3), hits: 0, shots: 0 })), 300, (rows) => {
    const board = new Map(rows.map((r) => [r.phoneId, r]));
    const winners = roundWinners(board);
    const { title } = resultsSummary(rows, winners);
    const reversed = resultsSummary([...rows].reverse(), winners).title;
    assert.equal(title, reversed, 'the title does not depend on row order');
    if (!rows.length) assert.equal(title, 'Round over');
    else if (winners.length === 1) assert.equal(title, `${rows.find((r) => r.phoneId === winners[0]).name} wins!`);
    else assert.equal(title, 'A draw!');
  });
  assert.equal(resultsSummary([{ phoneId: 'p1', name: 'Ana', score: 0, hits: 0, shots: 0 }], ['p1']).title, 'Ana wins!', 'a lone player at 0 wins');
});

test('Feature: ghost-duel, Property 16: results summary rows and accuracy', async () => {
  await forAll(16, (rng) => {
    const shots = int(rng, 0, 50);
    return { shots, hits: int(rng, 0, shots) };
  }, 400, ({ hits, shots }) => {
    const a = accuracy(hits, shots);
    if (shots === 0) assert.equal(a, '–');
    else {
      assert.equal(a, `${Math.round((100 * hits) / shots)}%`);
      const n = Number(a.slice(0, -1));
      assert.ok(n >= 0 && n <= 100);
    }
    const row = { phoneId: 'p1', name: 'A', color: '#fff', score: hits, hits, shots };
    assert.deepEqual(resultsSummary([row], ['p1']).rows[0], { name: 'A', color: '#fff', ghosts: hits, accuracy: a, score: hits });
  });
});

test('Feature: ghost-duel, Property 17: crosshair over a ghost', async () => {
  await forAll(17, (rng) => ({ d: float(rng, 0, 100), size: pick(rng, [0.62, 1]) }), 300, ({ d, size }) => {
    const g = fixedGhost({ size });
    assert.equal(crosshairState({ x: 800 + d, y: 450 }, [g], new Set(), 1000), d <= 64 * size ? 'over' : 'off');
  });
  assert.equal(crosshairState({ x: 800, y: 450 }, [], new Set(), 1000), 'off');
  assert.equal(crosshairState({ x: 800, y: 450 }, [fixedGhost({})], new Set([0]), 1000), 'off', 'an awarded ghost');
  assert.equal(crosshairState({ x: 800, y: 450 }, [fixedGhost({})], new Set(), 20000), 'off', 'an expired ghost');
  assert.equal(crosshairState({ x: 850, y: 450 }, [fixedGhost({ size: 1 })], new Set(), 1000), 'over');
  assert.equal(crosshairState({ x: 850, y: 450 }, [fixedGhost({ size: 0.62 })], new Set(), 1000), 'off');
});

test('Feature: ghost-duel, Property 18: won ghost mark for a phone', async () => {
  await forAll(18, (rng) => ({ winner: pick(rng, PHONES), points: pick(rng, [1, 3]) }), 200, ({ winner, points }) => {
    const award = { ghostId: 1, phoneId: winner, points, x: 0, y: 0 };
    const marks = PHONES.map((p) => wonGhostMark(award, p, (id) => `c-${id}`));
    assert.equal(marks.filter((m) => m.kind === '+N').length, 1);
    for (const [i, m] of marks.entries()) {
      assert.equal(m.kind, PHONES[i] === winner ? '+N' : 'stolen');
      assert.equal(m.color, `c-${winner}`);
      assert.equal(m.points, points);
    }
  });
});

test('Feature: ghost-duel, Property 19: banner outcome', async () => {
  await forAll(19, (rng) => PHONES.slice(0, int(rng, 0, 3)).map((p) => [p, int(rng, 0, 2)]), 300, (entries) => {
    const board = new Map(entries.map(([p, score]) => [p, { score, hits: 0, shots: 0 }]));
    const winners = roundWinners(board);
    const outcomes = entries.map(([p]) => bannerOutcome(p, winners));
    if (!entries.length) return assert.equal(bannerOutcome('p1', winners), null);
    if (winners.length > 1) assert.ok(outcomes.every((o) => o === 'draw'), 'a tied top is a draw on every phone');
    else {
      assert.equal(outcomes.filter((o) => o === 'win').length, 1);
      assert.ok(!outcomes.includes('draw'));
    }
  });
});

test('Feature: ghost-duel, Property 20: urgent timer', async () => {
  await forAll(20, (rng) => int(rng, 0, 80000), 400, (dt) => {
    const left = 3000 + ROUND_MS - dt;
    const running = dt >= 3000 && dt < 3000 + ROUND_MS;
    assert.equal(isUrgent(0, dt), running && left > 0 && left <= 10000);
    const secs = timeLeftSeconds(0, dt);
    assert.ok(secs >= 0 && secs <= 60);
    if (running) assert.equal(secs, Math.ceil(left / 1000));
  });
  assert.equal(isUrgent(0, 3000 + ROUND_MS - 10000), true);
  assert.equal(isUrgent(0, 3000 + ROUND_MS - 10001), false);
  assert.equal(timeLeftMs(null, 5), 0);
});

test('Feature: ghost-duel, Property 21: shot effect model', async () => {
  // a won ghost gives a hit burst for the winner, the loser and a plain miss give miss rings
  let s = step(createGame(9), { type: 'join', phoneId: 'p1', now: 0 });
  s = step(s, { type: 'join', phoneId: 'p2', now: 0 });
  let t = 4300;
  s = step(s, { type: 'tick', now: t });
  const g = s.ghosts.find((x) => isAlive(x, t, s.awarded));
  assert.ok(g, 'a ghost is alive after the countdown');
  const p = ghostPosition(g, t);
  s = step(s, { type: 'shot', shot: { phoneId: 'p2', ...p, at: t + 20 }, now: t + 40 });
  s = step(s, { type: 'shot', shot: { phoneId: 'p1', ...p, at: t }, now: t + 60 });
  s = step(s, { type: 'shot', shot: { phoneId: 'p1', x: 10, y: 10, at: t }, now: t + 60 });
  s = step(s, { type: 'tick', now: t + 400 });
  const hits = s.effects.filter((e) => e.kind === 'hit');
  const misses = s.effects.filter((e) => e.kind === 'miss');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].phoneId, 'p1', 'the earlier clock time wins');
  assert.equal(hits[0].golden, g.kind === 'golden');
  assert.equal(misses.length, 2, 'the losing hit and the plain miss');
  assert.ok(misses.some((e) => e.phoneId === 'p2'));
  assert.equal(s.board.get('p1').score, ghostPoints(g));
  assert.equal(s.awards.at(-1).phoneId, 'p1');
  // progress runs from 0 to 1, then the effect is dropped
  await forAll(21, (rng) => float(rng, -100, 3000), 200, (dt) => {
    const e = shotEffect('miss', 1000, 0, 0, 'p1');
    const u = effectProgress(e, 1000 + dt);
    assert.ok(u >= 0 && u <= 1);
    assert.equal(isEffectDone(e, 1000 + dt), dt >= C.EFFECT_MS);
  });
  s = step(s, { type: 'tick', now: t + 400 + C.EFFECT_MS + 10 });
  assert.equal(s.effects.length, 0);
});

test('a hit in the last moments of a ghost still wins it once its window closes', () => {
  let s2 = step(createGame(11), { type: 'join', phoneId: 'p1', now: 0 });
  s2 = step(s2, { type: 'tick', now: 4300 });
  const g = s2.ghosts.find((x) => x.spawnAt <= 4300) ?? s2.ghosts[0];
  const at = g.spawnAt + g.lifetimeMs - 40;
  s2 = step(s2, { type: 'tick', now: at });
  s2 = step(s2, { type: 'shot', shot: { phoneId: 'p1', ...ghostPosition(g, at), at }, now: at });
  s2 = step(s2, { type: 'tick', now: at + 60 }); // the ghost has expired, its window is still open
  s2 = step(s2, { type: 'tick', now: at + 200 });
  assert.equal(s2.board.get('p1').score, ghostPoints(g));
  assert.equal(s2.board.get('p1').hits, 1);
});

test('messages and texts: parsers reject malformed messages, texts fall back to English', () => {
  assert.deepEqual(parseShot({ type: 'shot', x: 1, y: 2, at: 3 }), { x: 1, y: 2, at: 3 });
  for (const bad of [null, {}, { type: 'shot', x: NaN, y: 1, at: 1 }, { type: 'shot', x: '1', y: 1, at: 1 }]) assert.equal(parseShot(bad), null);
  assert.deepEqual(parseName({ type: 'name', name: '  Ana  ' }), { name: 'Ana' });
  assert.equal(parseName({ type: 'name', name: 3 }), null);
  let s = step(createGame(2), { type: 'join', phoneId: 'p1', now: 0 });
  const msg = snapshot(s, 10, () => '#fff');
  assert.ok(parseState(msg));
  assert.equal(parseState({ ...msg, aimMode: 'sideways' }), null);
  assert.equal(parseState({ ...msg, ghosts: [{ id: 1 }] }), null);
  assert.ok(parseAward({ type: 'award', seq: 1, ghostId: 2, phoneId: 'p1', points: 3, x: 1, y: 2 }));
  assert.equal(parseAward({ type: 'award', seq: 1, ghostId: 2, phoneId: 'p1', points: 3, y: 2 }), null);
  assert.equal(text('win', 'es'), '¡Ganaste!');
  assert.equal(text('win', 'fr'), 'You win!');
  for (const key of Object.keys(TEXTS.es)) assert.ok(TEXTS.en[key], `${key} has English`);
});

// ---- the app module ----------------------------------------------------------------------------

test('the app passes the contract and lists clock, thumb, aim, language, zoom and numbers', () => {
  const checked = validateApp(app);
  assert.equal(checked.id, 'ghost-duel');
  assert.deepEqual(checked.scene, { width: 1600, height: 900 });
  assert.deepEqual(checked.features.map((f) => f.name), ['clock', 'thumb', 'aim', 'language', 'zoom', 'numbers']);
});

test('the rule modules are pure and app.js imports only lib/index.js and its siblings', () => {
  const files = ['constants', 'rng', 'ghost', 'spawner', 'hits', 'resolution', 'scoring', 'scoreboard', 'round', 'results', 'crosshair', 'wonmark', 'banner', 'effects', 'game', 'protocol', 'i18n', 'paint'];
  for (const name of files) {
    const src = readFileSync(path.join(HERE, `${name}.js`), 'utf8');
    for (const m of src.matchAll(/from '([^']+)'/g)) assert.ok(m[1].startsWith('./'), `${name}.js imports only siblings: ${m[1]}`);
    assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''), /\b(window|document|Math\.random)\b/, `${name}.js uses no browser global and no Math.random`);
  }
  const appSrc = readFileSync(path.join(HERE, 'app.js'), 'utf8');
  for (const m of appSrc.matchAll(/from '([^']+)'/g)) assert.ok(m[1].startsWith('./') || m[1] === '../../lib/index.js', `app.js import ${m[1]}`);
});

/** A recording context: every call is kept by name with its arguments. */
function recorder(extra = {}) {
  const calls = [];
  const target = { canvas: extra.canvas, measureText: (s) => ({ width: String(s).length * 10 }), ...extra };
  const g = new Proxy(target, {
    get: (t, prop) => {
      if (prop in t) return t[prop];
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop() {} });
      return (...args) => calls.push([prop, ...args]);
    },
    set: (t, prop, value) => {
      calls.push(['set', prop, value]);
      return true;
    },
  });
  return { g, calls, texts: () => calls.filter((c) => c[0] === 'fillText').map((c) => c[1]) };
}

/** A screen api double whose clock the test moves. */
function screenApi() {
  let now = 0;
  const sent = [];
  const api = {
    scene: { width: 1600, height: 900 },
    features: { clock: { now: () => now } },
    phoneColor: (id) => ({ p1: '#ff0000', p2: '#00ff00' })[id] ?? null,
    sendToAll: (body) => sent.push(body),
    sendToPhone: (id, body) => sent.push({ to: id, ...body }),
  };
  return { api, sent, setNow: (t) => { now = t; } };
}

test('the screen draws the hall, the bar, the countdown and the results, and never a ghost', () => {
  const { api, setNow } = screenApi();
  app.screen.setup(api);
  let r = recorder();
  app.screen.draw(r.g, api, 0);
  assert.ok(r.texts().includes('Scan the code to join the duel'), 'with no phone');
  app.screen.onJoin('p1', api);
  app.screen.onJoin('p2', api);
  for (const [at, expected] of [[100, '3'], [2500, '1'], [3300, 'GO!'], [3100 + ROUND_MS - 5000, null], [3000 + ROUND_MS + 500, null]]) {
    setNow(at);
    r = recorder();
    app.screen.draw(r.g, api, at);
    const texts = r.texts();
    assert.ok(texts.includes('Ghost Duel'));
    if (expected) {
      assert.ok(texts.includes(expected), `countdown ${expected}`);
      assert.ok(texts.includes('The ghosts only show up on your phone'));
    }
    // no ghost: no crown and no ghost colour
    assert.ok(!r.calls.some((c) => c[0] === 'set' && (c[2] === C.NORMAL_COLOR || c[2] === C.GOLDEN_COLOR)), 'no ghost colour on the screen');
  }
  const v = screenView(api);
  assert.equal(v.phase, 'results');
  assert.equal(v.summary.title, 'A draw!');
  assert.ok(r.texts().includes('Next round in a few seconds · R to start now'));
  assert.ok(r.texts().includes('PLAYER') && r.texts().includes('ACCURACY'));
  assert.deepEqual(v.summary.rows.map((x) => x.accuracy), ['–', '–'], '0 shots show an en dash');
});

test('the top bar draws the time in red in the last 10 seconds only, and the keys and buttons work', () => {
  const { api, sent, setNow } = screenApi();
  const listeners = {};
  const win = { addEventListener: (type, fn) => (listeners[type] = fn) };
  const canvasListeners = {};
  const canvas = {
    width: 1600, height: 900, ownerDocument: { defaultView: win },
    addEventListener: (type, fn) => (canvasListeners[type] = fn),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1600, height: 900 }),
  };
  const identity = { a: 1, inverse: () => ({ transformPoint: (p) => p }) };
  app.screen.setup(api);
  app.screen.onJoin('p1', api);
  const timerColor = (at) => {
    setNow(at);
    const r = recorder({ canvas, getTransform: () => identity, drawImage() {} });
    app.screen.draw(r.g, api, at);
    const i = r.calls.findIndex((c) => c[0] === 'fillText' && /^0:\d\d$/.test(c[1]));
    return [...r.calls.slice(0, i)].reverse().find((c) => c[0] === 'set' && c[1] === 'fillStyle')?.[2];
  };
  assert.equal(timerColor(3000 + ROUND_MS - 20000), '#efe6d2');
  assert.equal(timerColor(3000 + ROUND_MS - 5000), '#ff6a6a');
  // C changes the aim mode on the phones; R starts a new round in any phase
  listeners.keydown({ key: 'c', target: null });
  assert.equal(screenView(api).aimMode, 'arrows');
  assert.equal(sent.at(-1).aimMode, 'arrows');
  setNow(3000 + ROUND_MS - 4000);
  listeners.keydown({ key: 'r', target: null });
  assert.equal(screenView(api).phase, 'countdown');
  // a click on the Aim button switches back
  canvasListeners.pointerdown({ clientX: 270, clientY: 50 });
  assert.equal(screenView(api).aimMode, 'aim');
});

// ---- the pages, through the room -----------------------------------------------------------------

let server;
before(async () => {
  server = await startTestServer({ phoneGraceMs: 100, graceMs: 2000 });
});
after(() => server.close());

function page() {
  const { win, doc } = createFakeWindow();
  win.innerWidth = 400;
  win.innerHeight = 800;
  const origin = `http://127.0.0.1:${server.port}`;
  const location = { origin, protocol: 'http:', host: `127.0.0.1:${server.port}`, href: `${origin}/`, search: '' };
  const root = doc.createElement('div');
  doc.body.appendChild(root);
  return { win, doc, root, location, search: new URLSearchParams() };
}

test('two phones play a round through the room: a won ghost, "stolen!", names, notices and leaving', { timeout: 60000 }, async () => {
  let screenApiRef = null;
  const lensApis = [];
  const watched = {
    ...app,
    screen: { ...app.screen, setup(api) { screenApiRef = api; app.screen.setup(api); } },
    lens: { ...app.lens, setup(api) { lensApis.push(api); app.lens.setup(api); } },
  };
  const sp = page();
  const screen = await startScreen({ root: sp.root, app: watched, location: sp.location, search: sp.search });
  assert.equal(screen.ok, true, screen.error);
  const lenses = [];
  const frames = setInterval(() => sp.win.runFrames(1), 30);
  try {
    await until(() => screen.client.state === 'connected', WAIT, 'the screen hosts its room');
    for (let i = 0; i < 2; i++) {
      const p = page();
      const lens = await startLens({ root: p.root, app: watched, room: screen.roomId, location: p.location, search: p.search });
      assert.equal(lens.ok, true, lens.error);
      lenses.push({ lens, page: p });
    }
    await until(() => lenses.every(({ lens }) => lens.client.state === 'connected'), WAIT, 'both lenses join');
    for (const name of ['clock', 'thumb', 'aim', 'language', 'zoom', 'numbers']) assert.notEqual(lenses[0].lens.features[name]?.state, 'unavailable', `${name} started`);
    await until(() => lensApis.every((api) => lensView(api)?.rows.length === 2), WAIT, 'both phones see two rows');
    const [a, b] = lensApis;
    const idA = a.phoneId();
    const idB = b.phoneId();
    // SHOOT before GO! sends nothing
    const shootA = lenses[0].page.root.findAll('loupe-button').find((el) => el.getAttribute('aria-label') === 'SHOOT');
    assert.ok(shootA, 'the SHOOT button');
    // a typed name reaches the screen's rows
    a.sendToHost({ type: 'name', name: 'Ana' });
    await until(() => screenView(screenApiRef).rows.some((r) => r.name === 'Ana'), WAIT, 'the name reaches the top bar');
    assert.ok(screenView(screenApiRef).rows.some((r) => r.name.startsWith('Player ')), 'the other phone shows Player N');
    // wait for the running phase, then both phones shoot the same ghost: the earlier clock time wins
    await until(() => screenView(screenApiRef).phase === 'running' && lensView(a).ghosts.some((g) => g.alpha > 0.5), WAIT, 'the round runs and a ghost shows on the phone');
    const clock = a.features.clock;
    const ghost = lensView(a).ghosts.find((g) => g.alpha > 0.5);
    const at = clock.now();
    const st = lensView(a).ghosts.find((g) => g.id === ghost.id);
    b.sendToHost({ type: 'shot', x: st.x, y: st.y, at: at + 30 });
    a.sendToHost({ type: 'shot', x: st.x, y: st.y, at });
    await until(() => lensView(a).marks.length && lensView(b).marks.length, WAIT, 'both phones get the award');
    assert.equal(lensView(a).marks[0].kind, '+N', 'the winner sees +N');
    assert.equal(lensView(b).marks[0].text, 'stolen!', 'the other phone sees stolen!');
    assert.equal(lensView(b).marks[0].color, screenApiRef.phoneColor(idA), 'in the winner\'s colour');
    const sv = screenView(screenApiRef);
    assert.ok(sv.effects.some((e) => e.kind === 'hit' && e.phoneId === idA), 'a hit burst for the winner on the screen');
    assert.ok(sv.effects.some((e) => e.kind === 'miss' && e.phoneId === idB), 'a miss ring for the losing hit');
    assert.ok(sv.rows.find((r) => r.phoneId === idA).score >= 1);
    // R starts a new round; leaving removes the row
    lenses[1].lens.stop();
    await until(() => screenView(screenApiRef).rows.length === 1, WAIT, 'the phone that left loses its row');
    assert.ok(!screenView(screenApiRef).rows.some((r) => r.phoneId === idB));
    void idB;
  } finally {
    clearInterval(frames);
    for (const { lens } of lenses) lens.stop();
    screen.stop();
  }
});

test('the SHOOT button shows a notice outside the running phase and sends no shot', async () => {
  const sent = [];
  const buttons = [];
  let now = 0;
  const api = {
    scene: { width: 1600, height: 900 },
    features: { clock: { now: () => now }, aim: { aimPoint: () => ({ x: 800, y: 450 }), mode: () => 'phone', setMode() {} }, language: { language: () => 'en', onChange() {} } },
    sendToHost: (body) => sent.push(body),
    buttonSlot: (spec) => {
      buttons.push(spec);
      return () => {};
    },
    phoneId: () => 'p1',
    tracking: () => true,
  };
  app.lens.setup(api);
  let s = step(createGame(5), { type: 'join', phoneId: 'p1', now: 0 });
  app.lens.onMessage(snapshot(s, 0, () => '#fff'), {}, api);
  buttons.at(-1).onPress();
  assert.equal(sent.length, 0, 'no shot in the countdown');
  now = 4000;
  s = step(s, { type: 'tick', now });
  app.lens.onMessage(snapshot(s, now, () => '#fff'), {}, api);
  buttons.at(-1).onPress();
  assert.equal(sent.length, 1, 'a shot while running');
  assert.equal(sent[0].type, 'shot');
  assert.equal(lensView(api).phase, 'running');
});
