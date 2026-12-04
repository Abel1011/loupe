# Design Document

## Overview

Ghost Duel is a Loupe app under `apps/ghost-duel/`. The Scene is 1600 x 900
scene units. The Ghosts live only on the phones: each Lens_Page draws every
live Ghost glued to the screen in perspective, over a faint blue tint, inside
the Hall (x 200 to 1400, y 190 to 720). The Screen_Page is the referee: it
keeps the Ghosts in its authoritative state, moves them by the shared clock,
resolves Shots, and draws the hall, the candles, the top bar and the effect of
each Shot. It draws no Ghost. Each phone aims a crosshair (`aim` Feature) and
fires with a thumb button (`thumb` Feature). The Screen_Page runs one
authoritative game loop per round: it spawns ghosts, resolves shots sent by
phones, keeps scores and counters, and switches between a running Round and a
Results_Period. The shared Clock_Time (`clock` Feature) orders shots so the
fastest shot wins a ghost even when messages arrive out of order.

The Screen_Page text is English. The top bar shows one row per phone: the
Player_Name (typed on the phone, or `Player N`) and Score, both in the
Phone_Colour. Each phone reads its own texts through the `language` Feature,
with an English fallback.

All game rules (ghost motion, fade, facing, lifetimes, spawning, hit testing,
award resolution, scoring, counters, round phase, results, accuracy,
crosshair state, won-ghost marks, banner outcome, urgent timer and shot
effects) are pure functions with no browser globals, so they run and are
tested directly in Node. `app.js` is the only file that touches the Feature
contexts and the pages. It imports the pure logic from its sibling files and
`lib/index.js`, nothing else.

Assumptions from the requirements (named constants in `constants.js`, so they
can change without touching the rules): the round length is 60 seconds
(`ROUND_SECONDS`), the pre-round countdown is 3 seconds, and every number in
the ghost rules is a constant.

## Architecture

```
apps/ghost-duel/
  app.js            App Contract module (id, scene, screen, lens, features).
                     Imports lib/index.js and every sibling file below.
                     The only file aware of Feature contexts and the DOM.
  constants.js       Every named constant the rules depend on.
  rng.js             Seeded PRNG (mulberry32), pure, no Math.random.
  ghost.js           Ghost creation and motion: createGhost, ghostPosition,
                     ghostVelocityX, fadeAlpha, facing, hitRadius, isAlive,
                     isExpired, ghostPoints.
  spawner.js         Keeps four Ghosts in play: initialGhosts, nextRespawnAt,
                     applyRespawns. Pure reducer over (seed, events).
  hits.js            Hit testing and overlap resolution: classifyShot.
  resolution.js      Per-ghost pending-hit buffer and the "first hit wins"
                     rule: addPendingHit, closeExpiredWindows.
  scoring.js         Score and counter bookkeeping: createBoard, applyAward,
                     recordShot, resetBoard, totalScore.
  scoreboard.js      Scoreboard rows: playerName, scoreboardRows.
  round.js           Round phase, winners and the timer: roundPhase,
                     timeLeftMs, timeLeftSeconds, isUrgent, roundWinners.
  results.js         End-of-round summary: resultsSummary, accuracy.
  crosshair.js       Crosshair state for a phone: crosshairState.
  wonmark.js         What a phone shows for an award: wonGhostMark.
  banner.js          End-of-round banner for a phone: bannerOutcome.
  effects.js         Shot_Effect model drawn by the Screen_Page: shotEffect,
                     effectProgress, isEffectDone.
  game.js            The authoritative reducer the Screen_Page drives:
                     createGame(seed, now) -> state, step(state, event) ->
                     state, snapshot(state). Pure; the only impure caller is
                     app.js, which feeds it `clock.now()` and messages.
  protocol.js        Message shapes on the app's own channel 'ghost-duel'.
  i18n.js            The Lens_Page's own texts, with an English fallback.
  app.test.js        Tests through node:test (see Testing Strategy).
```

`game.js` is a pure reducer: `step(state, event)` never reads a clock or the
network, so every rule in Requirements 2 to 10, 13 and 14 is testable by
feeding it events and asserting on the returned state. `app.js` is a thin
shell. On the Screen_Page it calls `step` on every draw and on every incoming
message, then draws the hall, the top bar and the Shot_Effects from the
result, and broadcasts the Ghosts' data and any new award to the phones. On
the Lens_Page it computes Ghost positions, the Crosshair_State, the
Won_Ghost_Mark and the Banner_Outcome from what the Feature apis and incoming
messages give it, and draws them; it holds no game rule of its own, since
awarding, scoring and round timing stay on the Screen_Page.

## Components and Interfaces

### constants.js

