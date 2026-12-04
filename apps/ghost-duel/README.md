# Ghost Duel

![Ghost Duel: the haunted hall on the big screen, and a phone pointed at it showing the ghosts](../../home/app-ghost-duel.webp)

Try it: [big screen](https://loupe.botsperu.com/screen?app=/apps/ghost-duel/app.js) · [Simulator](https://loupe.botsperu.com/simulator?app=/apps/ghost-duel/app.js)

A ghost hunt for two or more phones. The ghosts show up only on the phones, glued to the big screen; everyone hunts the same ghosts, and the first good shot by the shared clock wins each one. Golden ghosts are smaller, faster and worth 3 points.

The big screen is the referee. It shows a dark hall with candles, the scores, where each shot landed, the countdown and the results, and it never draws a ghost.

## Play

1. Start the server with `npm.cmd start`.
2. Open the screen page with `?app=/apps/ghost-duel/app.js` on a laptop or TV.
3. Join with each phone through the QR code. The first phone starts the round.

On the screen, click **🎯 Aim with the phone** or **✛ Arrows** (or press **C**) to pick how everybody aims. Press **R** or **Enter** to start a new round at once. On a phone, tap the chip at the top to type your name.

To try it without phones, open the Simulator with `/simulator?app=/apps/ghost-duel/app.js`.

## Features

`clock` (one shared time for the screen and the phones), `thumb` (SHOOT under the thumb), `aim` (the crosshair, in phone or arrows mode, chosen by the screen), `language` (each phone reads its own texts in English or Spanish), `zoom` and `numbers`.

## Files

The rules are pure modules, tested in Node: `ghost.js` (motion), `spawner.js`, `hits.js`, `resolution.js` (first hit wins), `scoring.js`, `scoreboard.js`, `round.js`, `results.js`, `crosshair.js`, `wonmark.js`, `banner.js`, `effects.js`, and `game.js`, the referee's reducer. `protocol.js` holds the messages, `i18n.js` the phone's texts and `paint.js` the drawing of both pages. `app.js` is the only file that touches the pages.

Run its tests with `node --test apps/ghost-duel/app.test.js`.
