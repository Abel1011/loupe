# Implementation Plan: Ghost Duel

## Overview

Build the Loupe app `apps/ghost-duel/` in plain JavaScript (ES modules, no build step). The game rules go first, as small pure modules that run in Node: `constants.js`, `rng.js`, `ghost.js`, `spawner.js`, `hits.js`, `resolution.js`, `scoring.js`, `scoreboard.js`, `round.js` (with `timeLeftSeconds` and `isUrgent`), `results.js`, `crosshair.js`, `wonmark.js`, `banner.js` and `effects.js`. Then the `game.js` reducer joins them, then the protocol and texts, then `app.js` as a thin shell over the Feature apis, split into screen drawing and phone drawing. The plan ends with a Simulator check through the `loupe-sim` MCP server and a real-phone check with two phones.

The ghosts are drawn only on the phones. The screen is the referee: it keeps the ghosts as data, moves them by the shared clock, resolves the shots and draws the hall with candles, the top bar, the effect of each shot, the countdown, the empty-room text and the results card. It draws no ghost. Each phone draws every live ghost in perspective over a faint blue tint, its own crosshair (red over a ghost), the `+N` or `stolen!` marks, a chip, a white flash and an end banner.

Conventions for every task:
- Apps import only from `lib/index.js` and sibling files. The pure modules import nothing from the library and use no browser globals and no `Math.random`.
- All tests go in `apps/ghost-duel/app.test.js` with `node:test`. They run silently. Property tests use `createRng` and `forAll` from `tests/rng.js` (at least 100 iterations, fixed seed) and are tagged `Feature: ghost-duel, Property N: title`. Property numbers are the 21 properties of `design.md`.
- On this machine, npm runs as `npm.cmd`, and shell output can be lost. Write command output to a file under `.tmp/` and read the file, for example `node --test --test-reporter=spec --test-reporter-destination=.tmp/ghost-duel.txt apps/ghost-duel/app.test.js`. Wait for the file, then read it. Do not rerun a command only because no output came back.
- Do not add dependencies.

## Tasks

- [x] 1. Set up the app folder and shared constants
  - [x] 1.1 Create `apps/ghost-duel/constants.js`, `apps/ghost-duel/rng.js` and the test file
    - `constants.js`: every named constant from the design: `SCENE` (1600 x 900), `HALL` (x 200 to 1400, y 190 to 720), `ROUND_SECONDS` (60), `RESULTS_MS` (12000), `COUNTDOWN_MS` (3000), `RESOLUTION_WINDOW_MS` (150), `RESPAWN_MAX_MS` (1200), `GHOST_COUNT` (4), `URGENT_MS` (10000), lifetime ranges per kind, `GOLDEN_SHARE` (0.22), `AX_MIN/AX_MAX` (80, 280), `AY_MIN/AY_MAX` (40, 150), `WOBBLE_AMPLITUDE` (7), `WOBBLE_RATE` (3.1), `NORMAL_WX/NORMAL_WY` (0.5 to 1.2, 0.6 to 1.4), `GOLDEN_WX/GOLDEN_WY` (1.5 to 2.2, 1.8 to 2.6), `NORMAL_SIZE` (0.85 to 1.15), `GOLDEN_SIZE` (0.62), `BASE_RADIUS` (64), `FADE_SECONDS` (0.6), `NORMAL_POINTS` (1), `GOLDEN_POINTS` (3), and the look constants `EFFECT_MS` (1800), `GOLDEN_FLASH_MS` (500), `FLASH_RGB`, `SHOT_FLASH_MS` (160), `MARK_MS` (1100), the ghost colours, `OVER_COLOR` and `TINT`
    - `rng.js`: seeded mulberry32 with `createSeed(seed)` and `nextFloat(seed) -> [seed, value]`, no `Math.random`
    - Create `apps/ghost-duel/app.test.js` with the `node:test` imports and a first test that `rng.js` returns the same sequence for the same seed and that the constants match the requirements (scene 1600 x 900, Hall bounds, ranges, `URGENT_MS`)
    - _Requirements: 1.5, 1.7, 2.4, 2.6, 2.7, 3.1, 3.2, 4.4, 5.5, 9.3, 9.6, 13.5_

