# Implementation Plan: inside-the-body

## Overview

The plan builds the App in `apps/inside-the-body/`: pure data and logic first, then the texts, the App, its tests, the checks and the Simulator try. Tasks 1 to 6 are done. Task 7 is a real-phone check that the user runs by hand.

The code is plain JavaScript ES modules for Node 22+, with no build step and no dependency. Tests use `node:test` only and run silently.

## Tasks

- [x] 1. Write the pure logic in `logic.js`
  - [x] 1.1 Depth from distance, Shown_Layer, target and crossfade step
    - `depthFromDistance`, `layerIndex`, `targetDepth`, `approachDepth` with Body_Height 860, 2.4 Body_Heights for the muscles and 0.35 per Layer
    - _Requirements: 3.1, 3.2, 3.3, 3.4_
  - [x] 1.2 Mirroring, flattening and the hit test
    - `mirrorX`, `mirrorCommand`, `mirrorShape`; `flatten`, `shapeContains` (thick lines `w / 2 + 4 + tol`, filled Shapes even-odd), `hitPart` (last Part wins), `partBounds`
    - _Requirements: 2.2, 5.2, 5.3, 6.1_
  - [x] 1.3 Text lookup and the screen's record
    - `textFor`, `partText` with the English fallback; `viewMessage`, `parseView`, `layerCounts`
    - _Requirements: 7.4, 1.3, 8.4_

- [x] 2. Port the shapes and parts in `anatomy.js`
  - Skin outline, 12 muscles, 15 organs, 13 bones, 9 vessels and 5 nerves, with English ids
  - Mirror the Paired_Parts, shorten the arms, measure each Shape; share the heart and the brain Shapes; export `LAYERS`, `ALL_PARTS`, `PART_IDS`, `partById`
  - Nothing runs on import except pure data
  - _Requirements: 2.2, 8.2_

- [x] 3. Port the texts in `texts.js`
  - Rail labels and hints in EN, ES, PT, FR; the screen's English labels; the 54 Parts' name and fact in the four languages
  - _Requirements: 7.1, 7.2_

- [x] 4. Write the App in `app.js`
  - [x] 4.1 Contract and Features
    - id `inside-the-body`, scene 1600 x 900, `screen.background`, Features `thumb`, `aim` (`mode: 'phone'`, `modes: ['phone']`), `language`; no sound
    - _Requirements: 8.1, 8.2, 8.3, 8.6, 5.1, 7.1_
  - [x] 4.2 The screen
    - Mannequin with skin and faint muscles, panel with title, intro and legend, counts per Layer, a dot in the phone's colour on each opened Part, the languages read; record kept per screen, phones forgotten on leave
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 8.4_
  - [x] 4.3 The lens layers
    - Film, glowing skin, crossfade of the two Layers around the Depth; muscles with fibres and tendons, vessels with flowing blood and the beating heart, organs with the beating heart and breathing lungs, nerves with travelling impulses, bones with marrow and the skull's face; gradient fallbacks
    - _Requirements: 2.1, 2.3, 2.4, 2.5, 2.6, 2.7, 3.3, 8.5_
  - [x] 4.4 Rail, aim, tap, card and hint
    - The Rail as a column of pills added with `api.addElement` (six Button_Slot buttons without it), marked choice, relabelled on a language change; Aim_Point from `aim` or `viewCenter`; name label, Card beside the Part, hint; text size kept in phone pixels; one View_Message per change
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 5.4, 6.1, 6.2, 6.3, 6.4, 6.5, 7.3_

- [x] 5. Write `app.test.js` and `README.md`
  - [x] 5.1 Property and handler tests
    - Properties 1 to 5 and 7 with `forAll` where inputs are generated, and the handlers with a stub api on a fake canvas
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 2.2, 5.2, 5.3, 6.1, 6.2, 6.3, 6.5, 7.2, 7.4, 1.3, 1.5, 1.6, 8.1, 8.2, 8.4, 8.5**
    - _Requirements: 9.1_
  - [x] 5.2 Real-page test
    - A Screen_Page and a Lens_Page in fake windows through the test server: six Rail buttons, Spanish labels after `setLanguage('es')`, a press on Bones recorded by the screen (Property 6)
    - _Requirements: 4.1, 4.2, 7.3, 9.1_
  - [x] 5.3 README
    - What it is, how to open it on the screen page and the Simulator, which Features it uses
    - _Requirements: 8.6_

- [x] 6. Run the checks and try the App in the Simulator
  - [x] 6.1 `node .kiro/hooks/scripts/check-app.mjs apps/inside-the-body/app.js` and `node --test "apps/inside-the-body/*.test.js"` green
    - _Requirements: 9.1, 9.2_
  - [x] 6.2 loupe-sim: `open_app`, tracking within 1.5 px, `set_pose` far and near with the Layer changing, a tap on a Part reaching the screen, `status`, `close_app`
    - Result: all three Features ok, `tracking`, Tracking_Error 0.065 px at distance 1.25; distance 2.6 muscles (0.083 px), 1.25 muscles, 0.8 organs (0.178 px), 0.6 nerves (0.069 px), 0.45 bones (0.278 px); yaw 0.6 still tracking (0.084 px); a tap at (812, 318) on the organs sent `{ type: "view", layer: "organs", part: "heart" }` to the screen; no console errors
    - _Requirements: 9.3_
  - [x] 6.3 `node tools/spec-coverage.mjs --strict --spec inside-the-body` passes
    - _Requirements: 9.1_

- [ ] 7. Real-phone check on Android (run by the user, not automated)
  - Open `/screen?app=/apps/inside-the-body/app.js` on a big screen and join with a phone
  - Move from far to close and see muscles, blood, organs, nerves and bones in turn, with the blood flowing, the heart beating, the lungs breathing and the impulses travelling
  - Use the Rail, aim at parts, tap for the Card, switch through EN, ES, PT and FR; check the screen's legend counts, dots and languages
  - Freeze the view, lower the arm, zoom in on a part and tap it; open the numbers panel
  - _Requirements: 9.4, 2.1, 2.3, 2.4, 2.5, 2.6, 2.7, 4.4, 5.4_

## Notes

- Not checked in Node: what is painted (the fake canvas paints nothing), the animations' look and the Rail's glyphs. Task 7 covers them.
- The French fact of the arm nerves uses a plain description of the funny bone instead of a slang name.
