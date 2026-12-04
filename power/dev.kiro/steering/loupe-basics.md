# Loupe basics

Loupe is a template for apps where a phone becomes a magic lens over a big screen (laptop, TV, projector). The big screen shows one shared picture for everybody. Each phone pointed at it sees its own secret layer, glued to the screen in perspective, and can act on it.

## Who does what

- **App authors** bring content only: what the screen draws and what each phone's layer shows.
- **Players** open the screen page on a big display and join from their phones by scanning a QR code. Nothing is installed on the phone. Target: Android phones with Chrome.
- **The library** (`lib/`) owns finding the screen with the camera, the homography every frame, the shared room, touch and sensors, and the optional Features an app turns on by name.

## Pieces

1. Screen page: the app's scene, a light strip of corner markers around the window, and a join QR code (**Q** hides it).
2. Lens page (phone): finds the screen, draws the app's layer glued to it, maps touches to scene coordinates.
3. Room: `server.mjs` serves static files and relays WebSocket messages. Each app uses its own channel. Up to three screen pages per room.
4. Simulator: the screen and up to three simulated phones side by side, to develop without a real phone.
5. App contract: one module with `id`, `scene`, `screen`, `lens` and an optional `features` list. The library validates it (`validateApp`).

## Controls

| Control | When |
|---|---|
| Touch what you see (default) | The camera sees the screen and the thing is in the picture: tap, drag, pinch, twist. |
| Aim with the phone (crosshair) | Shooting or pointing, phone held steady. `aim` and `wand` Features. |
| Buttons within thumb reach | Actions with no place on the screen. `thumb` Feature. |
| Laptop-style touchpad | The camera cannot see the screen. `wand` Feature. |

Use the others only when "touch what you see" does not fit.

## Product rules

- Camera frames never leave the phone. Room messages are small (at most 64 KB). Pictures of the screen's own scene may be sent only when a Feature needs them.
- Sound starts off.
- No paid services, cloud accounts or API keys.

## Where files go

- `apps/<name>/app.js` and `apps/<name>/app.test.js`. An app imports only `lib/index.js` (by relative path, `../../lib/index.js`), never deeper paths.
- Apps contain only content. Camera, homography, room and input handling stay in `lib/`.
- Importing an app has no side effects. Work starts when the library calls `setup`, `draw` or a handler.
- Do not edit `lib/` from an app. If the library needs a change, ask first.
- Features live in `lib/core/features/<name>/` (pure logic) and `lib/features/<name>/` (browser part), registered in `FEATURE_REGISTRY`. An app lists Features by name in `features`.

## Tech rules

- Plain JavaScript ES modules. No TypeScript, no bundler, no build step. Node 22 or later.
- No dependencies. Ask before adding one. Prefer browser APIs and Node built-ins.
- Run with `npm start` (`npm.cmd start` in Windows PowerShell, where `npm.ps1` is blocked). Port 3000, or `PORT`.
- Shell output can get lost on some machines. Write command output to a file under `.tmp/` (git-ignored), then read it:
  `node --test --test-timeout=60000 apps/<name>/app.test.js > .tmp/<name>.txt 2>&1`
- Tests use `node:test` and `node:assert/strict`, run silently (no sound, no console noise), and use public interfaces only. `npm test` runs all of them.
- Code, names, comments and docs are in English.

## URLs (after `npm start`)

- Simulator: `http://localhost:3000/simulator?app=/apps/<name>/app.js`
- Screen page for real phones: `http://localhost:3000/screen?app=/apps/<name>/app.js`
- With a tunnel, add `&public=https://<your-tunnel>` to the screen URL so the QR code points to it.
