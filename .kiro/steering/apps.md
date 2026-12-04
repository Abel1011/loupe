---
inclusion: fileMatch
fileMatchPattern: 'apps/**'
---

# Writing a Loupe app

Product rules are in `product.md`, folder rules in `structure.md`, tooling in `tech.md`. This file covers what an app author needs. The full reference is `README.md` ("Make an app", "App api", "Features").

## Layout

```
apps/<name>/app.js        one module, default export, content only
apps/<name>/app.test.js   the app's own node:test tests
```

- Import only from the library entry: `import { DEFAULT_SCENE } from '../../lib/index.js';`. Never import from deeper paths, `tools/` or another app.
- `server.mjs` serves any non-hidden file under the repo root, so the app opens as `/screen?app=/apps/<name>/app.js` and `/simulator?app=/apps/<name>/app.js`.
- Importing the module does nothing: no `window`, `document`, timers, sockets or sound at top level. `validateApp` is called on a Node import in tests.
- `npm test` runs `tests/**/*.test.js` and `apps/**/*.test.js`. Run one app's tests alone with `node --test "apps/<name>/*.test.js"` (see `tests.md` for the output-to-file rule).

## The contract (`validateApp`, `lib/core/contract.js`)

```js
export default {
  id: 'my-app',               // letters, digits, - _ . ; at most 64; must not start with "loupe"
  scene: { width: 1920, height: 1080 }, // optional, positive numbers; default 1920x1080
  meta: { title: 'My app' },  // optional object, not read by the library
  features: ['draw', { name: 'zoom', options: {} }], // optional
  screen: { setup(api) {}, draw(g, api, time) {},    // setup and draw required
            onJoin(phoneId, api) {}, onLeave(phoneId, api) {}, onMessage(body, { from }, api) {},
            paper: '#ece6d8', background: '#10141c' },   // optional CSS colours
  lens:   { setup(api) {}, draw(g, api, time) {},    // setup and draw required
            onTap(e, api) {}, onDrag(e, api) {}, onPinch(e, api) {}, onTwist(e, api) {},
            onMessage(body, { retained }, api) {}, onScreenChange({ screen, previous }, api) {},
            look: { accent: '#7cffb2' } },            // optional object of CSS strings
};
```

- `validateApp` throws one error listing every fault. A wrong type on any optional handler is a fault.
- `features` entries are a name or `{ name, options }`. Unknown names, duplicates and non-object options are faults. `realistic-camera` is a fault (Simulator only). A required Feature (`showcase` needs `layer3d`) is started first without being listed.
- `g` is a 2D context in scene coordinates. The marker frame lies outside the scene, so the whole scene is yours. Set `screen.background` to the scene's own colour.
- Gesture events: `e.x`, `e.y` in scene units and `e.outside`; drag has `e.type` (`dragstart|dragmove|dragend`); pinch has `e.scale`, `e.cx`, `e.cy`; twist has `e.rotation` (radians).
- Messages are JSON, at most 64 KB (`MESSAGE_LIMIT`). Each app has its own channel, named by `id`.

## App api

Both pages: `scene`, `audio` (off until `audio.enable()` from a tap), `screenNumber()`, `features`.

Screen: `roomId`, `phones()`, `phoneColor(phoneId)`, `sendToPhone`, `sendToAll`, `sendRetained(key, body)`.

Lens: `phoneId()`, `screens()`, `sendToHost(body)`, `buttonSlot(spec)`, `addElement(el)` with `document`, `tracking()`, `toScene({x,y})`, `toCss({x,y})`, `viewCenter()`, `pose()`, `myColor()`.

- `toScene`, `toCss`, `viewCenter` and `pose` return null without a homography. Check `tracking()` before drawing things glued to the screen.
- The screen owns the state. Phones send small events to it and draw what the screen retains.
- A Feature that failed to start leaves `api.features.<name> = { state: 'unavailable', error }`. The app must keep working.

## Choosing Features

| Need | Feature |
| --- | --- |
| Draw on the big screen | `draw` |
| Point or shoot from afar | `aim` (crosshair), `wand` (pointer, gestures, touchpad) |
| Reach buttons with the thumb | `thumb` |
| Read small details, look closer | `zoom`, `sharp` |
| 3D objects | `layer3d`, then `showcase` |
| Blow, tilt, torch | `mic`, `tilt`, `flashlight` |
| Same moment on every device | `clock` |
| Question and answers | `class-mode` |
| Tracking in hard conditions | `marker-size`, `faint-markers`, `picture-tracking` |
| Developer numbers, field measurement | `numbers`, `measure` |
| Texts in several languages | `language` |

Each Feature's options and api are in the README Features table. `tests/apps/<name>-app.js` is a small working example of each.

## Control rule

Pick the control by what the player does:

1. **Touch what you see** is the default: tap, drag, pinch and twist through `onTap`, `onDrag`, `onPinch`, `onTwist`.
2. **Aim with the crosshair** for shooting-style actions with the phone held steady (`aim`, `wand`).
3. **Buttons within thumb reach** only for actions that have no place on the screen (`api.buttonSlot`, placed by `thumb`).
4. **The touchpad** (`wand` Feature, Pad tool) when the camera loses the screen.

## Texts: use the `language` Feature

No user-visible string is hard-coded. Every label, message and title comes from a table the app keeps, keyed by language code.

- The Feature does not hold texts. It chooses and announces each phone's language (default EN, ES, PT, FR; `languages` and `picker` options). Keep the table in the app: `const TEXTS = { en: {...}, es: {...} }`, as `tests/apps/language-app.js` does with `GREETINGS`.
- Lens: read `api.features.language.language()` in `draw` (or when `onChange(fn)` fires) and look the text up. Use the same codes as the `languages` option.
- Screen: the screen is shared and has no language of its own. `api.features.language.languages()` lists the codes being read now, and `phoneLanguage(phoneId)` gives one phone's code, so the screen can show text per language or send phone-specific text with `sendToPhone`.
- If `language` is unavailable, fall back to the first code of your table.

## Rules that apply to every app

- Sound starts off. Call `api.audio.enable()` only from a player's tap.
- Camera frames never leave the phone. Send small messages (numbers, ids, short strings).
- Drawing runs every frame: no allocation-heavy work in `draw`, no `fetch`, no logging.

## Testing and trying

- Contract: `validateApp(await import('./app.js'))`, as in `tests/apps.test.js`.
- Handlers without a page: call `app.screen.onMessage(...)` with a stub `api`, as `tests/apps.test.js` does for the counter app.
- Whole pages: `startScreen` and `startLens` with `createFakeWindow()` from `tests/fake-dom.js` and `startTestServer()` from `tests/helpers.js`. Pattern: `tests/features/language-page.test.js` (a `page()` helper, one screen, phones joined by `room: screen.roomId`, `until(...)` to wait). Lens tests that need tracking feed a `frameSource`, as `tests/app-api-lens.test.js` does.
- Simulator: `/simulator?app=/apps/<name>/app.js`. Add a second or third phone, distance/turn/tilt/rotate sliders and presets, hand shake, the hand in front of the screen, Flick/Twist/Shake, Blow (hold), and `&realistic` for blur, noise and vignette.
- Real phones: start a tunnel as in the README, open `/screen?app=/apps/<name>/app.js&public=<tunnel>`. `tests/manual.html` is the model for a page that links to several apps and passes `public` on.
