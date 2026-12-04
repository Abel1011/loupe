# Inside the Body

![Inside the Body: the mannequin on the big screen, and a phone seeing inside the body](../../home/app-inside-the-body.webp)

Try it: [big screen](https://loupe.botsperu.com/screen?app=/apps/inside-the-body/app.js) · [Simulator](https://loupe.botsperu.com/simulator?app=/apps/inside-the-body/app.js)

An anatomy mannequin on the big screen for the whole class, and an X-ray lens on every phone.

- **Screen**: the body's outline, the five layers as a legend with how many phones look at each, a dot in each phone's colour on the part it opened, and the languages being read.
- **Phone**: sees inside the body, glued to the screen, five layers deep: muscles, blood vessels (the blood flows to the heartbeat), organs (the heart beats, the lungs breathe), nerves (impulses travel) and bones. On Auto the layer follows how close the phone is (muscles from 2.4 body heights, bones from 1 body height); the rail, a column of pills on the edge away from the holding thumb, picks one by hand.
- **Aim** the crosshair at a part to see its name; **tap** it for its card beside it. Every phone text is in English, Spanish, Portuguese or French (54 parts, each with a name and a one-line fact). Sound stays off.

## Open it

Start the server (`npm.cmd start`, port 3000), then:

- Simulator: `http://localhost:3000/simulator?app=/apps/inside-the-body/app.js`
- Screen page for real phones: `http://localhost:3000/screen?app=/apps/inside-the-body/app.js` (add `&public=https://<your-tunnel>` for phones outside the local network)

## Features

- `thumb`: the holding hand; the rail goes on the other edge, and the switch-hand tool moves it.
- `aim`: the crosshair, in phone mode only.
- `language`: each phone's language, and the languages being read on the screen.
- `zoom`: the Freeze and Zoom tools.
- `numbers`: the numbers panel.

## Files

`app.js` (the App), `anatomy.js` (shapes and parts), `texts.js` (texts per language), `logic.js` (pure functions), `app.test.js` (tests). Spec: `.kiro/specs/inside-the-body/`.
