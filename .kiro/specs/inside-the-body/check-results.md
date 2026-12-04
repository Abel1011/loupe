# Check results: Inside the Body

## Status

| Check | Status |
|---|---|
| Unit and property tests (`apps/inside-the-body/app.test.js`, 10 tests, Properties 1 to 7) | Passed, 2026-12-04 |
| Template App check (`.kiro/hooks/scripts/check-app.mjs`) | Passed, 2026-12-04 |
| Simulator check (task 7.1) | Passed (see below) |
| Rail check in the browser Simulator | Passed, 2026-12-04 (see below) |
| Real-phone check on Android Chrome (task 7.2) | **Not run yet** |

## Simulator check (task 7.1): passed, 2026-12-04

Run with the `loupe-sim` MCP server on the first build of the App. This result predates the `zoom` and `numbers` Features and the pill Rail: the lens then listed only `thumb`, `aim` and `language`, and the Rail was six Button_Slot buttons.

Units: distances are the `set_pose` distance in screen widths (1.25 is the default); Tracking_Error is in camera pixels.

- All three Features started, the lens reported `tracking`, and the Tracking_Error was 0.065 px at distance 1.25.
- Distance 2.6: muscles (0.083 px). Distance 1.25: muscles. Distance 0.8: organs (0.178 px). Distance 0.6: nerves (0.069 px). Distance 0.45: bones (0.278 px).
- Yaw 0.6: still tracking (0.084 px).
- A tap at scene point (812, 318) on the organs sent `{ type: "view", layer: "organs", part: "heart" }` to the screen.
- No console errors.

## Rail check in the browser Simulator: passed, 2026-12-04

Run in the Simulator page (`/simulator?app=/apps/inside-the-body/app.js`) after the pill Rail was added.

- One phone tracks the screen at 0.10 px.
- The six pills show in a column on the left edge, away from the default right Holding_Side.
- A press on Huesos (Bones, with the phone in Spanish) marks that pill.
- With two phones, each gets its own column, and both track at 0.07 px.

## Real-phone check (task 7.2): not run

To do on a Samsung Galaxy S26 FE in Android Chrome, with `npm.cmd start` serving from the laptop and the screen page `/screen?app=/apps/inside-the-body/app.js` on the big screen. Check each item of Requirements 9.8 and 9.9, and also:

- moving from far to close shows muscles, blood, organs, nerves and bones in turn;
- the blood flows, the heart beats, the lungs breathe and the impulses travel;
- the Rail on the edge away from the holding thumb, its marks, and its move when the hand is switched;
- aiming names a Part, a tap opens its Card beside it, and a second tap closes it;
- EN, ES, PT and FR on the phone, with the screen staying in English;
- the screen's legend counts, the dots in each phone's colour and the languages being read;
- Freeze, lower the arm, zoom in on a Part and tap it; open the numbers panel.
