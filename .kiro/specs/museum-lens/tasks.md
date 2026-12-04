# Implementation Plan: Museum Lens

## Overview

Task 1 is the separate `lib/` change: the `showcase` options `dropButton` and `returnButton`, and the export `loadThree()` in `lib/index.js`, with their tests and their own commit. Tasks 2 to 6 build the app in `apps/museum-lens/`: pure logic and its property tests, the procedural models, the screen part of `app.js`, the lens part of `app.js`, and the contract tests. Tasks 8 to 10 are the checkpoint, the Simulator and real-phone checks, and the app commit.

Language: plain JavaScript with ES modules, Node 22 or later, no build step (tech rule).

Rules that apply to every task:

- Run tests as the tech rule says: write the report to a file under `.tmp/` with `--test-reporter-destination`, wait, then read the file. Do not rerun a command only because no output came back. Use `npm.cmd` where npm is needed. Tests make no sound and print nothing beyond the report.
- The task 1 commit adds only the six named `lib/` and `tests/` paths. Museum-lens commits add only `apps/museum-lens/` and `.kiro/specs/museum-lens/`. Never use `git add -A` or `git add .`. Run `git status` first. Author is Abel Mendez, with no co-author or AI attribution lines.
- `apps/museum-lens/` imports only from `lib/index.js` and its own files. `app.test.js` does the same, so it carries its own small seeded generator instead of importing `tests/rng.js`. three.js comes only through `layer3d` and `showcase` (`layer.THREE`) on the lens and through `loadThree()` on the screen, with no static import of `lib/vendor/three`.
- The `logic.js` export names, the 280-character Card cap and the file layout (`app.js`, `models.js`, `logic.js`, `app.test.js`) are the design's. Keep them unless a task finds a reason to change them.

## Tasks

- [x] 1. Library change: `dropButton`, `returnButton` and `loadThree()` (separate `lib/` commit)
  - [x] 1.1 Add the two boolean options to `showcase`
    - In `lib/core/features/showcase/index.js`, add `dropButton: true` and `returnButton: true` to `DEFAULT_OPTIONS` and update the comments of `DEFAULT_OPTIONS` and `checkOptions`. `checkOptions` needs no code change because it reads the known names from `DEFAULT_OPTIONS`.
    - In `lib/features/showcase/index.js`, change `startHold` so the Drop button is created only when `opts.dropButton` is true and the Return button only when `opts.returnButton` is true. Add both options to the header comment on options. Leave `drop()`, `giveBack()`, the room messages and the screen side unchanged.
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6_

  - [x] 1.2 Add `loadThree()` to `lib/index.js` and update `tests/structure.test.js`
    - In `lib/index.js`, add `export async function loadThree() { return import('./vendor/three/three.module.js'); }` next to `loadFeatureLogic`, with a comment that it is a dynamic import and that the screen page has no `layer3d`.
    - In `tests/structure.test.js`, add `'loadThree'` to `API`, and in the test `'only the 3D Features import lib/vendor/three'` allow the exact file `lib/index.js` (compare the file path to the allowed paths with `file === p || inside(file, p)`), so the dynamic import passes and the rest of `lib/` stays checked.
    - _Requirements: 19.7, 19.8, 19.9_

  - [x] 1.3 Extend the showcase tests (public interfaces only)
    - In `tests/features/showcase-touch.test.js`: the default options include `dropButton: true` and `returnButton: true`; `checkOptions({ dropButton: false })` returns `dropButton: false` with the other five `true`, and the same for `returnButton`; the unknown-option message ends with `tilt, dropButton, returnButton`; `dropButton: 'no'` and `returnButton: 'no'` each throw `/"dropButton" must be true or false/` and `/"returnButton" must be true or false/`.
    - In `tests/features/showcase-page.test.js`, next to the existing hold tests: with `dropButton: false`, after a tap `phone.button('Return')` exists and `phone.button('Drop')` is `null`; with `returnButton: false`, `Drop` exists and `Return` is `null`; with both `false`, neither exists and the api's `giveBack()` still puts the object back to `'rest'` and returns `true`. The default-app tests stay unchanged.
    - Add a test that `loadThree()` from `lib/index.js` resolves to a module with `Scene`. Place it where the template's other `lib/index.js` tests live, and keep it silent.
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.10_

  - [x] 1.4 Run the tests and commit the `lib/` change on its own
    - Run `node --test --test-reporter=spec --test-reporter-destination=.tmp/showcase-drop.txt "tests/features/showcase-*.test.js" tests/structure.test.js tests/power.test.js`, wait, and read `.tmp/showcase-drop.txt`. Fix any failure before committing.
    - Run `git status` and check what is modified. Stage exactly these paths by name: `lib/core/features/showcase/index.js`, `lib/features/showcase/index.js`, `lib/index.js`, `tests/structure.test.js`, `tests/features/showcase-touch.test.js`, `tests/features/showcase-page.test.js`, plus the file that holds the `loadThree` test if it is a different one. Run `git status` again to confirm only those are staged (ghost-duel work and anything else stay unstaged), then commit with an English message. If `power.test.js` names a stale file, add only that file.
    - _Requirements: 19.10, 19.11_