- [x] 2. Implement ghost creation and floating motion
  - [x] 2.1 Create `apps/ghost-duel/ghost.js`
    - `createGhost(id, spawnAt, seed) -> { ghost, seed }`: draw order from the seed: kind (`golden` with probability `GOLDEN_SHARE`), ax, ay, wx and wy in the kind's ranges, phases px and py in [0, 2*PI), size factor (normal 0.85 to 1.15, golden 0.62), lifetime (inclusive range per kind), then the sway centre `cx` in [x0 + ax, x1 - ax] and `cy` in [y0 + ay + 7, y1 - ay - 7] so the whole sway, wobble included, stays inside the Hall
    - `ghostPosition(ghost, t)`: with `a = (t - spawnAt) / 1000`, `x = cx + ax*sin(a*wx + px)` and `y = cy + ay*sin(a*wy + py) + 7*sin(3.1*a + px)`
    - `ghostVelocityX(ghost, t)` (`ax*wx*cos(a*wx + px)`) and `facing(ghost, t)` (`right` when positive or zero, `left` when negative)
    - `fadeAlpha(ghost, t)`: `min(a/0.6, (L - a)/0.6, 1)` clamped to 0 to 1, with L the lifetime in seconds
    - `hitRadius(ghost)` (`BASE_RADIUS * size`), `isAlive(ghost, t, awarded)`, `ghostPoints(ghost)` (3 golden, 1 normal)
    - No velocity vector and no edge reflection. Return a safe value for non-finite inputs and never throw. Nothing here draws: only phones draw ghosts
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 3.1, 3.2, 3.3, 3.4, 4.4, 5.1, 5.3, 5.4, 5.5, 5.6, 15.3, 15.4_

  - [x]* 2.2 Write property test for position at a given age and clock time
    - **Property 1: Position at a given age and clock time**
    - Check the formula for x and y, equality with the position at age `(t - spawn) / 1000`, and equal results for repeated calls
    - **Validates: Requirements 2.1, 2.2, 2.3**

  - [x]* 2.3 Write property test for sway inside the Hall
    - **Property 2: Sway stays inside the Hall**
    - Check ax and ay ranges, and positions over the whole lifetime, including the sway extremes and the 7-unit wobble, against x 200 to 1400 and y 190 to 720
    - **Validates: Requirements 2.4, 2.5**

  - [x]* 2.4 Write property test for speed ranges per kind
    - **Property 3: Speed ranges per kind**
    - Normal: wx 0.5 to 1.2 and wy 0.6 to 1.4. Golden: wx 1.5 to 2.2 and wy 1.8 to 2.6. The lowest golden bounds are greater than the highest normal bounds
    - **Validates: Requirements 2.6, 2.7**

  - [x]* 2.5 Write property test for lifetime per kind and the Alive formula
    - **Property 4: Lifetime per kind**
    - Normal 7000 to 11000 ms, golden 5000 to 7000 ms, inclusive. Include the boundaries `t = spawn` (alive), `t = spawn + lifetime` (expired) and an awarded ghost (not alive)
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4**

  - [x]* 2.6 Write property test for golden share and points
    - **Property 6: Golden share and points**
    - Sample at least 2000 ghosts from varied seeds; the golden share must fall from 18% to 26%. Points are 3 for golden and 1 for normal
    - **Validates: Requirements 5.1, 5.2, 5.6**

  - [x]* 2.7 Write property test for size factor and hit radius
    - **Property 7: Size factor and hit radius**
    - Normal size 0.85 to 1.15, golden size 0.62, `hitRadius = 64 * size`, and every golden radius is smaller than every normal radius
    - **Validates: Requirements 5.3, 5.4, 5.5**

  - [x]* 2.8 Write property test for fade in and out
    - **Property 8: Fade in and out**
    - Alpha is 0 at age 0 and at the end of the lifetime, rises linearly over the first 0.6 s, falls linearly over the last 0.6 s, is 1 in between, and is always from 0 to 1
    - **Validates: Requirements 15.3**

  - [x]* 2.9 Write property test for facing direction
    - **Property 9: Facing direction**
    - `right` when `ax*wx*cos(a*wx + px)` is positive, `left` when negative, and the same result for the same ghost and time
    - **Validates: Requirements 15.4**

- [x] 3. Implement the spawner
  - [x] 3.1 Create `apps/ghost-duel/spawner.js`
    - `initialGhosts(seed, roundStart) -> { ghosts, seed }` with `GHOST_COUNT` ghosts spawning at `roundStart + COUNTDOWN_MS`
    - `nextRespawnAt(seed, eventAt) -> [seed, spawnAt]` with an offset from 0 to `RESPAWN_MAX_MS`
    - A pure `applyRespawns(state, events)` that creates one scheduled replacement per expiry or award, so alive plus scheduled stays at `GHOST_COUNT`
    - _Requirements: 2.8, 4.1, 4.2, 4.3, 4.4_

  - [x]* 3.2 Write property test for respawn and always four ghosts
    - **Property 5: Respawn and always four ghosts**
    - Apply random sequences of expiries and awards: alive plus scheduled is 4, each replacement spawns 0 to 1200 ms after its event, and the same seed gives the same ghosts, phases included
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4**

- [x] 4. Implement the hit test
  - [x] 4.1 Create `apps/ghost-duel/hits.js`
    - `classifyShot(shot, ghosts, awarded) -> { ghostId } | null`: a ghost qualifies when it is Alive at `shot.at` and the distance from the shot's point to `ghostPosition(ghost, shot.at)` is at most `hitRadius(ghost)`; pick the nearest centre, the lower id on equal distance
    - Return `null` when `x`, `y` or `at` is not a finite number
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5_

  - [x]* 4.2 Write property test for the hit test with per-ghost radius
    - **Property 10: Hit test with per-ghost radius**
    - Include points exactly on the circle edge, shots before spawn and at `spawn + lifetime`, non-finite fields (`NaN`, `Infinity`, `undefined`, strings), overlapping circles with equal and unequal distances, and a point that hits a size 1.0 normal ghost but misses a golden ghost at the same distance
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5**

- [x] 5. Implement first-hit-wins resolution
  - [x] 5.1 Create `apps/ghost-duel/resolution.js`
    - `addPendingHit(pending, ghostId, hit, awarded, now)`: ignore hits on awarded ghosts and hits that arrive after the window of their ghost closed; open a window of `RESOLUTION_WINDOW_MS` at the first hit; order only by the Clock_Time inside the shot, never by arrival
    - `closeExpiredWindows(pending, now) -> { pending, awards, losers }`: award each ghost once to the earliest `at`, and to the lower phone id on equal `at`; pending hits keep `{ phoneId, at, x, y }`; `losers` lists every other hit of a closed window (`{ ghostId, phoneId, at, x, y }`) so the screen can draw a `miss` ring at its aim point
    - Pure and immutable: return new maps, never change the input
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 13.10_

  - [x]* 5.2 Write property test for first hit wins
    - **Property 11: First hit wins**
    - Shuffle the same hits with `createRng` and check the winner does not change; also check ties on `at`, one award per ghost, late hits and hits after the award
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8**