```js
export const SCENE = Object.freeze({ width: 1600, height: 900 });
export const HALL = Object.freeze({ x0: 200, x1: 1400, y0: 190, y1: 720 });

export const ROUND_SECONDS = 60;
export const RESULTS_MS = 12_000;
export const COUNTDOWN_MS = 3000;           // no shots before this has passed
export const RESOLUTION_WINDOW_MS = 150;
export const RESPAWN_MAX_MS = 1200;         // 0 to RESPAWN_MAX_MS after the event
export const GHOST_COUNT = 4;
export const URGENT_MS = 10_000;            // Time_Left at or below this is urgent

export const NORMAL_LIFETIME_MIN_MS = 7000;
export const NORMAL_LIFETIME_MAX_MS = 11_000;
export const GOLDEN_LIFETIME_MIN_MS = 5000;
export const GOLDEN_LIFETIME_MAX_MS = 7000;

export const GOLDEN_SHARE = 0.22;

export const AX_MIN = 80,  AX_MAX = 280;    // scene units
export const AY_MIN = 40,  AY_MAX = 150;
export const WOBBLE_AMPLITUDE = 7;          // extra y wobble, scene units
export const WOBBLE_RATE = 3.1;             // rad/s

export const NORMAL_WX = Object.freeze([0.5, 1.2]);   // rad/s
export const NORMAL_WY = Object.freeze([0.6, 1.4]);
export const GOLDEN_WX = Object.freeze([1.5, 2.2]);
export const GOLDEN_WY = Object.freeze([1.8, 2.6]);

export const NORMAL_SIZE = Object.freeze([0.85, 1.15]);
export const GOLDEN_SIZE = 0.62;
export const BASE_RADIUS = 64;              // hit radius = BASE_RADIUS * size

export const FADE_SECONDS = 0.6;

export const NORMAL_POINTS = 1;
export const GOLDEN_POINTS = 3;

// The look (Requirements 17 and 18)
export const EFFECT_MS = 1800;              // a hit burst or a miss ring
export const GOLDEN_FLASH_MS = 500;
export const FLASH_RGB = '200,220,255';    // alpha 0.35 fading to 0
export const SHOT_FLASH_MS = 160;
export const MARK_MS = 1100;
export const NO_SPAWN_LAST_MS = 2500;
```

### rng.js

```js
/** Deterministic PRNG state: an unsigned 32-bit integer. */
export function createSeed(seed) { /* -> uint32 */ }
/** Advances the seed; returns [nextSeed, float in [0, 1)]. Pure, no Math.random. */
export function nextFloat(seed) { /* -> [seed, value] */ }
```

Every function that needs randomness (kind, size, amplitudes, speeds, phases,
centre, lifetime, respawn offset) takes and returns the seed explicitly, so
`game.js` threads one seed through the whole round and Requirement 4.4 (same
seed, same sequence) holds by construction. The phases px and py come from the
same seed sequence (Requirement 2.8).

### ghost.js

```js
/**
 * createGhost(id, spawnAt, seed) -> { ghost, seed }
 * ghost: { id, kind: 'normal' | 'golden', spawnAt, lifetimeMs, size,
 *          cx, cy, ax, ay, wx, wy, px, py }
 *
 * Draw order from the seed: kind (golden with probability GOLDEN_SHARE),
 * ax in [AX_MIN, AX_MAX], ay in [AY_MIN, AY_MAX], wx and wy in the kind's
 * ranges, px and py in [0, 2*PI), size (normal in NORMAL_SIZE, golden fixed
 * at GOLDEN_SIZE), lifetime in the kind's inclusive range, then the centre:
 *   cx uniform in [HALL.x0 + ax, HALL.x1 - ax]
 *   cy uniform in [HALL.y0 + ay + WOBBLE_AMPLITUDE, HALL.y1 - ay - WOBBLE_AMPLITUDE]
 * so every sway position, wobble included, lies inside the Hall.
 */
export function createGhost(id, spawnAt, seed) { /* ... */ }

/**
 * Position of the ghost at Clock_Time t. With a = (t - spawnAt) / 1000:
 *   x = cx + ax * sin(a * wx + px)
 *   y = cy + ay * sin(a * wy + py) + 7 * sin(3.1 * a + px)
 * Pure: depends only on (ghost, t). Same result on every phone.
 */
export function ghostPosition(ghost, t) { /* -> { x, y } */ }

/** Horizontal velocity ax * wx * cos(a * wx + px), scene units per second. */
export function ghostVelocityX(ghost, t) { /* -> number */ }

/** 'right' when ghostVelocityX >= 0, 'left' when < 0. */
export function facing(ghost, t) { /* -> 'left' | 'right' */ }

/**
 * Opacity in [0, 1]. With a = age in seconds and L = lifetime in seconds:
 * min(a / 0.6, (L - a) / 0.6, 1), clamped to [0, 1].
 * 0 at a = 0 and a = L, 1 between 0.6 and L - 0.6.
 */
export function fadeAlpha(ghost, t) { /* -> number */ }

/** BASE_RADIUS * ghost.size. */
export function hitRadius(ghost) { /* -> number */ }

/** True when spawnAt <= t < spawnAt + lifetimeMs and the ghost is not awarded. */
export function isAlive(ghost, t, awarded) { /* -> boolean */ }

/** Points of a ghost by kind: 3 for golden, 1 for normal. */
export function ghostPoints(ghost) { /* -> 1 | 3 */ }
```

There is no velocity vector, no start position and no edge reflection: a ghost
never moves in a straight line and never bounces. Only Lens_Pages ever draw a
ghost; `ghostPosition`, `fadeAlpha` and `facing` exist so every phone can
compute the identical drawing from the same Ghost data and the same
Clock_Time, with no extra network traffic.

### spawner.js

```js
/**
 * initialGhosts(seed, roundStart, firstId) -> { ghosts, seed, nextId }
 * Creates GHOST_COUNT ghosts, each spawning 0 to RESPAWN_MAX_MS after the
 * countdown ends.
 */
export function initialGhosts(seed, roundStart) { /* ... */ }

/**
 * nextRespawnAt(seed, eventAt) -> [seed, spawnAt]
 * spawnAt is eventAt + a uniform offset in [0, RESPAWN_MAX_MS].
 */
export function nextRespawnAt(seed, eventAt) { /* ... */ }

/**
 * applyRespawns(state, events) -> state
 * For each expiry or award event, creates one replacement Ghost scheduled at
 * nextRespawnAt, so Alive plus scheduled Ghosts stays at GHOST_COUNT.
 */
export function applyRespawns(state, events) { /* ... */ }
```