- [x] 2. Implement `logic.js` and its tests
  - [x] 2.1 Create `apps/museum-lens/logic.js` with the data, `cardFor`, `fadeState` and the small pure helpers
    - Export `OBJECT_IDS`, `LANGUAGE_CODES`, `OBJECT_COLOURS` (`amphora` #e08a4a, `rosetta` #b9c0c8, `khipu` #e3c27a), `KHIPU_TABLE` (437, 201, 52, 316, 1, 120, 75, 9, 248, 63, 405, 18, 290, 7) and a frozen `CARD_BOOK` with the 12 Cards of Requirement 16.2, copied exactly.
    - `cardFor(objectId, language)` returns the Card, falls back to `en` for any language outside `LANGUAGE_CODES`, and throws a `TypeError` that names the faulty Object_Id when the id is unknown.
    - `fadeState(heldId)` returns one boolean key per Object_Id: the two others are `true` for a held id, and every key is `false` for `null` or any other value.
    - `plateWidth(textWidth)` returns `Math.max(240, textWidth + 36)`. `cardWidth(viewWidth)` returns `Math.min(420, 0.4 * viewWidth)`.
    - `actionLabel({ tracking, aimed, aimedTaken, heldId })` returns `'Point at the screen'` when `tracking` is false, else `'Back'` when `heldId` is an Object_Id, else `'Pull out'` for an aimed Object_Id that is not taken, else `'In use'` for an aimed one that is taken, else `'Aim at an object'`.
    - Export `HINTS`, `PUT_BACK_MESSAGES` (text with a `<name>` placeholder, or a function of the name) and `LANGUAGE_NAMES` (English, Español, Português, Français), each keyed by Language_Code with the texts of Requirement 12.
    - No browser globals and no imports.
    - _Requirements: 3.10, 7.5, 7.6, 7.7, 7.8, 8.4, 12.1, 12.3, 12.4, 12.6, 13.6, 14.11, 16.1, 16.2, 16.3, 17.1, 17.2, 17.3, 17.4, 17.7, 17.8_

  - [x] 2.2 Add the holder bookkeeping to `logic.js`
    - Export `createHolderBook`, `takeOut(book, phoneId, objectId)`, `returnObject(book, phoneId, objectId)`, `release(book, phoneId)`, `holderOf`, `heldIdOf` and `isOnShelf`. The functions are pure and return a new book, or the same book when the action is refused.
    - `takeOut` grants only an object on the Shelf to a phone that holds nothing. `returnObject` works only for the current holder. `release` puts the phone's object back on the Shelf and keeps no trace of the phone.
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.7, 17.5_

  - [x] 2.3 Add the khipu knot encoding to `logic.js`
    - `knotsFor(number)` returns `{ hundreds, tens, units }` for an integer from 0 to 999, each part 0 to 9, and throws a `TypeError` that names the value for anything else. `numberFromKnots(knots)` returns the number those groups stand for.
    - _Requirements: 4.12, 17.6, 17.9_

  - [x] 2.4 Create `apps/museum-lens/app.test.js` with its helper and fixed-data checks
    - Import only `node:test`, `node:assert` and `./logic.js` for now (task 6.1 adds `lib/index.js`). Add a small seeded generator and a `forAll(count, gen, check)` helper inside the file (at least 100 iterations per property), written as a model for authors testing their own apps.
    - Add the fixed-data checks: `KHIPU_TABLE` equals the 14 numbers in order; the English Card `name` and `date` of each Object_Id match Requirement 16.2; every `CARD_BOOK` `text` is 280 characters or fewer; the five `actionLabel` cases; one concrete unknown language falls back to English.
    - _Requirements: 16.2, 16.3, 17.2, 18.13, 20.1, 20.2, 20.5, 20.6_

  - [x] 2.5 Write property tests for `cardFor`
    - **Property 1: Cards are complete**
    - **Property 2: Unknown languages fall back to English**
    - **Property 3: Card names are distinct within a language**
    - **Property 4: Card text never exceeds the cap**
    - **Property 5: An unknown Object_Id is rejected by name**
    - **Validates: Requirements 17.7, 18.1, 18.2, 18.3, 18.4**

  - [x] 2.6 Write property test for `fadeState`
    - **Property 6: Fade_State marks exactly the other two objects**
    - Cover every Object_Id, `null`, and generated values that are neither (strings, numbers, `undefined`, objects). Check the keys are exactly the three Object_Ids.
    - **Validates: Requirements 17.8, 18.5, 18.6, 18.7**

  - [x] 2.7 Write property tests for the holder bookkeeping
    - **Property 7: Holder bookkeeping keeps one holder per object and one object per holder**
    - **Property 8: Releasing a phone returns its object to the Shelf**
    - **Property 9: Take-out then return is a round trip**
    - Generate random sequences of `takeOut`, `returnObject` and `release` by up to three phone ids and check the invariants after every step. Compare books by value in Property 9.
    - **Validates: Requirements 18.8, 18.9, 18.10**

  - [x] 2.8 Write property tests for knots and widths
    - **Property 10: Khipu knot encoding is a round trip, with digits in range**
    - **Property 11: `cardWidth` never exceeds its two bounds**
    - **Property 12: `plateWidth` never goes below its two bounds**
    - Check every integer from 0 to 999 for Property 10 and every `KHIPU_TABLE` entry, plus a `TypeError` naming the value for generated non-integers and out-of-range numbers.
    - **Validates: Requirements 17.9, 18.11, 18.12, 18.14, 18.15, 18.16**

- [x] 3. Build the procedural models
  - [x] 3.1 Create `apps/museum-lens/models.js` with `buildAmphora(THREE)`
    - Lathe of a smooth spline profile about 300 units tall in glossy clay #c66a36 with a clearcoat; black glaze #16100c on the foot (with rays), shoulder, neck and lip; tongue pattern and meander band on the shoulder; four black-figure runners with thin incised lines on the belly; two black tube handles. Canvas textures come from a `doc` parameter that defaults to `globalThis.document`.
    - Takes the `THREE` namespace as an argument and returns a `THREE.Group`. No import of `lib/vendor/three`, no model, texture or image file, no side effects on import. Materials can be made transparent so the fade can set opacity.
    - _Requirements: 4.1, 4.2, 4.3, 4.5, 4.6, 4.7_

  - [x] 3.2 Add `buildRosetta(THREE)`
    - Dark granodiorite slab about 240 wide, 290 tall and 52 deep, with bevelled edges, broken top corners and a chipped lower right corner, on a low black base. Three bands of light grey incised text from canvas textures: hieroglyphs with a cartouche, Demotic strokes, Greek capitals.
    - _Requirements: 4.1, 4.2, 4.8, 4.9_

  - [x] 3.3 Add `buildKhipu(THREE, cordNumbers)`
    - Wooden stand (a bar 400 long on two posts with feet and knobs), a main cord of two twisted cotton strands, 14 pendant cords in Andean colours with frayed tassel ends, and a short subsidiary cord on every fourth cord. Build each cord's knots from `knotsFor(cordNumbers[i])`: hundreds as simple knots highest, then tens as simple knots, then one long knot for the units, and a figure-eight knot for the number 1.
    - _Requirements: 4.1, 4.2, 4.10, 4.11, 4.12_

  - [x] 3.4 Add `buildCase(THREE)`
    - In Scene_Space (x right, y down, z toward the player): the back wall, side walls, top plane, wooden board, wooden base, wood and wall textures and the six point lights at the exact places, sizes and colours of Requirement 6.2 to 6.5.
    - The room lights of Requirement 6.8 (hemisphere, front and cool side light), so an object in the hand stays lit.
    - _Requirements: 6.2, 6.3, 6.4, 6.5, 6.8_

- [x] 4. Screen part of `app.js`
  - [x] 4.1 Create the app module, the Features list and the painted Shelf
    - Export one default module with `id: 'museum-lens'`, a 1600 by 900 `scene`, `screen.paper` #ece6d8 and `screen.background` #0c1d22, and `features: ['thumb', 'layer3d', { name: 'showcase', options: { dropButton: false, returnButton: false } }, 'language', 'zoom', 'numbers']`. Import only from `lib/index.js`, `./logic.js` and `./models.js`. Importing starts no work and audio stays off.
    - Screen `draw`: the background gradient (#1f4650 to #0b1c21), the faint circles every 48 units in rgba(190,230,235,.06), the warm glow from y 330 to the Board, the Board bands and shadow, the title, the "Being read in: ..." pill from `api.features.language.languages()` and the steps bar, each with the exact values of Requirements 2.2, 2.3, 2.8 and 3.2 to 3.5.
    - Draw each Brass_Plate in English from `cardFor(id, 'en')`: Georgia bold 15, plate #c9a25a, text #2a1a08, width `plateWidth(textWidth)`, shape and placement as Requirement 3.9 says.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.1, 2.2, 2.3, 2.4, 2.5, 2.8, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9_

  - [x] 4.2 Render the three objects on the screen with `loadThree()`
    - Add the lazy, fire-and-forget `ensureThree(g)` of the design: one 360 by 360 renderer with a transparent background and ACES tone mapping, the camera and lights of Requirement 5.4, and the three models each starting at a random angle. Each frame, for each object on the Shelf, turn it at 0.35 rad/s from consecutive `time` values, render it alone, and draw it as a square of side 2 · 900 · tan(15°) centred on its Object_Place (amphora (380, 505), rosetta (760, 518), khipu (1140, 510)).
    - If `loadThree()` rejects or the renderer cannot start, set `loadFailed` once and draw the three Object_Colour silhouettes instead, with the Shelf, Brass_Plates and title still drawn.
    - _Requirements: 4.3, 5.1, 5.2, 5.3, 5.4_

  - [x] 4.3 Draw the Taken_Out_Mark and keep the holder book in step
    - In `setup`, subscribe to `api.features.showcase.onChange` and feed each record into `logic.js`: `'held'` calls `takeOut`, `'rest'` for a previous holder calls `returnObject`, `'dropped'` calls `release`.
    - In `draw`, for each Object_Id that `heldIdOf`/`holderOf` reports as held, draw the Taken_Out_Mark with the style of Requirement 2.6 in `api.phoneColor(phoneId)` at its Object_Place, paint the light spill of Requirement 2.9 from the transform in `api.features.showcase.objects()`, hide that object in the 3D pass (`visible = false`), and draw no render of it. With nothing held, draw all three renders. The Brass_Plates stay English.
    - _Requirements: 2.6, 2.7, 2.9, 9.1, 9.5, 9.6, 15.4_

- [x] 5. Lens part of `app.js`
  - [x] 5.1 Lens `setup`: build the Case and the objects, handle missing 3D
    - If `layer3d.webgl === false` or `layer3d.state === 'unavailable'` (or `showcase` did not start), show a message that names the missing 3D support and return early, leaving the app running.
    - Otherwise add `buildCase(layer3d.THREE)` with `layer3d.add`, build the three objects with `layer3d.THREE`, wrap each in a group mirrored in y (the models are y up, Scene_Space is y down), add its glow sprite as a child (Requirement 8.2), and add each with `showcase.add(id, group, { x, y, z: -330 })` at its Object_Place. Add the view overlay canvas with `api.addElement` and `api.document`. Keep a map from id to object and resting position for the fade, the aim test and the dropped reset. Add no `aim`, no Drop control and no gesture handling of the app's own for moving, resizing or turning.
    - _Requirements: 4.4, 6.1, 6.6, 7.1, 7.2, 7.12, 8.2, 10.1, 10.2, 11.4, 21.8_

  - [x] 5.2 Lens `draw`: fade, dropped reset, Brass_Plates and held-object redraw
    - Read `showcase.holding()` and ease each object's fade factor toward the value `fadeState(heldId)` gives (0.25 faded, 1 otherwise) as Requirement 13.1 says, applied to each material's own base opacity. All three stay at full strength when the phone holds nothing, including while another phone holds one.
    - For every id whose `showcase.stateOf(id)` is `'dropped'`, set the object back to its resting position with identity rotation and scale on every frame, so a leaving Holder's object is back on the Shelf.
    - Draw each Brass_Plate glued to the screen over the 3D board with the same placement and style as on the screen, text "name · date" from `cardFor(id, language)` with `language` from `api.features.language.language()`, English when it is not one of the four codes. Each phone reads only its own language.
    - The held object follows the current pose through `showcase`, with no gesture handling of the app's own.
    - While an object is out of the Case, draw its shadow on the board line as Requirement 6.7 says.
    - _Requirements: 6.7, 9.4, 9.5, 9.6, 11.1, 11.2, 11.3, 11.4, 13.1, 13.2, 13.3, 13.4, 13.5, 15.1, 15.2, 15.3, 15.5_

  - [x] 5.3 Reticle, glow and Action_Button
    - Draw the Reticle on the view overlay at the view centre with the shape of Requirement 8.6, in `OBJECT_COLOURS[aimed]` or rgba(255,255,255,.85). Ease each glow sprite toward 0.55 when its object is aimed or held by this phone, else toward 0. While holding there is no Aimed_Object.
    - Find the Aimed_Object: project each object with `layer3d.project` (an object in another phone's hand at its empty place on the shelf) and take the nearest to the view's centre within the larger of 36 px and its projected radius, whatever its state; set `aimedTaken` when it is in another phone's hand. Nothing is aimed while holding.
    - Keep one `api.buttonSlot({ label, icon, size: 'big', color, onPress })` showing `actionLabel({ tracking: api.tracking(), aimed, aimedTaken, heldId })`, with the icon ↩ for "Back". The slot has no `update` and no `disabled`, so remove it and create a new one only when the label changes. For "Point at the screen", "In use" and "Aim at an object" use a grey `color` and an `onPress` that does nothing. For "Pull out" the press calls `showcase.ask(aimed)`. For "Back" the press calls `showcase.giveBack()`. While holding, ignore a second take-out. Show no Drop and no Return control, and call `showcase.drop()` nowhere. Keep the labels in English.
    - While not tracking and holding an object, show "Point at the screen to see your object again" on the overlay.
    - _Requirements: 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.13, 7.14, 8.1, 8.2, 8.3, 8.5, 8.6, 9.7, 10.1, 10.3_

  - [x] 5.4 Card_Panel, Hint_Pill, put-back message and language name
    - While `heldId` is set, show the Card_Panel with `cardFor(heldId, language)` and follow a language change; hide it when nothing is held. Draw it on the view overlay with the exact sizes, places, fonts, colours and line of Requirement 14.5 to 14.12 (landscape width `cardWidth(viewWidth)`, portrait width view width minus 140).
    - Show the Hint_Pill from `HINTS[language]` with the geometry of Requirement 12.1 while the phone holds nothing, and hide it while holding.
    - Show the put-back message (`PUT_BACK_MESSAGES[language]` with the held Card `name` and " (↩ Back)", for 1.6 seconds, Shelf unchanged) only from `onTap` on another object while holding. Task 8.1 records whether the tap reaches the app; if it never does, remove the message and note it in the design and requirements.
    - On a Phone_Language change (`api.features.language.onChange`), show the language name from `LANGUAGE_NAMES` for 1 second. Use English for any code outside the four.
    - _Requirements: 7.11, 12.1, 12.2, 12.3, 12.4, 12.5, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9, 14.10, 14.12, 16.4_

- [x] 6. Add contract tests and run the suite
  - [x] 6.1 Extend `app.test.js` with the contract and source checks
    - Import `validateApp` from `lib/index.js` and the app module. Check that the app passes the contract with `id` `museum-lens`, that its Features are exactly `thumb`, `layer3d`, `showcase`, `language`, `zoom` and `numbers`, and that `showcase` carries `dropButton: false` and `returnButton: false`. Check that importing the module starts no work.
    - Read the source of `app.js`, `models.js` and `logic.js` with `fs` and check that none names `vendor/three` and that `logic.js` has no `import` and no browser global.
    - Add a smoke check that `buildAmphora`, `buildRosetta`, `buildKhipu` and `buildCase` run without throwing, with `THREE` from `await loadThree()` and a minimal fake `document` whose canvases return a stub 2D context (or skip the check with a stated reason if the three.js module cannot run in Node). Add no test of private internals, no sound and no output beyond the report.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 4.3, 17.1, 20.1, 20.2, 20.3, 20.4, 20.5, 20.6_

  - [x] 6.2 Run the museum-lens tests and the template checks
    - Run `node --test --test-reporter=spec --test-reporter-destination=.tmp/museum-lens.txt apps/museum-lens/app.test.js tests/structure.test.js`, wait, and read `.tmp/museum-lens.txt`. Fix every failure.
    - _Requirements: 20.1, 20.3_

- [x] 7. Checkpoint - Ensure all tests pass
  - Run `node --test --test-reporter=spec --test-reporter-destination=.tmp/all-museum.txt "tests/**/*.test.js" "apps/**/*.test.js"`, wait, and read the file. Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Simulator check and real-phone check
  - [x] 8.1 Simulator check with `@loupe-sim`
    - Ask the user to start the server with `npm.cmd start` in a terminal, then use the loupe-sim tools: `open_app` for `museum-lens` with two phones set to different languages, `set_pose` to face the screen, `status` to read tracking and Feature state, `tap` on an object and on the Action_Button, `pinch` and `gesture` (twist) on the held object, and `status` after each step. Close the first phone while it holds an object.
    - The simulator camera picture holds only the screen's marker frame and cannot paint the app's scene, so check what `status` reports (tracking, holder state, Features started) and the room behaviour, and mark what only the eye can confirm (Brass_Plate language, fade, Taken_Out_Mark, Card text, glow) as left for the real-phone check.
    - Expect: English plates on the screen and each phone's own language (21.1); after taking out the amphora on phone 1, the other two faded on phone 1, all three full on phone 2 and the Taken_Out_Mark in phone 1's colour (21.2); all three full on phone 1 and no mark after return (21.3); the object on the Shelf of phone 2 after phone 1 leaves (21.4).
    - Also record whether a tap on another object while holding reaches the app's `onTap` (task 5.4). Record the result of each expectation in `.kiro/specs/museum-lens/check-results.md`.
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.9_

  - [ ] 8.2 Real-phone check on Android Chrome
    - With `npm.cmd start` serving from the laptop, open the screen page on the laptop and join from an Android phone in Chrome with nothing installed. Take out each of the three objects by tap and by Action_Button and check the matching Card in the phone's language; pinch, turn and walk around the held object; check the fade, the Reticle colour and glow, the plates, the Taken_Out_Mark, the screen renders, and a phone leaving while it holds an object.
    - If `layer3d` is unavailable on the phone, record a failed check with the message the app shows. Record the result in `.kiro/specs/museum-lens/check-results.md`, including what the simulator could not show.
    - _Requirements: 21.5, 21.6, 21.7, 21.8, 21.9_

- [ ] 9. Commit the museum-lens work
  - [ ] 9.1 Commit only the app and the spec
    - Run `git status`. Stage by path only `apps/museum-lens/` and `.kiro/specs/museum-lens/`, run `git status` again to confirm nothing else is staged, then commit with an English message. Author is Abel Mendez, with no co-author or AI attribution lines. Never use `git add -A` or `git add .`.
    - _Requirements: 19.11_

- [ ] 10. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- All property tests of task 2 are required, as Requirement 18.16 says. None is optional.
- `models.js` takes `THREE` as an argument, so the same file serves the lens (`layer3d.THREE`) and the screen (`loadThree()`).
- Follow-up, not a task here: `.kiro/steering/structure.md` needs a one-line update (`lib/index.js` names `lib/vendor/three` only in the dynamic `import()` of `loadThree()`). Tell the user after task 9; if `tests/power.test.js` then fails, run `tools/build-power.mjs`.
- A disabled Action_Button is a grey slot with a no-op press, since `buttonSlot` has no `update` or `disabled`.
- The Simulator cannot see the app's drawing (task 8.1). Task 8.2 is manual and needs a real phone.
- Each task references requirement numbers for traceability.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["2.1"] },
    { "id": 4, "tasks": ["2.2", "2.3"] },
    { "id": 5, "tasks": ["2.4", "3.1", "3.2", "3.4"] },
    { "id": 6, "tasks": ["2.5", "3.3"] },
    { "id": 7, "tasks": ["2.6"] },
    { "id": 8, "tasks": ["2.7"] },
    { "id": 9, "tasks": ["2.8"] },
    { "id": 10, "tasks": ["4.1"] },
    { "id": 11, "tasks": ["4.2"] },
    { "id": 12, "tasks": ["4.3"] },
    { "id": 13, "tasks": ["5.1"] },
    { "id": 14, "tasks": ["5.2"] },
    { "id": 15, "tasks": ["5.3"] },
    { "id": 16, "tasks": ["5.4"] },
    { "id": 17, "tasks": ["6.1"] },
    { "id": 18, "tasks": ["6.2"] },
    { "id": 19, "tasks": ["7"] },
    { "id": 20, "tasks": ["8.1"] },
    { "id": 21, "tasks": ["8.2"] },
    { "id": 22, "tasks": ["9.1"] },
    { "id": 23, "tasks": ["10"] }
  ]
}
```