- [x] 6. Implement scoring and counters
  - [x] 6.1 Create `apps/ghost-duel/scoring.js`
    - `createBoard`, `ensurePhone` (0/0/0 for a new phone), `recordShot(board, phoneId, isHit)` (shots + 1, hits + 1 on a hit), `applyAward(board, phoneId, points)` (winner only), `removePhone(board, phoneId)` (the entry is gone), `resetBoard` (same phone ids at 0/0/0), `totalScore`
    - Functions return new maps and never add a hit without a shot
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 9.1_

  - [x]* 6.2 Write property test for scoring and counters
    - **Property 12: Scoring and counters** (board part)
    - Random sequences of awards and shots: each score is the sum of its awarded points, the sum of scores equals the sum of awarded points, an award changes only the winner, `hits <= shots`, an unseen phone reports 0, and `resetBoard` sets every score, hit count and shot count to 0
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 9.1**

- [x] 7. Implement the scoreboard rows
  - [x] 7.1 Create `apps/ghost-duel/scoreboard.js`
    - `playerName(names, phoneId, number)`: the typed name trimmed and cut to a short maximum, or `Player N` when empty or missing
    - `scoreboardRows(board, names, numbers, colorOf) -> [{ phoneId, name, color, score, hits, shots }]`, one row per phone, `color` from `colorOf(phoneId)` (the Phone_Colour)
    - Rows hold no language-dependent text; the screen draws them in English
    - _Requirements: 12.4, 13.13, 13.14_

  - [x]* 7.2 Write property test for scoreboard content and names
    - **Property 13: Scoreboard content and names** (rows part)
    - Each row holds the name, score, hits, shots and the Phone_Colour of its phone; a phone with no typed name (or a blank one) shows `Player N` with its own number
    - **Validates: Requirements 13.13, 13.14**

- [x] 8. Implement round phase, winners and the timer
  - [x] 8.1 Create `apps/ghost-duel/round.js`
    - `roundPhase(roundStart, now)`: `waiting` when `roundStart` is null, `countdown` for the first `COUNTDOWN_MS`, `running` for the next `ROUND_SECONDS * 1000` ms, then `results` until the next round starts
    - `timeLeftMs(roundStart, now)` (never negative) and `timeLeftSeconds(roundStart, now)` (whole seconds left in the running round, rounded up, from 0 to `ROUND_SECONDS`)
    - `isUrgent(roundStart, now)`: true exactly when the phase is `running` and `0 < timeLeftMs <= URGENT_MS`
    - `roundWinners(board)` (all phones with the highest score: one id for a single top scorer, a lone phone counting even at 0; every tied id otherwise, including all phones at 0; empty only when the board has no phones)
    - _Requirements: 9.3, 9.6, 9.7, 9.8, 9.9, 9.10, 9.12, 13.5_

  - [x]* 8.2 Write property test for round phase and winner
    - **Property 14: Round phase and winner** (phase and winner part)
    - Phase is `waiting` with no `s`, and otherwise a pure function of `(s, t)` with boundaries at 3000 ms, at `3000 + ROUND_SECONDS * 1000` and at the end of the results period; winners are exactly the top scorers: one id for a single top scorer (a lone phone at 0 included), every phone when all are tied at 0, and an empty set only when there are no phones
    - **Validates: Requirements 9.3, 9.6, 9.7, 9.8, 9.9, 9.10, 9.12**

  - [x]* 8.3 Write property test for the urgent timer
    - **Property 20: Urgent timer**
    - `isUrgent` is true exactly when the phase is `running` and the time left is above 0 ms and at most 10000 ms; it is false in the countdown, in the results and while more than 10000 ms are left; check the boundaries 10000 ms and 0 ms left; `timeLeftSeconds` is always from 0 to `ROUND_SECONDS` and equals the time left in seconds rounded up
    - **Validates: Requirements 13.5**

- [x] 9. Implement the results summary
  - [x] 9.1 Create `apps/ghost-duel/results.js`
    - `accuracy(hits, shots)`: `${round(100 * hits / shots)}%` (whole-number percentage) when shots is above 0, and the en dash `–` (no `%` sign) when shots is 0
    - `resultsSummary(rows, winners) -> { title, rows }`: title `"<name> wins!"` when `winners` has exactly one id (a lone player counts, even at 0), `"A draw!"` when it has two or more (tied top scorers, including everyone at 0), and `"Round over"` only when `winners` is empty, that is, the room has no players; each summary row is `{ name, color, ghosts: hits, accuracy, score }` in the order of `rows`; the title does not depend on row order
    - _Requirements: 9.8, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6_

  - [x]* 9.2 Write property test for the results summary title
    - **Property 15: Results summary title**
    - Exactly one top score gives `"<name> wins!"` with that name, including a lone player at 0; two or more tied top scores give `"A draw!"`, including everyone at 0; no players gives `"Round over"`, and no other board gives that title; the title is the same for any order of the rows
    - **Validates: Requirements 14.1, 14.2, 14.3, 14.4**

  - [x]* 9.3 Write property test for results rows and accuracy
    - **Property 16: Results summary rows and accuracy**
    - One summary row per scoreboard row with the same name and score and `ghosts` equal to the hit count; accuracy is `round(100 * hits / shots)` with a `%` sign when shots is above 0 (always from 0% to 100% since hits <= shots), and is the en dash `–` with no `%` sign when shots is 0
    - **Validates: Requirements 14.5, 14.6**

- [x] 10. Implement the crosshair state
  - [x] 10.1 Create `apps/ghost-duel/crosshair.js`
    - `crosshairState(point, ghosts, awarded, now) -> 'over' | 'off'`: `over` exactly when the point lies at a distance of at most `hitRadius(ghost)` from the position at `now` of at least one ghost that `isAlive` at `now`; non-finite points give `off`
    - _Requirements: 6.1, 6.2, 6.3, 15.6_

  - [x]* 10.2 Write property test for the crosshair over a ghost
    - **Property 17: Crosshair over a ghost**
    - `over` exactly when the point is inside at least one alive ghost's hit circle; `off` with no alive ghost; a point between the golden and the normal radius at the same position gives `over` for the normal ghost and `off` for the golden one; an expired or awarded ghost never gives `over`
    - **Validates: Requirements 15.6, 6.1, 6.2, 6.3**

