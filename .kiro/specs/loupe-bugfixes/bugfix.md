# Bugfix Requirements Document

## Introduction

Two defects were found on a real phone (Android Chrome) while checking the Features of `loupe-features`. Both passed all Node tests at the time, because the tests used ideal frames or checked the end state only.

1. **`faint-markers`: Markers lost at a normal distance.** The Detector marks a pixel dark when it is `offset` levels below its local mean. The old fixed faint colours (`#a4a4a4` dark, `#c8c8c8` light) are mid-gray. Next to them lay the dark surroundings (the App background, default `#10141c`, and the bezel), so the local mean around each Marker was pulled below the Marker's dark cells and the Markers were not found unless the phone was very close.
2. **`showcase`: Return seemed to do nothing.** Pressing Return put the object back at its resting position at once, along the same line of sight from the phone. On the phone the object did not visibly move, so the button looked dead.

Both fixes landed in commit 70f2fac: the faint colours now come from `screen.background` (design Adjustments 4 and 12 of `loupe-features`), and Return flies the object back in `RETURN_MS` = 500 ms.

## Bug Analysis

### Bug 1: Faint markers lost at normal distance

#### Current Behavior (Defect)

1.1 WHEN the `faint-markers` Feature is on, the App gives no colours and the screen is seen from a normal distance THEN the system fails to find the Markers (currently draws them in `#a4a4a4` and `#c8c8c8`, mid-gray against surroundings of `#10141c`)

1.2 WHEN a Marker's light border sits next to the dark surroundings THEN the system computes a local mean that is lower than the Marker's dark cells, so the dark cells are not `offset` levels below it and are not marked dark (currently the Detector reports no Markers and tracking is lost)

1.3 WHEN the phone moves away from the screen THEN the system loses the Markers sooner with faint colours than with black and white (currently the range is a small part of the plain-marker range)

#### Expected Behavior (Correct)

2.1 WHEN the `faint-markers` Feature is on and the App gives no colours THEN the system SHALL take the faint colours from `screen.background` through `colorsFromBackground`: a dark background (luma below 150) is the dark colour and the light colour is 36 levels above it (for the default `#10141c`: `#10141c` and `#343840`, Faint_Contrast 36)

2.2 WHEN the background is light THEN the system SHALL use it as the light colour and the colour 36 levels below it as the dark one

2.3 WHEN the Markers are drawn in these colours THEN the system SHALL keep the Markers on the same tone as their surroundings, so the local mean is not pulled below the Markers and the Detector finds them at a normal distance

2.4 WHEN `screen.background` is a CSS colour the check cannot read (such as a colour name) THEN the system SHALL fall back to `FAINT_DEFAULT_COLORS` (`#10141c`, `#343840`)

2.5 WHEN faint colours are on THEN the system SHALL deepen the strip by `FAINT_EXTRA` = 0.75 marker sides (`stripDepth(size, { faint: true })`) and keep the Markers centred in it, evenly spaced, corners included

#### Unchanged Behavior (Regression Prevention)

3.1 WHEN the App gives both `dark` and `light` THEN the system SHALL CONTINUE TO use them and reject a Faint_Contrast below 32 gray levels with an error naming both colours and the measured value

3.2 WHEN the App gives only one of `dark` and `light`, or an unknown option THEN the system SHALL CONTINUE TO throw a TypeError

3.3 WHEN the lens part starts THEN the system SHALL CONTINUE TO set the Detector defaults (`offset` 7, `minContrast` never below 15, `minEdgeContrast` never below 8) and clear them on stop

3.4 WHEN the `faint-markers` Feature is off THEN the system SHALL CONTINUE TO draw black Markers on the paper strip and the normal strip depth (`size + 2 · size / 6`)

3.5 WHEN a window is laid out THEN the system SHALL CONTINUE TO give at most 24 Markers with the four corners kept, and the geometry of `loupe-features` Adjustments 4 and 12

#### Fix and Verification

**Cause.** Fixed mid-gray defaults in `lib/core/features/faint-markers/index.js` (added in 787bd91) and a Detector that thresholds against a local mean.
**Fix.** `colorsFromBackground(background)` and `faintColors(options, background)` in that file; `lib/features/faint-markers/index.js` passes `ctx.look?.background` (from `validateApp` in `lib/core/contract.js`, default `DEFAULT_LOOK.background`); the strip geometry is in `lib/core/markers/frame.js` (`stripDepth`, `FAINT_EXTRA`) and is drawn by `lib/screen/marker-frame.js`. Fixed in 70f2fac (its stat shows the colour change in `lib/core/features/faint-markers/index.js` and `lib/features/faint-markers/index.js`; the strip geometry files listed here are not in that stat).
**Verification.** Node: `tests/features/faint-markers-check.test.js`, `faint-markers-page.test.js`, `faint-markers-detect.test.js`, `faint-markers-realistic.test.js`, `faint-markers-sim.test.js`, `tests/marker-layout.test.js`. Real phone: Android Chrome, passed 2026-12-03.