### hits.js

```js
/** A Shot: { phoneId, x, y, at } (at = Clock_Time of the trigger press). */

/**
 * classifyShot(shot, ghosts, awarded) -> { ghostId } | null
 * A ghost qualifies when it is Alive at shot.at and the distance from the
 * shot's point to ghostPosition(ghost, shot.at) is <= hitRadius(ghost).
 * Among qualifying ghosts picks the nearest, the lower id on equal distance.
 * Returns null (a miss) when none qualify, or when x, y or at is not a finite
 * number.
 */
export function classifyShot(shot, ghosts, awarded) { /* ... */ }
```

The radius is per ghost, so a point that hits a normal ghost of size 1.0 can
miss a golden ghost at the same distance.

### resolution.js

```js
/**
 * PendingHits: Map<ghostId, { windowEnd, hits: [{ phoneId, at, x, y }] }>
 * windowEnd = the earliest hit's Clock_Time + RESOLUTION_WINDOW_MS.
 */

/**
 * addPendingHit(pending, ghostId, hit, awarded, now) -> pending
 * Ignored (no change) when the ghost is already awarded or when its window has
 * closed. Opens a window on the first hit for a ghost.
 */
export function addPendingHit(pending, ghostId, hit, awarded, now) { /* ... */ }

/**
 * closeExpiredWindows(pending, now) -> { pending, awards, losers }
 * awards: [{ ghostId, phoneId }] for every window whose windowEnd <= now,
 * resolved by the earliest Clock_Time in its hits, the lower phoneId on a tie.
 * losers: [{ ghostId, phoneId, at, x, y }] for every other hit in a closed
 * window, with the Shot's aim point, so the Screen_Page can draw a `miss`
 * Shot_Effect at that point for a Hit that lost the race (Requirement 13.10).
 */
export function closeExpiredWindows(pending, now) { /* ... */ }
```

Hits are ordered by the Clock_Time carried in the Shot, never by arrival time.
Appending to the buffer never affects the sort done in `closeExpiredWindows`,
so the award is the same for any arrival order (Requirement 7.6).

### scoring.js

```js
/**
 * Board: Map<phoneId, { score, hits, shots }>
 */
export function createBoard() { /* -> Map */ }
export function ensurePhone(board, phoneId) { /* -> board, entry 0/0/0 if new */ }
/** Counts an accepted shot: shots + 1. A won ghost adds hits + 1 in applyAward. */
export function recordShot(board, phoneId) { /* -> board */ }
/** Adds the ghost's points and one hit to the winner only. */
export function applyAward(board, phoneId, points) { /* -> board */ }
/** Every entry back to 0/0/0, same phone ids. */
export function resetBoard(board) { /* -> board */ }
/** Removes a phone's entry (Requirement 10.3). */
export function removePhone(board, phoneId) { /* -> board */ }
export function totalScore(board) { /* -> number */ }
```

`hits <= shots` holds because a ghost is awarded only to a shot `recordShot`
counted, and `applyAward` refuses a hit beyond the shots.

### scoreboard.js

```js
/** The typed name, or `Player N` when none was sent (N = phone number). */
export function playerName(names, phoneId, number) { /* -> string */ }

/**
 * scoreboardRows(board, names, numbers, colorOf) ->
 *   [{ phoneId, name, color, score, hits, shots }]
 * One row per phone. `color` is colorOf(phoneId), the Phone_Colour. The
 * Top_Bar draws `name` and `score`; the full row (with hits and shots) feeds
 * `results.js` for the Results_Card.
 */
export function scoreboardRows(board, names, numbers, colorOf) { /* ... */ }
```

### round.js

```js
/**
 * roundPhase(roundStart, now) -> 'waiting' | 'countdown' | 'running' | 'results'
 * 'waiting' when roundStart is null (no round has started, Requirement 9.12).
 * 'countdown' for the first COUNTDOWN_MS, then 'running' until
 * COUNTDOWN_MS + ROUND_SECONDS * 1000, then 'results' until the next round
 * starts (after RESULTS_MS, and only with a phone in the room, 9.6).
 * Pure function of (roundStart, now).
 */
export function roundPhase(roundStart, now) { /* ... */ }

/** Milliseconds left in the current phase, >= 0. */
export function timeLeftMs(roundStart, now) { /* ... */ }

/** Whole seconds left in the running Round, rounded up, from 0 to ROUND_SECONDS. */
export function timeLeftSeconds(roundStart, now) { /* ... */ }

/**
 * isUrgent(roundStart, now) -> boolean
 * True exactly when the phase is 'running' and 0 < timeLeftMs <= URGENT_MS
 * (the Urgent_Timer, Requirement 13.5).
 */
export function isUrgent(roundStart, now) { /* ... */ }

/**
 * Phone ids with the highest score: one id for a single top scorer (a lone
 * Phone counts, even at 0), every tied id otherwise (including all Phones at
 * 0). [] only when the board has no Phones (Requirements 9.7, 9.8).
 */
export function roundWinners(board) { /* -> phoneId[] */ }
```

Shots are accepted only in the `running` phase. During `countdown` and
`results` they are ignored and change no counter.

### results.js

