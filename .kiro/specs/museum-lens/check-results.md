# Check results: Museum Lens

## Status

| Check | Status |
|---|---|
| Unit and property tests (`apps/museum-lens/app.test.js`, 24 tests) | Passed |
| Library tests for `dropButton`, `returnButton`, `loadThree()` | Passed (53 tests) |
| Simulator check with `@loupe-sim` (task 8.1) | **Not run yet** |
| Real-phone check on Android Chrome (task 8.2) | **Not run yet** |

## Simulator check (task 8.1): not run

`open_app` failed with "The requested module '../../lib/index.js' does not provide an export named 'loadThree'". The running `loupe-sim` MCP server loaded `lib/index.js` before `loadThree()` was added and keeps the old module in memory. Reconnect the `loupe-sim` server (Kiro MCP Server view), then run:

1. `open_app` `apps/museum-lens/app.js` with 2 phones. Set phone 2 to another language.
2. `status` on both phones: Features `thumb`, `layer3d`, `showcase`, `language`, `zoom`, `numbers` started, tracking on.
3. `tap` the amphora (380, 505) on phone 1. Expect the holder is phone 1, the other two faded on phone 1 only, and the Taken_Out_Mark on the screen (21.2).
4. `pinch` and `gesture` (twist) on the held object.
5. Tap the rosetta (760, 518) on phone 1 while holding. Record whether the app's `onTap` runs (see below).
6. Press Back on phone 1 (tap the big button). Expect all three objects at full strength and no mark (21.3).
7. Take out an object on phone 1, then `close` it (leave the room). Expect the object back on the shelf for phone 2 (21.4).

The simulator camera shows only the marker frame, so colours, glow, renders, plates and cards are judged in the phone check (21.9).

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
