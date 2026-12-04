# Implementation Plan: Inside the Body

## Overview

The plan builds the App in `apps/inside-the-body/`: the pure logic in `logic.js` first, then the shapes and parts in `anatomy.js`, the texts in `texts.js` and the App in `app.js`, then the tests (one sub-task per design property) and the README, the checks, and the Simulator and real-phone checks. Tasks 1 to 6 and 7.1 are done. Task 7.2 is the real-phone check, run by hand, and task 8 is the final checkpoint after it.

Language: plain JavaScript ES modules for Node 22 or later, with no build step and no dependency.

Rules that apply to every task:

- Run tests as the tech rule says: write the report to a file under `.tmp/` with `--test-reporter-destination`, wait, then read the file. Do not rerun a command only because no output came back. Use `npm.cmd` where npm is needed.
- `app.js`, `anatomy.js`, `logic.js` and `texts.js` import only one another. `app.test.js` imports only `lib/index.js`, the App's own files and the template's test helpers `tests/rng.js`, `tests/helpers.js` and `tests/fake-dom.js`.
- Tests use `node:test` only, run silently and play no sound. Property tests use `forAll` from `tests/rng.js` with a fixed seed and are tagged `Feature: inside-the-body, Property N: title`, with the property numbers of `design.md`.
- Code, names, comments and docs are in English. Nothing runs on import.

## Tasks

- [x] 1. Write the pure logic in `logic.js`
  - [x] 1.1 Depth from distance, Shown_Layer, target and crossfade step
    - `depthFromDistance`, `layerIndex`, `targetDepth`, `approachDepth` with Body_Height 860, 2.4 Body_Heights for the muscles, 0.35 Body_Heights per Layer and a crossfade time constant of 220 ms; a null target keeps the Depth.
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.6, 4.7_

  - [x] 1.2 Mirroring, flattening and the hit test
    - `mirrorX`, `mirrorCommand`, `mirrorShape`; `flatten`, `shapeContains` (thick lines `w / 2 + 4 + tol`, filled Shapes even-odd), `hitPart` (an exact hit first, then the tolerance, the last Part winning), `partBounds`.
    - _Requirements: 3.3, 6.6, 6.7, 7.1_

  - [x] 1.3 Text lookup and the Screen_Record
    - `textFor`, `partText` with the English fallback; `viewMessage`, `parseView`, `layerCounts`.
    - _Requirements: 1.11, 2.5, 2.9, 8.5_

- [x] 2. Port the shapes and parts in `anatomy.js`
  - Skin outline, 12 muscles, 15 organs, 13 bones, 9 vessels and 5 nerves, with English ids.
  - Mirror the Paired_Parts, shorten the arms with `armY` (points below y 250 more than 100 units from the midline, or more than 88 units from it above y 340, move 20 percent towards y 250), measure each Shape; share the heart and the brain Shapes; export `LAYERS`, `ALL_PARTS`, `PART_IDS`, `partById`.
  - Nothing runs on import except pure data.
  - _Requirements: 1.8, 3.2, 3.3, 3.4_

- [x] 3. Port the texts in `texts.js`
  - Rail labels and hints in EN, ES, PT, FR; the screen's English labels; the 54 Parts' name and fact in the four languages.
  - _Requirements: 2.4, 8.1, 8.2_