```js
/**
 * accuracy(hits, shots) -> string
 * `${round(100 * hits / shots)}%` (a whole-number percentage), or the en dash
 * `–` (no `%` sign) when shots is 0 (Requirement 14.6).
 */
export function accuracy(hits, shots) { /* ... */ }

/**
 * resultsSummary(rows, winners) -> { title, rows }
 * rows: the Scoreboard rows of the finished Round.
 * title: "<name> wins!" for a single winner (a lone Phone counts, even at 0),
 * "A draw!" for two or more winners (tied top scorers, including everyone at
 * 0), or "Round over" only when `winners` is empty, that is, the room has no
 * Phones (Requirements 14.2 to 14.4).
 * Each summary row is { name, color, ghosts: hits, accuracy, score }, in the
 * order of `rows` (the title does not depend on row order).
 */
export function resultsSummary(rows, winners) { /* ... */ }
```

### crosshair.js

```js
/**
 * crosshairState(point, ghosts, awarded, now) -> 'over' | 'off'
 * 'over' exactly when point lies at a distance <= hitRadius(ghost) from the
 * position (at `now`) of at least one Ghost that isAlive(ghost, now, awarded).
 * A Lens_Page calls this with its own Crosshair_Point every frame to decide
 * whether to draw its crosshair red (Requirement 15.6).
 */
export function crosshairState(point, ghosts, awarded, now) { /* ... */ }
```

### wonmark.js

```js
/**
 * wonGhostMark(award, phoneId, colorOf) -> { kind: '+N' | 'stolen', points, color }
 * award: { ghostId, phoneId: winnerId, points, x, y }.
 * '+N' with the Ghost's points when award.phoneId === phoneId; otherwise
 * 'stolen' with the winner's Phone_Colour (colorOf(award.phoneId)).
 * A Lens_Page draws this Won_Ghost_Mark at (award.x, award.y) when an `award`
 * message arrives (Requirements 15.7 to 15.9).
 */
export function wonGhostMark(award, phoneId, colorOf) { /* ... */ }
```

### banner.js

```js
/**
 * bannerOutcome(phoneId, winners) -> 'win' | 'draw' | 'lose' | null
 * 'draw' for every phone when winners has two or more ids (including
 * everyone tied at 0).
 * 'win' when winners has exactly one id and it is phoneId.
 * 'lose' when winners has exactly one id and it is not phoneId.
 * null when winners is empty (the room has no Phones): no banner is shown
 * (Requirement 15.12).
 */
export function bannerOutcome(phoneId, winners) { /* ... */ }
```

### effects.js

```js
/**
 * A Shot_Effect, drawn only by the Screen_Page:
 *   { kind: 'miss' | 'hit', at, x, y, phoneId, points?, name?, golden? }
 * The screen draws it in the Phone_Colour of phoneId.
 * 'miss': a ring at (x, y) in the shooter's color (also used for a Hit that
 *   lost its Resolution_Window, Requirement 13.10).
 * 'hit': a burst at the awarded Ghost's position in the shooter's color,
 *   with points and the winner's name for the "+N <name>" label; `golden`
 *   true triggers the brief full-screen flash (Requirement 13.9).
 */
export function shotEffect(kind, at, x, y, phoneId, extra) { /* -> effect */ }

/**
 * effectProgress(effect, now) -> number in [0, 1]
 * Age of the effect divided by its duration (EFFECT_MS).
 */
export function effectProgress(effect, now) { /* ... */ }

/** True once effectProgress(effect, now) >= 1; the Screen_Page stops drawing it. */
export function isEffectDone(effect, now) { /* ... */ }
```

### game.js

```js
/**
 * createGame(seed) -> GameState (no round yet: the first join starts one)
 * GameState: {
 *   seed, roundStart, ghosts: Map<id, Ghost>, awarded: Set<ghostId>,
 *   pending: PendingHits, board: Map<phoneId, {score, hits, shots}>,
 *   names: Map<phoneId, string>, numbers: Map<phoneId, number>,
 *   nextGhostId, effects: ShotEffect[], awards (the latest), awardSeq,
 *   aimMode: 'aim' | 'arrows',
 * }
 */
export function createGame(seed) { /* ... */ }

/**
 * step(state, event) -> state
 * event:
 *   { type: 'tick', now }        close expired windows, apply awards (push a
 *                                'hit' effect per award and a 'miss' effect
 *                                per losing pending hit), respawn expired or
 *                                awarded ghosts, drop effects past their
 *                                duration, create no ghost in the last
 *                                2500 ms of the round, and start the next
 *                                round when the results period has lasted
 *                                RESULTS_MS and the board has a phone (reset
 *                                the board, create four ghosts).
 *   { type: 'shot', shot, now }  ignored outside 'running'; otherwise counted
 *                                with recordShot, classified with classifyShot.
 *                                A miss pushes a 'miss' effect at once; a Hit
 *                                is buffered with addPendingHit and resolved
 *                                on a later 'tick'.
 *   { type: 'join', phoneId }    adds a board entry (0/0/0) with the lowest
 *                                free number; in 'waiting', or in 'results'
 *                                past RESULTS_MS, also starts a round.
 *   { type: 'leave', phoneId }   removes the board entry (removePhone).
 *   { type: 'name', phoneId, name }  stores the typed Player_Name.
 *   { type: 'restart', now }     in any phase, starts a new round at once
 *                                (Requirement 9.11, the Screen_Page's R and
 *                                Enter keys).
 *   { type: 'aimMode', mode }    sets the Aim_Mode broadcast to the phones
 *                                (Requirement 11.9, the Screen_Page's buttons
 *                                and C key).
 * Pure: never reads a clock, the network or Math.random. Malformed events are
 * a no-op.
 */
export function step(state, event) { /* ... */ }

/** The join snapshot (Requirement 10.5); colorOf gives each row its Phone_Colour. */
export function snapshot(state, now, colorOf) {
  /* -> { phase, roundStart, aimMode, ghosts: [...], rows: [...] } */
}
```