- [x] 11. Implement the won ghost mark
  - [x] 11.1 Create `apps/ghost-duel/wonmark.js`
    - `wonGhostMark(award, phoneId, colorOf) -> { kind: '+N' | 'stolen', points, color }`: `+N` with the ghost's points when `award.phoneId === phoneId`, otherwise `stolen` with `colorOf(award.phoneId)`
    - _Requirements: 10.7, 15.7, 15.8, 15.9_

  - [x]* 11.2 Write property test for the won ghost mark
    - **Property 18: Won ghost mark for a phone**
    - The winner gets `+N` with N equal to the ghost's points (3 or 1); every other phone gets `stolen` with the winner's Phone_Colour; for one award exactly one phone gets `+N`
    - **Validates: Requirements 15.7, 15.8, 15.9, 10.7**

- [x] 12. Implement the banner outcome
  - [x] 12.1 Create `apps/ghost-duel/banner.js`
    - `bannerOutcome(phoneId, winners) -> 'win' | 'draw' | 'lose' | null`: `draw` for every phone when `winners` has two or more ids (including everyone tied at 0); `win` when `winners` has exactly one id and it is `phoneId` (a lone player wins, even at 0); `lose` when `winners` has exactly one id and it is not `phoneId`; `null` when `winners` is empty (no players), so no banner is shown
    - _Requirements: 15.12, 15.13_

  - [x]* 12.2 Write property test for the banner outcome
    - **Property 19: Banner outcome**
    - `win` exactly when the phone is the only winner (a lone phone at 0 included); `draw` exactly when the phone is one of two or more tied winners (everyone at 0 included); `lose` when the set is non-empty and does not contain the phone; `null` for an empty winner set (no banner); across the phones of one round at most one `win`, and a round with a `win` has no `draw`
    - **Validates: Requirements 15.12, 15.13**

- [x] 13. Implement the shot effect model
  - [x] 13.1 Create `apps/ghost-duel/effects.js`
    - `shotEffect(kind, at, x, y, color, extra) -> { kind, at, x, y, color, points?, name?, golden? }` for a `miss` ring at the aim point or a `hit` burst at the awarded ghost's position with `points` and `name` for the "+N <name>" label; `golden` is true exactly for a `hit` on a golden ghost
    - `effectProgress(effect, now)`: age divided by `EFFECT_MS`, clamped to 0 to 1; `isEffectDone(effect, now)` is true once the progress reaches 1
    - _Requirements: 13.6, 13.7, 13.8, 13.9, 13.10_

  - [x]* 13.2 Write property test for the shot effect model
    - **Property 21: Shot effect model** (effects part)
    - A `miss` carries the aim point and the shooter's colour; a `hit` carries the ghost's position, the shooter's colour, the points and the name for "+N <name>"; `golden` is set exactly for a `hit` on a golden ghost; progress runs from 0 to 1 with age and `isEffectDone` is true exactly from progress 1
    - **Validates: Requirements 13.6, 13.7, 13.8, 13.9, 13.10**