- [x] 4. Write the App in `app.js`
  - [x] 4.1 Contract and Features
    - id `inside-the-body`, scene 1600 by 900, `screen.background` #07131a, Features `thumb`, `aim` (`mode: 'phone'`, `modes: ['phone']`), `language`, `zoom` (Freeze and Zoom) and `numbers` (the tracking numbers panel), in that order; imports only the App's own files; no sound.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 1.9, 1.14, 6.1, 8.1_

  - [x] 4.2 The screen
    - Background as a dark radial gradient with a faint grid (the scene's colour where gradients fail), mannequin with skin and faint muscles, panel with title, intro and legend, counts per Layer, a dot in the phone's colour on each opened Part, the languages being read or the line for an empty room; Screen_Record kept per screen, phones removed on leave.
    - _Requirements: 1.10, 1.13, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9_

  - [x] 4.3 The lens layers
    - Film, glowing skin, crossfade of the two Layers around the Depth; muscles with fibres and tendons, vessels with flowing blood and the beating heart, organs with the beating heart and breathing lungs, nerves with travelling impulses, bones with marrow and the skull's face; gradient and `roundRect` fallbacks.
    - _Requirements: 1.12, 1.13, 3.1, 3.5, 3.6, 3.7, 3.8, 3.9, 4.5_

  - [x] 4.4 Rail, aim, tap, card and hint
    - The Rail as a column of pills added with `api.addElement` on the edge away from the Holding_Side (six Button_Slot buttons without it), the chosen button ringed and the Shown_Layer filled on Auto, relabelled on a language change, removed with the lens; Aim_Point from `aim` or `viewCenter`; name label, Card beside the Part, hint; text size kept in phone pixels; one View_Message per change.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 6.1, 6.2, 6.3, 6.4, 6.5, 6.8, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 8.3, 8.4_

- [x] 5. Write `app.test.js` and `README.md`
  - [x] 5.1 Write property tests for the layer from the distance
    - **Property 1: The layer follows the distance**
    - `forAll` (seed 101) over distances, modes, Depths and time steps, and a lens driven by its handlers with a stub api: muscles from afar, bones up close, a Layer picked on the Rail at once and kept up close.
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 5.4, 5.5, 5.6, 5.7**
    - _Requirements: 9.1, 9.2_

  - [x] 5.2 Write property test for the mirrored pairs
    - **Property 2: Mirroring is its own inverse and paired parts are symmetric**
    - `forAll` (seed 202) over random Shapes mirrored twice, and (seed 203) over points on the Paired_Parts and their mirror images.
    - **Validates: Requirements 3.3**
    - _Requirements: 9.1, 9.2_

  - [x] 5.3 Write property tests for the hit test, aim and tap
    - **Property 3: The hit test gives the front-most part under the point**
    - `forAll` (seed 303) over points, tolerances and Layers; every Part can be hit in its own Layer; a tap opens and closes the heart's Card and sends the View_Messages; the crosshair on the sternum names it.
    - **Validates: Requirements 6.4, 6.5, 6.6, 6.7, 7.1, 7.2, 7.3, 7.4, 7.6, 7.7**
    - _Requirements: 9.1, 9.2_

  - [x] 5.4 Write property tests for the texts
    - **Property 4: Every part and label has all four languages, with English as the fallback**
    - `forAll` (seed 404) over language codes (the four and random strings), Part ids and UI keys; the Rail's labels follow `setLanguage` on a stub lens.
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4, 8.5**
    - _Requirements: 9.1, 9.2_

  - [x] 5.5 Write property test for the Screen_Record
    - **Property 5: The screen keeps one valid record per phone and forgets phones that leave**
    - `forAll` (seed 505) over sequences of valid and malformed messages and leaves from four phones, checked against a model; `describeReaders` for an empty room and for two languages.
    - **Validates: Requirements 1.10, 2.5, 2.7, 2.8, 2.9**
    - _Requirements: 9.1, 9.2_

  - [x] 5.6 Write the real-page test
    - **Property 6: On real pages the rail has six buttons in the phone's language and a press reaches the screen**
    - A Screen_Page and a Lens_Page in fake windows through the test server: the five Features started, six Rail buttons, Spanish labels after `setLanguage('es')`, a press on Bones recorded by the screen, the Rail gone after `lens.stop()`.
    - **Validates: Requirements 5.1, 5.4, 5.11, 8.3**
    - _Requirements: 1.7, 9.1_

  - [x] 5.7 Write the contract test
    - **Property 7: The module follows the App contract and the template rules**
    - `validateApp`, id, scene, background, Features and `aim` options; every View_Message under 200 bytes; the screen and the lens draw on a fake canvas that makes no gradients, with no `aim` or `thumb`, without throwing.
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.8, 1.11, 1.12, 1.13**
    - _Requirements: 1.7, 9.1_

  - [x] 5.8 README
    - What it is, how to open it on the screen page and the Simulator, which Features it uses, which files it has.
    - _Requirements: 1.14, 1.15_

  - [x] 5.9 Run the App's tests and the template's App check
    - `node .kiro/hooks/scripts/check-app.mjs apps/inside-the-body/app.js` and `node --test "apps/inside-the-body/*.test.js"` green, with the report written to a file under `.tmp/`.
    - _Requirements: 9.3, 9.4_

  - [x] 5.10 Check the spec coverage
    - `node tools/spec-coverage.mjs --strict --spec inside-the-body` reports every criterion cited by a task and every property named by a test.
    - _Requirements: 9.1_

- [x] 6. Checkpoint - Ensure all tests pass
  - Run `node --test --test-reporter=spec --test-reporter-destination=.tmp/inside-the-body.txt "apps/inside-the-body/*.test.js"`, wait, and read the file. Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 9.1, 9.3, 9.4_

- [ ] 7. Simulator check and real-phone check
  - [x] 7.1 Simulator check with the loupe-sim MCP server
    - `open_app`, tracking within 1.5 px, `set_pose` far and near with the Layer changing, a tap on a Part reaching the screen, `status`, `close_app`. Record the result in `.kiro/specs/inside-the-body/check-results.md`.
    - _Requirements: 9.5, 9.6, 9.7_

  - [ ] 7.2 Real-phone check on Android (run by hand, not automated)
    - Open `/screen?app=/apps/inside-the-body/app.js` on a big screen and join with a Samsung Galaxy S26 FE in Android Chrome.
    - Move from far to close and see muscles, blood, organs, nerves and bones in turn, with the blood flowing, the heart beating, the lungs breathing and the impulses travelling.
    - Use the Rail, aim at parts, tap for the Card, switch through EN, ES, PT and FR; check the screen's legend counts, dots and languages.
    - Freeze the view, lower the arm, zoom in on a part and tap it; open the numbers panel.
    - Record the result in `.kiro/specs/inside-the-body/check-results.md`.
    - _Requirements: 1.4, 1.5, 3.1, 3.5, 3.6, 3.7, 3.8, 3.9, 5.8, 5.9, 6.8, 9.8, 9.9_

- [ ] 8. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 9.1, 9.4_

## Notes

- All property tests of task 5 are required. None is optional.
- Not checked in Node: what is painted (the fake canvas paints nothing), the animations' look and the Rail's glyphs. Task 7.2 covers them.
- The Simulator cannot see the App's drawing; it reads tracking, the pose and the messages. Task 7.2 is manual and needs a real phone.
- Each task references requirement numbers for traceability.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "3"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3"] },
    { "id": 3, "tasks": ["2"] },
    { "id": 4, "tasks": ["4.1"] },
    { "id": 5, "tasks": ["4.2"] },
    { "id": 6, "tasks": ["4.3"] },
    { "id": 7, "tasks": ["4.4"] },
    { "id": 8, "tasks": ["5.1", "5.8"] },
    { "id": 9, "tasks": ["5.2"] },
    { "id": 10, "tasks": ["5.3"] },
    { "id": 11, "tasks": ["5.4"] },
    { "id": 12, "tasks": ["5.5"] },
    { "id": 13, "tasks": ["5.6"] },
    { "id": 14, "tasks": ["5.7"] },
    { "id": 15, "tasks": ["5.9"] },
    { "id": 16, "tasks": ["5.10"] },
    { "id": 17, "tasks": ["6"] },
    { "id": 18, "tasks": ["7.1"] },
    { "id": 19, "tasks": ["7.2"] },
    { "id": 20, "tasks": ["8"] }
  ]
}
```