A phone that leaves loses its board entry at once (10.3); if it joins again it
starts at 0/0/0 with the lowest free number (10.4). The library's grace period
for a phone that drops for a moment keeps it in the room, so a short network
gap does not remove it. With every phone gone, the results title is "Round over".

### protocol.js

Messages on the app's own channel `'ghost-duel'` (the `id` of the app):

```js
// phone -> screen
{ type: 'shot', x, y, at }                  // at: Clock_Time of the press
{ type: 'name', name }                      // the typed Player_Name

// screen -> all (each tick; also sent to a phone that just joined)
{ type: 'state', phase, roundStart, now, aimMode,
  ghosts: [{ id, kind, spawnAt, lifetimeMs, size, cx, cy, ax, ay,
             wx, wy, px, py }],                      // every live Ghost's data
  rows: [{ phoneId, name, score, hits, shots }], winners: [phoneId] }

// screen -> all (once per award, so a lens can show '+N' or 'stolen!')
{ type: 'award', ghostId, phoneId, points, x, y }
```

The state message sends the sway parameters, not positions, so each phone
computes its own drawing with `ghostPosition`, `fadeAlpha` and `facing` at its
own Clock_Time; the screen itself never draws a Ghost from this data, it only
keeps it to resolve Shots. The `award` message carries the Ghost's position at
the award so a Lens_Page can place the Won_Ghost_Mark and the Screen_Page can
place the `hit` Shot_Effect at the same spot. Parsers `parseShot`, `parseName`,
`parseState` and `parseAward` return `null` on anything malformed.

### i18n.js

```js
/** code -> { key -> text }; every key has an 'en' entry. */
export const TEXTS = Object.freeze({ /* fire, pointsGained, ghostLost, ... */ });

/** The text for `key` in `code`, falling back to English (Requirement 12.3). */
export function text(key, code) { /* ... */ }
```

### app.js

Default export following the app contract (`lib/core/contract.js`):

- `id: 'ghost-duel'`, `scene: { width: 1600, height: 900 }`.
- `features: ['clock', 'thumb', { name: 'aim', options: { mode: 'phone', modes: ['phone'], crosshair: false } }, 'language', 'zoom', 'numbers']`.
- `paint.js` holds the drawing of both pages (Requirements 17 and 18); the lens draws the chip, the banner, the notices, the Aim crosshair and the shot flash on an overlay added with `api.addElement`, in its own animation loop, since `lens.draw` runs only while the phone tracks the screen.
- `screen.setup(api)`: creates `state = createGame(seed)`.
- `screen.draw(g, api, time)`: `step` with a `tick` at `api.features.clock.now()`, then draws, in order:
  - the dark hall and candles, painted once per scale, and the live flames (Requirements 13.1, 17.1 to 17.6), and no Ghost (13.2);
  - the Top_Bar: title, the two Aim_Mode buttons, `timeLeftSeconds` in the
    middle (red when `isUrgent`), and each row's `name` and `score` in its
    `color` (Requirements 13.4, 13.5);
  - every current `state.effects` entry, using `effectProgress`: a growing,
    fading ring for a `miss`, a burst with "+N <name>" rising above it for a
    `hit`, with a brief full-screen flash when that `hit`'s `golden` flag is
    set (Requirements 13.6 to 13.9);
  - during `countdown`: "3", "2", "1", "GO!" and "The ghosts only show up on
    your phone" (13.11); while no phone has joined: "Scan the code to join
    the duel" (13.12);
  - during `results`: the Results_Card built by `resultsSummary` — the title,
    a table with player, ghosts, accuracy and points, and "Next round in a
    few seconds · R to start now" (Requirement 14.7).
  - every item above uses the exact sizes, places, fonts and colours of
    Requirement 17 (top bar 17.9 to 17.12, effects 17.7 and 17.8, countdown
    17.13, results card 17.14).
- `screen.onMessage(body, info, api)`: `parseShot` then `step` with a `shot` event; `parseName` then a `name` event; malformed messages are ignored.
- `screen.onJoin(phoneId, api)`: `step` with `join`, then `api.sendToPhone(phoneId, snapshot(state))`.
- `screen.onLeave(phoneId)`: `step` with `leave`.
- The Screen_Page's two Aim_Mode buttons and the **C** key dispatch an
  `aimMode` event; the **R** and **Enter** keys dispatch `restart` in any
  phase (Requirements 9.11, 11.9).
- `screen.draw` (or the broadcast tied to it): sends every new or changed
  Ghost's data and every new `award` to all phones (Requirements 10.6, 10.7).