| Test file | Test name |
|---|---|
| `faint-markers-check.test.js` | `without colours, the faint colours come from the App background, 36 levels apart` |
| `faint-markers-check.test.js` | `the boundary: 32 gray levels pass, 31 do not; the defaults are #10141c and #343840 at 36 levels` |
| `faint-markers-check.test.js` | `Feature: loupe-features, Property 21: Faint-markers luminance check rejects low-contrast pairs` |
| `faint-markers-check.test.js` | `the options: both colours or neither, readable colours, no unknown keys` |
| `faint-markers-check.test.js` | `the Detector options for Faint_Markers are the Detector defaults, never lower than 15 and 8` |
| `faint-markers-page.test.js` | `faint-markers: without options the screen draws every Marker in the App background #10141c on #343840, a Faint_Contrast of 36` |
| `faint-markers-page.test.js` | `faint-markers: the screen draws the Markers in the App colours (a Faint_Contrast of 32)` |
| `faint-markers-page.test.js` | `faint-markers: colours below 32 gray levels are rejected with both colours and the Faint_Contrast named, and the Markers stay black and white` |
| `faint-markers-page.test.js` | `faint-markers: the lens checks the colours and sets the Detector options, never below 15 and 8, and clears them when it stops` |
| `faint-markers-detect.test.js` | `faint-markers: plain Simulated_Camera frames at a Faint_Contrast of 32 are read within 1.0 px RMS` |
| `faint-markers-realistic.test.js` | `faint-markers: Realistic_Camera frames at a Faint_Contrast of ${contrast} are read within 1.5 px RMS` (32 and 36) |
| `faint-markers-sim.test.js` | `faint-markers: the realistic Simulator at a Faint_Contrast of ${contrast}: the lens finds the Markers within 1.5 px RMS` |
| `marker-layout.test.js` | `Strip depth: the marker and a quiet zone of one cell on each side; faint colours add three quarters of a marker side` |
| `marker-layout.test.js` | `Fewer Markers fit when they are large: on 1920x1080 the grow steps give 24 down to 18 (plain) and 14 (faint), corners kept` |

### Bug 2: Showcase Return seemed to do nothing

#### Current Behavior (Defect)

1.4 WHEN a player presses Return while holding an object THEN the system moves the object to its resting position in one step (currently it snaps back along the same line of sight, so the phone shows no visible change)

1.5 WHEN the object snaps back THEN the system gives no sign that it went back to the screen (currently the player believes the button did nothing and presses it again)

#### Expected Behavior (Correct)

2.6 WHEN a player presses Return while holding an object THEN the system SHALL release the hold at once (`holding()` is `null`, the state is `rest`, the buttons are removed) and fly the object back to its resting position in `RETURN_MS` = 500 ms

2.7 WHEN the object flies back THEN the system SHALL blend position, orientation and scale from the transform last shown to the rest transform with `blendTransform(from, to, k)`, with the easing of the pick-up flight (`flightProgress`) stretched from 333 ms to 500 ms, driven by the frame time

2.8 WHEN the flight is over THEN the system SHALL place the object exactly at rest, with scale 1, on every phone and the screen, and a later ask SHALL be possible

2.9 WHEN the way back is chosen THEN the system SHALL keep it longer than the pick-up flight (`RETURN_MS > FLIGHT_MS`) so the movement can be seen

#### Unchanged Behavior (Regression Prevention)

3.6 WHEN a holder drops an object THEN the system SHALL CONTINUE TO leave it at the same Scene_Space place for the holder, other phones and late phones

3.7 WHEN the holder leaves, or leaves before reporting THEN the system SHALL CONTINUE TO drop the object at its last reported place, or leave it at rest

3.8 WHEN a returning object is reported to the screen App THEN the system SHALL CONTINUE TO send the changes `held` then `rest`, and `objects()` SHALL CONTINUE TO no longer list it

3.9 WHEN a phone asks for or pulls out an object THEN the system SHALL CONTINUE TO grant exactly the first asker and fly the object out in 333 ms (`FLIGHT_MS`)

3.10 WHEN the state is replayed to a late phone THEN the system SHALL CONTINUE TO show the object at rest

#### Fix and Verification

**Cause.** A picked-up object is held on the ray through the tapped point: `ask(id, css)` in `lib/features/showcase/index.js` calls `pickOut(pose, transform, at, layer.project)` (defined in `lib/core/features/showcase/index.js`) with `at = css`, and that ray passes through the object's resting place. A return without a flight therefore looked like the object only shrank in place.
**Fix.** The 500 ms return flight: `RETURN_MS` and `blendTransform` in `lib/core/features/showcase/index.js`; `flyBack(time)`, `restTransform` and the `returning` map in `lib/features/showcase/index.js` (an object that is returning finishes its flight before a later state change puts it at rest). Landed in 70f2fac (both showcase files are in its stat).
**Verification.** Node: `tests/features/showcase-fly.test.js`, `tests/features/showcase-page.test.js`. Real phone: Android Chrome, passed 2026-12-03 (the object flies back into the screen after Return).

| Test file | Test name |
|---|---|
| `showcase-fly.test.js` | `blendTransform: the way back starts where the object was shown and ends at rest` |
| `showcase-page.test.js` | `showcase: return puts the object back at its resting position for every phone` (checks the object is part of the way back after 3 frames and at rest after `RETURN_FRAMES`) |
| `showcase-page.test.js` | `showcase: drop leaves the object at the same Scene_Space place for the holder, another phone and a late phone` |
| `showcase-page.test.js` | `showcase: when the holder leaves, the object is dropped at its last reported place` |
| `showcase-page.test.js` | `showcase: a holder that left before reporting leaves the object at rest` |
| `showcase-fly.test.js` | `showcase flight: the progress is 0 at the start, exactly 1 at 333 ms, monotone and clamped` |