- [x] 14. Checkpoint - Pure rule modules
  - Run `apps/ghost-duel/app.test.js` with output written to `.tmp/ghost-duel.txt`, then read the file.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 15. Implement the game reducer
  - [x] 15.1 Create `apps/ghost-duel/game.js`
    - `createGame(seed, now)` with four ghosts, an empty `effects` list and `aimMode` set to `aim`, and `step(state, event)` for `tick`, `shot`, `join`, `leave`, `name`, `restart` and `aimMode` events
    - `tick`: close expired resolution windows, apply awards to the board, push a `hit` effect per award (at the ghost's position, with points, winner name and `golden`) and a `miss` effect per losing pending hit, respawn expired or awarded ghosts while more than 2500 ms of the round are left, drop effects that are done, and start the next round when the results period has lasted `RESULTS_MS` and the board has a phone (reset the board, create four ghosts); the winners and the results card are read live from the board
    - `shot`: ignored outside the `running` phase; otherwise count it with `recordShot` and classify it with `classifyShot`; a miss pushes a `miss` effect at once; a hit is buffered with `addPendingHit` and resolved on a later `tick`
    - `join`: board entry 0/0/0 with the lowest phone number no phone in the room uses, and in `waiting` (or in `results` past `RESULTS_MS`) start a round; `leave`: remove the entry with `removePhone`; `name`: store the typed name
    - `restart`: in any phase, start a new round at once; `aimMode`: set `aim` or `arrows`, ignored for a bad value
    - `snapshot(state) -> { phase, roundStart, aimMode, ghosts, rows }`; each award also carries the ghost's `x` and `y` at the award
    - `step` never throws, never reads a clock, the network or `Math.random`, and a malformed event is a no-op
    - _Requirements: 4.1, 4.3, 4.5, 7.1, 7.2, 8.1, 8.6, 8.7, 9.1, 9.3, 9.5, 9.6, 9.10, 9.11, 9.12, 10.1, 10.2, 10.3, 10.4, 10.5, 10.7, 11.9, 13.3, 13.6, 13.10, 14.1_

  - [x]* 15.2 Write property test for shots outside the running phase and the new-round reset
    - **Property 12: Scoring and counters** (game part)
    - Drive `step` with random ticks, shots, awards and round changes: a shot in the countdown or the results period changes no score, hit count or shot count; a new round sets every score, hit count and shot count to 0; `hits <= shots` after every event; four ghosts alive or scheduled after every event while more than 2500 ms of the round are left, and no new ghost after that
    - **Validates: Requirements 4.3, 4.5, 8.8, 9.1, 9.5, 9.10**

  - [x]* 15.3 Write property test for leaving, joining again and mid-round join
    - **Property 13: Scoreboard content and names** (leave part) and **Property 14: Round phase and winner** (join part)
    - A phone that leaves has no row; a phone that joins again starts at 0/0/0 with the lowest free number; a phone that joins mid-round has score 0 and its shot is accepted; the first phone to join a waiting game starts the countdown
    - **Validates: Requirements 9.12, 10.1, 10.3, 10.4**

  - [x]* 15.4 Write property test for effects produced by the reducer
    - **Property 21: Shot effect model** (game part)
    - After random shots on random ghosts: a shot that is not a hit gives a `miss` at the aim point in the shooter's colour; an awarded hit gives a `hit` at the ghost's position with the points and the winner's name; a hit that loses its resolution window gives a `miss`; `golden` is set exactly for a golden ghost; no effect is kept once its progress reaches 1
    - **Validates: Requirements 13.6, 13.7, 13.8, 13.9, 13.10**

  - [x]* 15.5 Write unit tests for the game wiring and the join snapshot
    - One shot on a lone ghost is awarded after the resolution window and the score equals the ghost's points
    - A new round starts with four ghosts and every score at 0
    - A phone joining during the results period appears in the snapshot with 0
    - The snapshot has `phase`, `roundStart`, `aimMode`, `ghosts` and `rows`, and an award carries `x` and `y`
    - A `restart` event during the results period starts the next round at once, and is ignored in the other phases
    - An `aimMode` event changes the aim mode to `arrows` and back, and ignores a bad value
    - A round where two or more phones all stay at 0 gives the title "A draw!" and a `draw` outcome for each of them; a lone phone at 0 gives "<name> wins!" and `win`; a room with no phones gives "Round over" and a `null` outcome (no banner)
    - A phone with 0 shots has the accuracy `–` in the summary row, and a phone with shots has a whole-number percentage
    - _Requirements: 4.1, 7.1, 7.2, 9.1, 9.7, 9.8, 9.11, 10.2, 10.5, 10.7, 11.9, 14.2, 14.3, 14.4, 14.6, 15.12, 15.13_

- [x] 16. Implement protocol and texts
  - [x] 16.1 Create `apps/ghost-duel/protocol.js`
    - Message shapes on the app's own channel `ghost-duel`: `shot` (`x`, `y`, `at`), `name`, `state` (`phase`, `roundStart`, `now`, `aimMode`, ghosts with their sway parameters, rows, winners) and `award` (`ghostId`, `phoneId`, `points`, `x`, `y`)
    - `parseShot`, `parseName`, `parseState`, `parseAward` return `null` on anything malformed (including a bad `aimMode` or a non-finite `x` or `y` in an award), following `parseRequest` and `parseReply` in `lib/core/features/clock/index.js`
    - _Requirements: 1.6, 6.5, 10.5, 10.6, 10.7, 11.3, 11.6, 11.9_

  - [x] 16.2 Create `apps/ghost-duel/i18n.js`
    - `TEXTS` with every key the lens shows (fire, name field, `+N`, stolen, You win!, You lose, A draw!, and the rest) and an `en` entry for each, plus Spanish
    - `text(key, code)` falls back to English when the code or key has no translation. The screen does not use `text`; its texts are written in English
    - _Requirements: 12.1, 12.2, 12.3, 12.4_

  - [x]* 16.3 Write unit tests for the protocol and the phone texts
    - Each parser accepts its valid message and returns `null` for malformed ones: missing fields, `NaN`, wrong types, an `award` without `x` or `y`, a `state` with a bad `aimMode`
    - A key with a translation shows it for the picked code; a missing code or key shows the English text; every key has an `en` entry
    - _Requirements: 6.5, 10.7, 11.9, 12.2, 12.3_

- [x] 17. Implement the app module
  - [x] 17.1 Create `apps/ghost-duel/app.js` with the screen drawing
    - Default export with `id: 'ghost-duel'`, `scene: { width: 1600, height: 900 }`, `features` set to exactly `clock`, `thumb`, `aim` (options `mode: 'phone'`, `modes: ['phone']`, `crosshair: false`), `language`, `zoom` and `numbers`, and `screen`, `lens`; importing it starts no work
    - `screen.setup`: `createGame` with the shared clock time. `screen.draw`: `step` with a `tick` at `clock.now()`, then draw, in this order and with no ghost at all:
      - the dark hall with candles
      - the top bar: title, the two aim mode buttons (Aim and Arrows, the active one marked), the time left in the middle from `timeLeftSeconds` (red when `isUrgent`), and each row's name and points in its Phone_Colour (from `scoreboardRows`)
      - every current shot effect with `effectProgress`: a growing, fading ring for a `miss`; a burst with "+N <name>" rising above it for a `hit`; a brief full-screen flash in `FLASH_COLOR` when the `hit` is golden
      - during the countdown: 3, 2, 1, GO! and the line "The ghosts only show up on your phone"
      - with no phones joined: "Scan the code to join the duel"
      - during the results period: the results card from `resultsSummary` with the title, a table (player, ghosts, accuracy, points) and "Next round in a few seconds · R to start now"
    - Draw every item with the exact values of Requirement 17: the hall painting once per scale and the live flames (17.1 to 17.6), the golden flash and the effects (17.7, 17.8), the top bar, the aim mode buttons with the "C" hint, the players from the right edge, the timer and the join line (17.9 to 17.12), the countdown (17.13) and the results card (17.14)
    - The two aim mode buttons (click) and the **C** key dispatch an `aimMode` event; the **R** and **Enter** keys dispatch `restart` in any phase. Key and click handlers are added on the first screen draw (the screen api has no window; the canvas gives it), never at import time
    - Screen texts are English. Never turn sound on
    - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 17.9, 17.10, 17.11, 17.12, 17.13, 17.14, 1.1, 1.2, 1.3, 1.4, 1.7, 9.2, 9.4, 9.11, 11.9, 12.4, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 13.11, 13.12, 13.13, 14.7_

  - [x] 17.2 Add the screen's room handling to `apps/ghost-duel/app.js`
    - `screen.onMessage`: `parseShot` then a `shot` event, `parseName` then a `name` event; ignore malformed messages
    - `screen.onJoin`: `step` with `join`, then `sendToPhone` with the snapshot (phase, round start, aim mode, live ghosts with their data, scores). `screen.onLeave`: `step` with `leave`
    - Broadcast `state` with `sendToAll` (ghost data, rows, winners, `aimMode`) and send one `award` message per new award with the ghost id, the winning phone id, the points and the ghost's position (`x`, `y`). The ghosts travel only as data: the screen never draws them
    - _Requirements: 1.6, 7.1, 10.2, 10.5, 10.6, 10.7, 11.9, 13.3_

  - [x] 17.3 Add the phone setup, fire button and message handling to `apps/ghost-duel/app.js`
    - `lens.setup`: the crosshair from the `aim` Feature drawn on that phone only, set to the Aim_Mode from the last `state` (the centre of the phone's view in Aim mode, glued to the screen and moved by the pad in Arrows mode); the fire button placed through `buttonSlot` (`thumb` layout); the language code from the `language` Feature; and a tap on the chip that asks for the name (`prompt`) and sends `{ type: 'name', name }`
    - Fire button: big, labelled "SHOOT" in #ff5a5a. Send `{ type: 'shot', x, y, at }` with the crosshair's scene point and `clock.now()`, start the white flash and play the shot sound. Outside `running` send nothing and show "Wait for GO!" in the countdown or "The round is not on" otherwise (1 s); in Aim mode with no screen point send nothing and show "Point at the screen to aim" (1.2 s)
    - Show "GO! Shoot the ghosts" (1.2 s) when the round starts running, and the aim mode notice of Requirement 18.8 (2.2 s) when the mode changes
    - `lens.onMessage`: keep the last `state` (phase, round start, aim mode, ghosts, rows, winners); on an `award` compute `wonGhostMark` for this phone, keep it at the award's `x` and `y` for a short time, and when this phone won it vibrate once and play a sound once (sound stays off until the player turns it on)
    - Read no camera frames and send none
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.10, 11.11, 12.1, 12.2, 12.3, 15.8, 18.8, 18.9, 18.10_

  - [x] 17.4 Add the phone drawing to `apps/ghost-duel/app.js`
    - `lens.draw`: draw, in this order, in scene coordinates so the library puts them in perspective:
      - the faint Blue_Tint over the screen area
      - every ghost that `isAlive` at `clock.now()`, at `ghostPosition`, scaled by its size, with `globalAlpha` from `fadeAlpha`, mirrored by `facing`; a golden ghost is smaller, gold and has a small crown
      - its own crosshair only, red while `crosshairState(...)` is `over`
      - the active won ghost mark at the ghost's spot: `+N` for the phone's own win, `stolen!` in the winner's Phone_Colour otherwise
      - the chip at the top with the Phone_Colour, the name, the points and the time: "0:SS" while running, "starts in N" in the countdown
      - a short white flash after each shot
      - during the results period, the end banner from `bannerOutcome` ("You win!", "You lose" or "A draw!") with the scores; no banner when `bannerOutcome` returns `null` (no players); "Waiting for the round…" while no round has started
    - Use the exact look of Requirement 18: the tint (18.1), the ghost shape and colours (18.2), the marks (18.3), the crosshair colours and the Arrows crosshair (18.4), the flash (18.5), the chip (18.6) and the banner (18.7)
    - All phone texts go through `text(key, code)`; the crosshair, marks and ghosts are never drawn by the screen
    - _Requirements: 11.5, 12.2, 12.3, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 15.12, 15.13, 15.14, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7_

  - [x]* 17.5 Write unit tests for the app contract, purity and the screen
    - The module passes `validateApp` from `lib/index.js`, declares a 1600 x 900 scene and lists exactly `clock`, `thumb`, `aim`, `language`, `zoom` and `numbers`
    - Importing `app.js` has no side effects, and every pure module runs with `globalThis.window` undefined
    - `app.js` imports only `lib/index.js` and sibling files
    - Every pure module exports the named functions of Requirement 16.1 (position, creation, respawn, hit test, resolution, scoring, fade, facing, round phase, results summary, accuracy, crosshair state, won ghost mark, banner outcome, urgent timer, shot effect)
    - Run `screen.draw` with a recording drawing context while four ghosts are alive: the recorded calls hold the hall, the top bar and the effects but no ghost shape and no crown, in every phase
    - The screen draws the countdown text and the line "The ghosts only show up on your phone", "Scan the code to join the duel" with no phones, and the results card with title, table and "Next round in a few seconds · R to start now"
    - The top bar draws the time left in red in the last 10 seconds only; the **R** and **Enter** keys start a new round in any phase, and the **C** key and the two buttons change the aim mode
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.7, 9.11, 11.9, 13.2, 13.5, 13.11, 13.12, 14.7, 16.1, 16.3, 16.4_

  - [x]* 17.6 Write page tests through the room
    - Use `startTestServer`, `startScreen` and `startLens` from `tests/helpers.js`
    - A press on the fire button sends a shot, and the lens shows `+N` when its shot wins and `stolen!` on the other phone's lens
    - Two phones shoot the same ghost with out-of-order arrival: the earlier clock time wins, and the other lens shows `stolen!` in the winner's colour
    - A winning shot draws a hit burst on the screen and a missed shot draws a ring, each in the shooter's colour; a golden hit also draws the full-screen flash
    - The fire button sends no shot during the countdown or the results period and shows "Wait for GO!" or "The round is not on"
    - A name typed on a phone reaches the top bar in the Phone_Colour; a phone with no name shows `Player N`
    - A phone that joins mid-round gets the snapshot and can shoot; one that leaves loses its row, and when it joins again it starts at 0
    - At the end of a round every lens shows the banner `win`, `lose` or `draw` with the scores, and the screen shows the results card with the accuracy of each phone: `–` for a phone with 0 shots and a whole-number percentage otherwise
    - A round where every phone stays at 0 shows "A draw!" on the results card and the banner "A draw!" on every lens; a lone phone at 0 shows "<name> wins!" and "You win!"; a room whose phones all left shows "Round over" on the screen; when two of three phones tie at the top, all three lenses show "A draw!"
    - The screen's texts are English, and a lens text with no translation shows English
    - Sound stays off after setup, and no output beyond the test report
    - _Requirements: 7.2, 7.8, 10.1, 10.4, 10.5, 11.3, 11.4, 11.5, 11.6, 11.8, 12.3, 12.4, 13.4, 13.6, 13.8, 13.9, 13.10, 13.13, 14.2, 14.3, 14.4, 14.6, 14.7, 15.7, 15.8, 15.9, 15.12, 15.13, 16.5_

- [x] 18. Checkpoint - All automated tests
  - Run the app tests, then `npm.cmd test`, each with output written to a file under `.tmp/`, and read the files.
  - Ensure all tests pass, ask the user if questions arise.

- [x] 19. Check the app in the Simulator with @loupe-sim
  - [x] 19.1 Run Ghost Duel in the Simulator through the `loupe-sim` MCP server
    - The simulated camera does not paint the app's scene, so judge the game through `status` and the Feature snapshots, never through pictures. Tracking and touch are real; the app's drawing is not seen
    - `open_app` for `apps/ghost-duel/app.js` with two simulated phones; confirm `clock`, `thumb`, `aim`, `language`, `zoom` and `numbers` report `ok` on the screen and on each phone, both phones track the screen, `status` shows no console errors, and `aimPoint()` and `language()` appear in the Feature snapshots
    - The screen never draws a ghost: the screen's state in `status` holds four ghosts as data (spawn time, kind, sway parameters) (that the screen draws no ghost shape is checked by the recording-context test in 17.5, since the simulated camera does not paint the scene); the ghosts' positions are read only from the phones' snapshots at several clock times with `run_frames`, where they change smoothly, follow the sway formula, stay in the Hall (x 200 to 1400, y 190 to 720), do not move in a straight line and do not bounce
    - Fading and golden: a ghost's alpha is 0 at spawn, reaches 1 after 0.6 s and falls to 0 over its last 0.6 s; a golden ghost is smaller and sways faster than a normal one
    - Crosshair: `set_pose` and `run_frames` bring each phone's crosshair onto a ghost; the phone's snapshot reports the crosshair state `over` while it is inside the hit radius (64 times the size factor) and `off` outside, and each phone reports only its own crosshair
    - Shot effects state: `tap` the fire button on a phone over a ghost and check in `status` that the screen received the `shot` message, sent an `award` with `x` and `y`, added a `hit` effect in the winner's colour with "+N <name>" (and the flash for a golden ghost), raised the winner's score by 1 or 3, and that a replacement keeps four ghosts alive; `tap` on empty space adds a `miss` ring effect and raises only that phone's shots; effects disappear from the state after their duration
    - The phone that won reports `+N`, the other phone reports `stolen!` in the winner's colour; fire both phones on the same ghost in the same frame and check that only one gets the award and the other gets a `miss` effect
    - Scoreboard: one row per phone with its typed name (or `Player 1` and `Player 2`), its Phone_Colour, points, hits and shots
    - Screen texts through the screen's state: during the first 3 seconds the countdown 3, 2, 1, GO! and "The ghosts only show up on your phone"; with no phones joined "Scan the code to join the duel"; in the last 10 seconds the time left is flagged urgent (red), and not before
    - Aim mode: the **C** key or a button on the screen changes the aim mode, and both phones report the new mode
    - Round end: `run_frames` past the round length; the screen's state shows the results card with the title (`"<name> wins!"` when exactly one player has the most points, a lone player counting even at 0; `"A draw!"` when top players are tied, including everyone at 0; `"Round over"` only when the room has no players), a row per phone with ghosts, accuracy (a whole-number percentage, or `–` for a phone with 0 shots) and points, and the line "Next round in a few seconds · R to start now"; each phone's banner outcome is `win`, `lose` or `draw` by the same rule, and `null` (no banner) for a room where no phone has joined.
    - Expected texts: with both phones at 0 the title is "A draw!" and both banners are `draw`; a player who fired 0 shots shows `–` as accuracy; when both phones leave during a round, the title at the round end is "Round over", no phone banner exists and the card stays until a phone joins; taps on fire send no shot in the results period; the **R** key starts a new round at once, and the next round starts with every row at 0, 0 and 0
    - Fix any defect found in the app and rerun the check. Finish with `close_app`
    - _Requirements: 1.1, 1.2, 2.2, 2.5, 4.1, 4.3, 5.5, 7.2, 8.1, 8.6, 8.7, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.11, 10.5, 10.7, 11.1, 11.3, 11.4, 11.5, 11.9, 13.2, 13.4, 13.5, 13.6, 13.8, 13.9, 13.10, 13.11, 13.12, 14.2, 14.3, 14.4, 14.6, 14.7, 15.6, 15.7, 15.8, 15.9, 15.12, 15.13_

- [ ] 20. Check the app on two real phones
  - [x] 20.1 Make the app reachable for the phone check
    - If `tests/manual.html` lists apps, add a link to Ghost Duel the same way as the others; otherwise note in the task result the URL to open (`npm.cmd start`, then the screen page with `?app=ghost-duel` as the other apps do)
    - _Requirements: 1.1, 16.2_

  - [ ] 20.2 Manual check with two Android phones in Chrome (done by the user)
    - Start the server with `npm.cmd start` and open the screen page on a laptop or TV; join with both phones by the QR code
    - Check: the screen shows no ghost at any time. It shows the dark hall with candles, the top bar with the title, the Aim and Arrows buttons, the time left and one entry per phone (typed name or `Player N`, in the phone's colour, with its points); the **C** key and the buttons switch the aim mode on both phones; with no phones joined it reads "Scan the code to join the duel"
    - Check: during the countdown the screen shows 3, 2, 1, GO! and "The ghosts only show up on your phone"; the time turns red in the last 10 seconds
    - Check: both phones show the ghosts in perspective over a faint blue tint, glued to the screen; four ghosts at all times, floating and swaying smoothly, fading in and out and facing the way they move; they look the same on both phones; a golden ghost is smaller, gold with a crown and worth 3
    - Check: each phone sees only its own crosshair, and it turns red over a ghost; the SHOOT button is under the thumb and, in the countdown or the results period, sends nothing and shows "Wait for GO!" or "The round is not on"; a white flash shows on each shot
    - Check: both phones shoot the same ghost together and only the earlier shot wins; the winner sees `+N` and feels a vibration (and hears a sound when turned on), the other sees `stolen!` in the winner's colour
    - Check: on the screen a miss shows a growing ring and a hit shows a burst with "+N <name>" in the shooter's colour, and a golden hit flashes the whole screen
    - Check: the round ends, the screen shows the results card with the title, the table (player, ghosts, accuracy, points) and "Next round in a few seconds · R to start now"; the **R** key starts the next round at once; each phone shows the banner "You win!", "You lose" or "A draw!" with the scores, by the same rule as the title (one top player wins, tied top players draw, everyone at 0 is "A draw!"), with "A draw!" on every phone when the top is tied; the next round starts with every score at 0; a phone that closes the page loses its row and starts at 0 when it joins again
    - Check: pick another language on one phone and see its texts change while the screen stays in English; sound stays off until turned on
    - _Requirements: 2.3, 4.3, 5.4, 7.2, 9.4, 9.6, 9.11, 10.4, 11.1, 11.2, 11.4, 11.5, 11.6, 11.8, 11.9, 12.1, 12.2, 12.4, 13.2, 13.4, 13.5, 13.6, 13.8, 13.9, 13.11, 13.12, 13.13, 14.2, 14.3, 14.4, 14.6, 14.7, 15.1, 15.2, 15.5, 15.6, 15.7, 15.8, 15.9, 15.11, 15.12, 15.13_

- [ ] 21. Final checkpoint - Ensure all tests pass
  - Run `npm.cmd test` with output written to a file under `.tmp/` and read it.
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster first version.
- Each task references specific requirements for traceability. Properties are numbered as in `design.md` (21 properties). Properties 12, 13, 14 and 21 each have a module part and a game part.
- All tests share one file, `apps/ghost-duel/app.test.js`, so the test tasks are placed in separate waves. `app.js` is written by tasks 17.1 to 17.4 in separate waves for the same reason.
- Task 20.2 needs real phones and is done by the user. Tasks 19.1 and 20.2 are checks the user asked for, in addition to the automated tests.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "5.1", "6.1", "7.1", "8.1", "9.1", "11.1", "12.1", "13.1", "16.1", "16.2"] },
    { "id": 2, "tasks": ["3.1", "4.1", "10.1", "2.2"] },
    { "id": 3, "tasks": ["2.3"] },
    { "id": 4, "tasks": ["2.4"] },
    { "id": 5, "tasks": ["2.5"] },
    { "id": 6, "tasks": ["2.6"] },
    { "id": 7, "tasks": ["2.7"] },
    { "id": 8, "tasks": ["2.8"] },
    { "id": 9, "tasks": ["2.9"] },
    { "id": 10, "tasks": ["3.2"] },
    { "id": 11, "tasks": ["4.2"] },
    { "id": 12, "tasks": ["5.2"] },
    { "id": 13, "tasks": ["6.2"] },
    { "id": 14, "tasks": ["7.2"] },
    { "id": 15, "tasks": ["8.2"] },
    { "id": 16, "tasks": ["8.3"] },
    { "id": 17, "tasks": ["9.2"] },
    { "id": 18, "tasks": ["9.3"] },
    { "id": 19, "tasks": ["10.2"] },
    { "id": 20, "tasks": ["11.2"] },
    { "id": 21, "tasks": ["12.2"] },
    { "id": 22, "tasks": ["13.2"] },
    { "id": 23, "tasks": ["16.3"] },
    { "id": 24, "tasks": ["14"] },
    { "id": 25, "tasks": ["15.1"] },
    { "id": 26, "tasks": ["15.2", "17.1"] },
    { "id": 27, "tasks": ["15.3", "17.2"] },
    { "id": 28, "tasks": ["15.4", "17.3"] },
    { "id": 29, "tasks": ["15.5", "17.4"] },
    { "id": 30, "tasks": ["17.5"] },
    { "id": 31, "tasks": ["17.6"] },
    { "id": 32, "tasks": ["18"] },
    { "id": 33, "tasks": ["19.1"] },
    { "id": 34, "tasks": ["20.1"] },
    { "id": 35, "tasks": ["20.2"] },
    { "id": 36, "tasks": ["21"] }
  ]
}
```