- `lens.setup(api)`: the crosshair from `api.features.aim` (drawn on that phone only, Requirement 11.5), the fire button via `api.buttonSlot` placed by `thumb`, the language code from `api.features.language`, and a name field that sends `{ type: 'name', name }`.
- `lens.draw(g, api, time)`: draws, over the Blue_Tint:
  - every Ghost in `state.ghosts` that `isAlive` at `api.features.clock.now()`, at `ghostPosition`, scaled by `size` and `fadeAlpha`, mirrored by `facing`; a Golden_Ghost smaller, in gold, with a small crown (Requirements 15.1 to 15.5);
  - its own crosshair, red while `crosshairState(...) === 'over'` (15.6);
  - any active `Won_Ghost_Mark` from the last `award` ("+N", or "stolen!" in
    the winner's color), vibrating and playing a sound only when this phone
    won it (15.7 to 15.9);
  - a chip with the phone's color, name, score and the time: "0:SS" while
    running, "starts in N" in the countdown (15.10, 15.14);
  - a short white flash right after the fire button is pressed (15.11);
  - during `results`, a banner from `bannerOutcome` ("You win!", "You lose"
    or "A draw!") and the scores (15.12, 15.13); no banner when the room has
    no players (`bannerOutcome` returns `null`); "Waiting for the round…"
    in `waiting`.
  - every item above uses the exact look of Requirement 18 (ghost shape
    18.2, marks 18.3, crosshair 18.4, flash 18.5, chip 18.6, banner 18.7),
    and the notices of 18.8.
- Fire button: a big `buttonSlot` labelled "SHOOT" in #ff5a5a (18.9). Outside `running` it sends nothing and shows "Wait for GO!" in the countdown or "The round is not on" otherwise; in Aim mode with no screen point it shows "Point at the screen to aim" (Requirement 11.4). Otherwise it sends `{ type: 'shot', x, y, at: api.features.clock.now() }` using the crosshair's scene point, starts the flash and plays the shot sound (18.10).
- `lens.onMessage`: on `state`, keeps the phase, aimMode, ghosts and rows for drawing; on an `award`, computes `wonGhostMark` for this phone and keeps it long enough to draw and, if this phone won, to vibrate and play a sound once. Texts come from `text(key, code)`.
- Camera frames are never read by the app and never sent. Sound stays off: the app never turns audio on by itself.

## Data Models

```
Ghost
  id: number
  kind: 'normal' | 'golden'
  spawnAt: Clock_Time (ms)
  lifetimeMs: number
  size: number                 // normal 0.85-1.15, golden 0.62
  cx, cy: number               // sway centre, chosen so the sway fits the Hall
  ax: number (80-280), ay: number (40-150)
  wx, wy: number               // rad/s, ranges depend on kind
  px, py: number               // phases from the seed sequence

Shot
  phoneId: string
  x: number, y: number         // scene coordinates
  at: Clock_Time (ms)

PendingHits entry
  windowEnd: Clock_Time (ms)
  hits: { phoneId: string, at: Clock_Time, x: number, y: number }[]

Board entry (per phone)
  score: number, hits: number, shots: number

Scoreboard row
  phoneId, name (typed or `Player N`), color (Phone_Colour),
  score, hits, shots

Shot_Effect (Screen_Page only)
  kind: 'miss' | 'hit', at: Clock_Time, x, y, color (Phone_Colour),
  points?, name?, golden?: boolean

Results_Summary
  title: string, rows: { name, color, ghosts, accuracy, score }[]
  (accuracy: `NN%`, or `–` when the phone has 0 shots)

Won_Ghost_Mark (Lens_Page only)
  kind: '+N' | 'stolen', points, color (Phone_Colour)

Banner_Outcome (Lens_Page only)
  'win' | 'draw' | 'lose'
```

## Error Handling

- `createGhost`, `classifyShot` and the protocol parsers reject non-finite
  numbers by producing a miss or `null`, never by throwing. A malformed Shot
  (Requirement 6.5) or a corrupt room message is ignored.
- The library calls every app function through its own guard, so an error in
  one message or frame is logged and the game loop keeps running.
- A phone id never seen before gets a 0/0/0 board entry when first read, so
  Requirements 8.4 and 10.1 hold without a separate error path.
- `step` never throws. An event with fields outside its expected shape is a
  no-op, so the authoritative state machine stays available.
- A typed name is trimmed and cut to a short maximum length. An empty result
  falls back to `Player N`.
- If a text key has no translation in the picked language, the English text is
  shown.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system, essentially a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These 21 properties mirror the list in `requirements.md`. Each is checked with
at least 100 generated cases and a fixed Spawn_Seed so failures repeat.

### Property 1: Position at a given age and clock time

For any Ghost and any Age `a`, `ghostPosition` returns `x = cx + ax*sin(a*wx + px)` and `y = cy + ay*sin(a*wy + py) + 7*sin(3.1*a + px)`; for any Ghost and any Clock_Time `t`, the position equals the position at Age `(t - spawn) / 1000`; and for any Ghost and Clock_Time, two calls return the same point.

**Validates: Requirements 2.1, 2.2, 2.3**

### Property 2: Sway stays inside the Hall

For any created Ghost, ax is from 80 to 280 and ay is from 40 to 150, and for any Age in its lifetime, the position lies inside x from 200 to 1400 and y from 190 to 720, including at the extremes of the sway and the 7-unit wobble in y.

**Validates: Requirements 2.4, 2.5**

### Property 3: Speed ranges per kind

For any Normal_Ghost, 0.5 <= wx <= 1.2 and 0.6 <= wy <= 1.4; for any Golden_Ghost, 1.5 <= wx <= 2.2 and 1.8 <= wy <= 2.6; and the lowest golden range bounds are greater than the highest normal range bounds.

**Validates: Requirements 2.6, 2.7**

### Property 4: Lifetime per kind

For any created Normal_Ghost, 7000 <= lifetime <= 11000; for any created Golden_Ghost, 5000 <= lifetime <= 7000; and for any Ghost and any Clock_Time `t`, the Ghost is Alive exactly when `spawn <= t < spawn + lifetime` and it is not awarded.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

### Property 5: Respawn and always four ghosts

For any Spawn_Seed and any sequence of expiries and awards during a Round, while more than 2500 ms of the Round are left, the count of Alive plus scheduled Ghosts is 4, and no Ghost is created in the last 2500 ms; each replacement has a spawn Clock_Time from 0 ms to 1200 ms after the event that caused it; and the same Spawn_Seed produces the same Ghost sequence.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5**

### Property 6: Golden share and points

For any large sample of Ghosts created from varied Spawn_Seeds, the Golden_Ghost share falls from 18% to 26%, and for any Ghost the points are 3 for a Golden_Ghost and 1 for a Normal_Ghost.

**Validates: Requirements 5.1, 5.2, 5.6**

### Property 7: Size factor and hit radius

For any Normal_Ghost, 0.85 <= Size_Factor <= 1.15; for any Golden_Ghost, Size_Factor = 0.62; for any Ghost, Hit_Radius = 64 × Size_Factor; and any Golden_Ghost's Hit_Radius is smaller than any Normal_Ghost's Hit_Radius.

**Validates: Requirements 5.3, 5.4, 5.5**

### Property 8: Fade in and out

For any Ghost and any Age in its lifetime, Fade_Alpha is from 0 to 1, is 0 at Age 0 and at the end of the lifetime, rises linearly over the first 0.6 s, falls linearly over the last 0.6 s, and is 1 between 0.6 s and the lifetime minus 0.6 s.

**Validates: Requirements 15.3**

### Property 9: Facing direction

For any Ghost and any Clock_Time, Facing is `right` when `ax*wx*cos(a*wx + px)` is positive and `left` when it is negative, and it is a pure function of the Ghost and the Clock_Time.

**Validates: Requirements 15.4**

### Property 10: Hit test with per-ghost radius

For any Ghost and any Shot, the Shot is a Hit exactly when it is inside the Ghost's Alive interval, its fields are finite and the distance to the Ghost's position at the Shot's Clock_Time is at most the Ghost's Hit_Radius; any other Shot is a miss; a Shot inside two Hit_Radius circles is assigned to the nearest Ghost, the lower id on equal distance; and a point that hits a Normal_Ghost of Size_Factor 1.0 at a given distance can miss a Golden_Ghost at the same distance.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5**

### Property 11: First hit wins

For any set of Hits on one Ghost inside a Resolution_Window, the winner is the Hit with the smallest Clock_Time, the lower phone id on equal Clock_Time, regardless of the order in which the Hits arrive; the Ghost is awarded at most once; and Hits that arrive after the window closes or after the award change nothing.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8**

### Property 12: Scoring and counters

For any sequence of awards and accepted Shots, each Phone's Score equals the sum of the points of the Ghosts awarded to it; the sum of all Scores equals the sum of the points of all awarded Ghosts; an award changes the Score of the winning Phone only; every Phone has Hit_Count <= Shot_Count; a new Round sets every Score, Hit_Count and Shot_Count to 0; and a Shot during the countdown or the Results_Period changes no Score, Hit_Count or Shot_Count.

**Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 9.1, 9.5, 9.10**

### Property 13: Scoreboard content and names

For any set of Phones, each Scoreboard row holds the Player_Name, Score, Hit_Count and Shot_Count of its Phone and has the Phone_Colour as its colour; a Phone with no typed name shows `Player N`, where N is the Phone's number; a Phone that leaves has no row; and a Phone that joins again has a Score, Hit_Count and Shot_Count of 0 and the lowest free Phone number.

**Validates: Requirements 10.3, 10.4, 13.13, 13.14**

### Property 14: Round phase and winner

For any Round start `s` and Clock_Time `t`, the phase is a pure function of `(s, t)`: `waiting` with no `s`, `countdown` for the first 3 seconds, `running` for the next `ROUND_SECONDS × 1000` ms, then `results`; after 12000 ms of `results` the next Round starts only with a Phone in the room; for any board, the Round_Winner set is exactly the set of Phones with the highest Score, so it holds every Phone when all Scores are tied at 0 and is empty only when there are no Phones; and a Phone that joins mid-round has a Score of 0 and can shoot.

**Validates: Requirements 9.3, 9.6, 9.7, 9.8, 9.9, 9.10, 9.12, 10.1**

### Property 15: Results summary title

For any Scoreboard, when exactly one Phone has the highest Score (a single Phone alone counts, even at 0), the title is `"<name> wins!"`; when two or more Phones share the highest Score, including every Phone at 0, the title is `"A draw!"`; when there are no Phones, the title is `"Round over"`, and no other Scoreboard gives that title; and the title does not depend on the order of the Scoreboard's rows.

**Validates: Requirements 14.1, 14.2, 14.3, 14.4**

### Property 16: Results summary rows and accuracy

For any Scoreboard, the Results_Summary has one row per Scoreboard row with the same Player_Name and Score and with Ghosts equal to the Hit_Count; for any Phone with Shot_Count above 0, the Accuracy equals the Hit_Count divided by the Shot_Count times 100, rounded to the nearest whole number, with a `%` sign; for any Phone with Shot_Count 0, the Accuracy is `–` (en dash) with no `%` sign; and because Hit_Count <= Shot_Count, a Phone with Shot_Count above 0 has an Accuracy from 0% to 100%.

**Validates: Requirements 14.5, 14.6**

### Property 17: Crosshair over a ghost

For any Crosshair_Point, any set of Ghosts and any Clock_Time, the Crosshair_State is `over` exactly when the point lies at a distance <= Hit_Radius from at least one Alive Ghost's position at that Clock_Time, and `off` when there is no Alive Ghost; for any point between the Hit_Radius of a Golden_Ghost and the Hit_Radius of a Normal_Ghost at the same position, the state is `over` for the Normal_Ghost and `off` for the Golden_Ghost; and a Ghost that has expired or been awarded never makes the state `over`.

**Validates: Requirements 15.6, 6.1, 6.2, 6.3**

### Property 18: Won ghost mark for a phone

For any award and any Phone whose id equals the award's winning phone id, the Won_Ghost_Mark is `+N` with N equal to the Ghost's points (3 for golden, 1 for normal); for any award and any Phone whose id differs from the award's winning phone id, the Won_Ghost_Mark is `stolen!` with the winner's Phone_Colour; and for any single award, exactly one Phone gets `+N` and every other Phone gets `stolen!`.

**Validates: Requirements 15.7, 15.8, 15.9, 10.7**

### Property 19: Banner outcome

For any Phone and any Round_Winner set, the Banner_Outcome is `win` exactly when the Phone is the only Round_Winner; it is `draw` for every Phone when there are two or more Round_Winner, including when every Score is 0; it is `lose` when the Round_Winner set has exactly one Phone and it is not this Phone; with no Phones there is no banner to show; and for any one Round, at most one Phone gets `win`, and a Round with a `win` has no `draw`.

**Validates: Requirements 15.12, 15.13**

### Property 20: Urgent timer

For any Round start and Clock_Time, the Urgent_Timer applies exactly when the phase is `running` and the Time_Left is greater than 0 ms and at most 10000 ms, and it never applies during the countdown or the results, or while more than 10000 ms are left; and the Time_Left, in whole seconds rounded up, is always from 0 to `ROUND_SECONDS`.

**Validates: Requirements 13.5**

### Property 21: Shot effect model

For any resolved Shot that is not awarded, the Shot_Effect is a `miss` at the Shot's aim point in the shooter's Phone_Colour; for any Shot that is awarded, the Shot_Effect is a `hit` at the Ghost's position at the award in the shooter's Phone_Colour with the label "+N <name>"; for any Hit that loses its Resolution_Window, the Shot_Effect is a `miss`; the full-screen flash is set exactly when the Shot_Effect is a `hit` on a Golden_Ghost; and for any Shot_Effect, its age-based progress runs from 0 to 1 and it is never drawn once progress reaches 1.

**Validates: Requirements 13.6, 13.7, 13.8, 13.9, 13.10**

## Testing Strategy

Unit tests (`apps/ghost-duel/app.test.js`, `node:test`, silent) cover examples
and edge cases that a property does not need to repeat:

- The app module passes the library's app contract validation, declares a
  1600 x 900 scene, and lists exactly `clock`, `thumb`, `aim`, `language`, `zoom` and `numbers`
  (Requirements 1.1, 1.2, 1.7).
- Importing `app.js` runs no code beyond defining the module (Requirement 1.4),
  and every pure module runs under Node with no browser globals (Requirement
  1.5).
- A Round start creates exactly four Ghosts (Requirement 4.1).
- `createGame` and `step` wiring: one Shot that hits a lone Ghost is awarded
  after the Resolution_Window, and the matching `award` message shape is
  produced (Requirements 7.1, 7.2).
- The join snapshot contains `phase`, `roundStart`, `aimMode`, `ghosts` and `rows`
  (Requirement 10.5). A phone joining during the Results_Period appears with
  a Score of 0 (Requirement 10.2).
- A round where every player has 0 points shows "A draw!" on the screen and a
  `draw` banner on every phone; when two of three players tie at the top, all
  three phones show `draw`; a lone player at 0 gets "<name> wins!" and a
  `win` banner; a room whose phones all left shows "Round over" and no phone banner
  (Requirements 9.7, 9.8, 14.2 to 14.4, 15.12, 15.13).
- A phone with 0 shots shows `–` as its accuracy, and a phone with shots shows
  a whole-number percentage (Requirement 14.6).
- The Screen_Page never emits a ghost's shape through its drawing, only
  through the `state` and `award` messages, and the Game_Logic exposes no
  "draw ghost" function for the screen to call (Requirement 13.2).
- The **R** and **Enter** keys start a new Round at once in any phase
  (Requirement 9.11), and the **C** key and the two Aim_Mode buttons change
  the broadcast Aim_Mode (Requirement 11.9).
- Through the room (the template's test helpers for the page-test pattern): a
  press on the fire button sends a Shot, and the screen's reply shows up on the
  lens as a Won_Ghost_Mark (Requirements 11.3, 15.7); the fire button sends no Shot
  outside the running phase and shows its notice (Requirement 11.4); a typed name reaches
  the Top_Bar in the Phone_Colour (Requirements 11.6, 13.4); sound stays off
  at setup (Requirement 11.8).
- The lens shows English text for a key with no translation in the picked
  language (Requirement 12.3), and the screen's texts are English (12.4).

Property tests use the template's seeded generator helper (at least 100
iterations each), are tagged with the feature name and property number, and
exercise the pure modules in Components and Interfaces directly, with no DOM,
no network and no real clock. Tag format:
**Feature: ghost-duel, Property N: title**.
