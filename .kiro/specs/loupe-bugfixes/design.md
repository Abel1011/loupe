# Bugfix Design: faint markers and showcase Return

## Overview

Two defects from the real-phone checks. Both fixes landed in commit 70f2fac. Both fixes are small and local to a Feature; neither changes the library entry, the contract or the room protocol.

## Bug 1: faint markers lost at normal distance

**Root cause.** The Detector marks a pixel dark when it is `offset` levels below its local mean. With the fixed defaults `#a4a4a4` and `#c8c8c8` the Markers were mid-gray, and the dark surroundings (App background `#10141c`, bezel) next to the light border lowered the local mean below the Markers' dark cells. The dark cells were then not dark enough relative to the mean, and the Markers were not found at a normal distance. The Node tests missed it because the simulated scenes put the Markers on a uniform gray, not next to a dark surround.

**Fix.**
- `colorsFromBackground(background)` in `lib/core/features/faint-markers/index.js` returns the background itself as the dark colour (luma below 150) and the background lifted by 36 levels as the light colour; a light background is the light colour and the dark one is 36 levels lower. For the default `#10141c` this gives `#10141c` and `#343840`, Faint_Contrast 36. The Markers now sit on the same tone as what surrounds them.
- `faintColors(options, background)` uses it when no colours are given and falls back to `FAINT_DEFAULT_COLORS` for a colour it cannot read. Given colours are still checked against the minimum of 32.
- `lib/features/faint-markers/index.js` passes `ctx.look?.background`, which `validateApp` (`lib/core/contract.js`) fills with `DEFAULT_LOOK.background`.
- The strip keeps the geometry of `loupe-features` Adjustments 4 and 12: `stripDepth(size, { faint: true })` in `lib/core/markers/frame.js` adds `FAINT_EXTRA` (0.75 marker sides), and `lib/screen/marker-frame.js` draws it.
- Detector options stay the defaults, never below 15 and 8.

**Testing.**
- Pure: `faint-markers-check.test.js` (colours from the background, boundary 32/31, option errors, Detector options).
- Page: `faint-markers-page.test.js` (screen draws `#10141c` on `#343840`, lens options set and cleared).
- Detection: `faint-markers-detect.test.js` (plain frames, 32 levels), `faint-markers-realistic.test.js` and `faint-markers-sim.test.js` (blur, noise, vignette at 32 and 36).
- Geometry: `marker-layout.test.js` (strip depth with faint, 24 down to 14 Markers).
- Real phone: Android Chrome, passed 2026-12-03.

## Bug 2: showcase Return did nothing visible

**Root cause.** A picked-up object is held on the ray through the tapped point (`ask` in `lib/features/showcase/index.js` calls `pickOut` from `lib/core/features/showcase/index.js` with `at = css`), and that ray passes through the object's resting place. Return set the object to its rest transform in one step, so without a flight it looked like the object only shrank in place.

**Fix.**
- `RETURN_MS = 500` and `blendTransform(from, to, k)` in `lib/core/features/showcase/index.js`: position and scale are interpolated, orientation by quaternion.
- `lib/features/showcase/index.js` keeps a `returning` map. `flyBack(time)` runs each frame: `k = flightProgress((time - startedAt) · FLIGHT_MS / RETURN_MS)` (same easing as the pick-up flight, stretched), places `blendTransform(trip.from, restTransform(entry), k)`, and at `k >= 1` puts the object at rest. A state change that arrives meanwhile does not cut the flight short.
- The hold, the buttons and the state go to `rest` at once, so the room protocol is unchanged.

**Testing.**
- `showcase-fly.test.js`: `blendTransform` start, end, midpoint, bad start; `RETURN_MS > FLIGHT_MS`.
- `showcase-page.test.js`: Return puts the object back at rest for every phone, part of the way after 3 frames, and the neighbouring drop and holder-leaves cases remain.
- Real phone: Android Chrome, passed 2026-12-03.

## Risks

Low. Bug 1 changes only the default colours and where they are read from. Bug 2 adds a visual flight and ends in the same state as before.
