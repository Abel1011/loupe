# Museum Lens

![Museum Lens: the shelf with the three objects on the big screen, and a phone showing the 3D case](../../home/app-museum-lens.webp)

Try it: [big screen](https://loupe.botsperu.com/screen?app=/apps/museum-lens/app.js) · [Simulator](https://loupe.botsperu.com/simulator?app=/apps/museum-lens/app.js)

A museum shelf on the big screen with a Greek amphora, the Rosetta Stone and an Inca khipu, each a real 3D render turning slowly in its place. Every phone sees the shelf as a lit 3D case behind the glass.

- **Take an object out:** tap it, drag it, or aim at it and press the big button. It flies out of the screen into your hand, with its card beside it in your phone's language (English, Spanish, Portuguese or French).
- **Hold it:** pinch to resize it, turn it with two fingers, and walk around it to see every side. The other two objects fade on your phone only.
- **Give it back** with the big button. While you hold it, the big screen shows its empty place, "Taken out", in your phone's colour, and other phones aiming there read "In use".

## Open it

Start the server (`npm.cmd start`, port 3000), then:

- Simulator: `http://localhost:3000/simulator?app=/apps/museum-lens/app.js`
- Screen page for real phones: `http://localhost:3000/screen?app=/apps/museum-lens/app.js` (add `&public=https://<your-tunnel>` for phones outside the local network)

## Features

- `layer3d`: the 3D case and the objects, glued to the screen.
- `showcase`: taking an object out, holding it and giving it back, with its Drop and Return buttons turned off (`dropButton: false`, `returnButton: false`) so the big button is the only control.
- `thumb`: the big button within thumb reach.
- `language`: each phone's language, and the languages being read on the screen.
- `zoom` and `numbers`: the Freeze and Zoom tools and the numbers panel.

## Files

`app.js` (the App), `models.js` (the three procedural models and the case), `logic.js` (cards, fade, holders and knots, pure), `app.test.js` (tests). Spec: `.kiro/specs/museum-lens/`.

Run its tests with `node --test apps/museum-lens/app.test.js`.
