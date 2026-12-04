# Check results: Museum Lens

## Status

| Check | Status |
|---|---|
| Unit and property tests (`apps/museum-lens/app.test.js`, 25 tests) | Passed |
| Library tests for `dropButton`, `returnButton`, `loadThree()` | Passed (53 tests) |
| Simulator check (task 8.1) | Passed (see below) |
| Real-phone check on Android Chrome (task 8.2) | **Not run yet** |

## Simulator check (task 8.1): passed, 2026-12-04

Run in the Simulator page (`/simulator?app=/apps/museum-lens/app.js`) in the browser, since the running `loupe-sim` MCP server still held the `lib/index.js` from before `loadThree()`.

- One phone tracks the screen at 0.04 to 0.13 px; a second phone joins and tracks too.
- The screen shows the three renders turning on the painted shelf, the English brass plates, "Being read in: Español" and the steps bar.
- The phone shows the 3D case with the objects on the board, the plates in Spanish, the hint pill and the reticle; the big button reads "Pull out".
- "Pull out" on the Rosetta Stone: it comes out, the card shows in Spanish along the bottom (portrait view), the button reads "Back", and the screen shows the dashed "Taken out" circle in the phone's colour with the light on the glass.
- "Back": the stone flies back to its place and the screen shows its render again.
- Fixed during the check: a phone aiming at the place of an object in another phone's hand read "Pull out" (or would have read "Aim at an object"); the aim test now looks at that object's empty place on the shelf and the button reads "In use". A lens test covers it.

## Real-phone check (task 8.2): not run

To do on an Android phone in Chrome with `npm.cmd start` serving from the laptop. Check each item of Requirements 21.5 to 21.8, and also:

- the three renders turn slowly on the screen, with the dashed "Taken out" circle in the holder's colour;
- the case, the lights and the objects resting on the board;
- brass plates in the phone's language, the hint pill in four languages, the card panel in landscape and portrait;
- the big button labels: Pull out, In use, Aim at an object, Back, Point at the screen;
- reticle colour and glow on the aimed object, and the fade to 25 percent;
- a second phone: all three objects stay at full strength on it, and a phone that leaves while holding returns its object to the shelf.

## Known open point

Requirements 7.11 and 12.3 (the put-back message after a tap on another object) depend on the app's `onTap` receiving the tap while the phone holds an object. Reading `lib/features/showcase/index.js`: while holding, showcase's input claim takes every new pointer (`predicate` returns `drag || turn || pinch`), so `onTap` most likely never runs and the message never shows. The code registers `onTap` anyway. If the simulator and phone checks confirm it never runs, drop the message from the app and from Requirements 7.11 and 12.3, as the Decisions section says.
