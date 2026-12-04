# Implementation Plan

All tasks are done. No task is open. Both fixes landed in commit 70f2fac.

- [x] 1. Fix faint markers lost at normal distance
  - [x] 1.1 Take the faint colours from `screen.background`
    - `colorsFromBackground` and `faintColors(options, background)` in `lib/core/features/faint-markers/index.js`; `lib/features/faint-markers/index.js` passes `ctx.look?.background`
    - _Requirements: 2.1, 2.2, 2.4, 3.1, 3.2, 3.3_
  - [x] 1.2 Keep the strip geometry for faint colours
    - `stripDepth` and `FAINT_EXTRA` in `lib/core/markers/frame.js`; drawing in `lib/screen/marker-frame.js`
    - _Requirements: 2.3, 2.5, 3.4, 3.5_
  - [x] 1.3 Cover it with Node tests
    - `tests/features/faint-markers-check.test.js`, `faint-markers-page.test.js`, `faint-markers-detect.test.js`, `faint-markers-realistic.test.js`, `faint-markers-sim.test.js`, `tests/marker-layout.test.js`
    - _Requirements: 2.1 to 2.5, 3.1 to 3.5_
  - [x] 1.4 Real-phone check (run by the user)
    - Android Chrome, passed 2026-12-03: faint Markers are found at a normal distance
    - _Requirements: 1.1, 2.3_

- [x] 2. Fix showcase Return that seemed to do nothing
  - [x] 2.1 Add the 500 ms return flight
    - `RETURN_MS` and `blendTransform` in `lib/core/features/showcase/index.js`; `flyBack` in `lib/features/showcase/index.js`
    - _Requirements: 2.6, 2.7, 2.8, 2.9_
  - [x] 2.2 Cover it with Node tests
    - `tests/features/showcase-fly.test.js` (`blendTransform: the way back starts where the object was shown and ends at rest`), `tests/features/showcase-page.test.js` (`showcase: return puts the object back at its resting position for every phone`, plus the drop and holder-leaves tests)
    - _Requirements: 2.6 to 2.9, 3.6 to 3.10_
  - [x] 2.3 Real-phone check (run by the user)
    - Android Chrome, passed 2026-12-03: Return makes the object fly back into the screen
    - _Requirements: 1.4, 2.6_
